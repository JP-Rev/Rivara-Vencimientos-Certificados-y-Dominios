import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { db, guardarAjuste } from './db.js'
import { config } from './config.js'
import { diasEntre, fechaLegible, hoyLocal, plazoTexto, sumarDias } from './fechas.js'
import {
  armarMailCert, armarMailCertIlegible, decidirAvisoCert, ETIQUETA_CERT, severidadCert,
} from './avisosCertificados.js'
import { enviarMail, mailConfigurado } from './mailer.js'

const correr = promisify(execFile)

// ---- Lectura del archivo --------------------------------------------------

// El archivo de credenciales se escribe en el directorio temporal del
// contenedor (no en el volumen de datos, que se respalda) y con permisos 600.
// Es para no pasar la contrasena por la linea de comandos, donde cualquiera
// con un `ps` dentro del contenedor la veria.
let authFile = null

function archivoCredenciales() {
  if (authFile && fs.existsSync(authFile)) return authFile

  const destino = path.join(os.tmpdir(), 'smb-auth')
  const lineas = [
    `username=${config.smb.usuario}`,
    `password=${config.smb.password}`,
    ...(config.smb.dominio ? [`domain=${config.smb.dominio}`] : []),
  ]
  fs.writeFileSync(destino, `${lineas.join('\n')}\n`, { mode: 0o600 })
  authFile = destino
  return destino
}

// Se prefiere la IP sobre el nombre: el contenedor no resuelve NetBIOS.
export const smbHost = () => config.smb.ip || config.smb.servidor

export const smbConfigurado = () =>
  Boolean(smbHost() && config.smb.recurso && config.smb.usuario)

// Trae el .crt del recurso de red a un archivo temporal y devuelve su
// contenido. Se usa smbclient y no un montaje del sistema para que el
// contenedor no necesite privilegios (montar CIFS pide CAP_SYS_ADMIN).
async function leerDeRed(ruta) {
  if (!smbConfigurado()) {
    throw new Error('faltan SMB_IP (o SMB_SERVIDOR), SMB_RECURSO o SMB_USUARIO en el .env')
  }

  const destino = path.join(os.tmpdir(), `cert-${crypto.randomUUID()}.crt`)
  // smbclient espera las barras invertidas de Windows en la ruta remota.
  const remoto = ruta.replace(/\//g, '\\')

  try {
    await correr('smbclient', [
      `//${smbHost()}/${config.smb.recurso}`,
      '-A', archivoCredenciales(),
      '-c', `get "${remoto}" "${destino}"`,
    ], { timeout: 20_000 })

    return fs.readFileSync(destino)
  } catch (e) {
    if (e.code === 'ENOENT') {
      throw new Error('falta smbclient en la imagen (apk add samba-client)')
    }
    // smbclient escribe el motivo real en la salida estandar, no en stderr.
    const detalle = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim().split('\n').pop() || e.message
    throw new Error(explicar(detalle))
  } finally {
    fs.rmSync(destino, { force: true })
  }
}

// Los errores de smbclient son crudos y siempre significan lo mismo. Vale la
// pena traducirlos: el que lee esto en el panel a las 9 de la manana no tiene
// por que saber que es un NT_STATUS.
function explicar(detalle) {
  if (/Connection to .* failed|NT_STATUS_UNSUCCESSFUL|Unable to resolve|No se puede resolver|NT_STATUS_HOST_UNREACHABLE/i.test(detalle)) {
    return `${detalle} — no se llega al servidor. Si SMB_SERVIDOR es un nombre, probá con SMB_IP: el contenedor no resuelve nombres de red de Windows.`
  }
  if (/NT_STATUS_LOGON_FAILURE/i.test(detalle)) {
    return `${detalle} — usuario o contraseña incorrectos (revisá SMB_USUARIO, SMB_PASSWORD y SMB_DOMINIO).`
  }
  if (/NT_STATUS_BAD_NETWORK_NAME/i.test(detalle)) {
    return `${detalle} — el recurso compartido no existe con ese nombre (revisá SMB_RECURSO).`
  }
  if (/NT_STATUS_ACCESS_DENIED/i.test(detalle)) {
    return `${detalle} — el usuario no tiene permiso de lectura sobre esa carpeta.`
  }
  if (/NT_STATUS_OBJECT_(NAME|PATH)_NOT_FOUND/i.test(detalle)) {
    return `${detalle} — la ruta del archivo no existe dentro del recurso (revisá CERTIFICADOS).`
  }
  return detalle
}

// Lista el contenido de una carpeta del recurso. Es para diagnosticar desde el
// CLI cuando la ruta no coincide: los nombres de carpeta de la red tienen
// espacios y mayusculas que no siempre son los que uno recuerda.
export async function listarRed(carpeta = '') {
  if (!smbConfigurado()) throw new Error('faltan credenciales de red en el .env')
  const remoto = carpeta.replace(/\//g, '\\')
  try {
    const { stdout } = await correr('smbclient', [
      `//${smbHost()}/${config.smb.recurso}`,
      '-A', archivoCredenciales(),
      '-c', `ls "${remoto}\\*"`,
    ], { timeout: 20_000 })
    return stdout
  } catch (e) {
    throw new Error(explicar(`${e.stdout ?? ''}${e.stderr ?? ''}`.trim() || e.message))
  }
}

// Una ruta absoluta se lee del sistema de archivos: sirve para un volumen
// montado en el contenedor, que es la alternativa a poner credenciales de red
// en el .env.
const esLocal = (ruta) => ruta.startsWith('/')

export async function leerCertificado(ruta) {
  const crudo = esLocal(ruta) ? fs.readFileSync(ruta) : await leerDeRed(ruta)
  return parsearCertificado(crudo)
}

// ---- Parseo ---------------------------------------------------------------

// Acepta PEM y DER: X509Certificate reconoce los dos, y un .crt puede ser
// cualquiera de los dos formatos segun con que lo hayan exportado.
export function parsearCertificado(crudo) {
  const cert = new crypto.X509Certificate(crudo)
  const vence = fechaISO(cert.validTo)
  if (!vence) throw new Error(`no se pudo interpretar la fecha de vencimiento "${cert.validTo}"`)

  return {
    vence,
    desde: fechaISO(cert.validFrom),
    sujeto: unaLinea(cert.subject),
    emisor: unaLinea(cert.issuer),
    // Identifica la version del archivo: si cambia, el certificado se reemplazo.
    huella: cert.fingerprint256,
  }
}

// validTo viene como 'Dec 16 00:00:00 2026 GMT'.
function fechaISO(valor) {
  const t = Date.parse(valor)
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10)
}

// El subject viene multilinea ('CN=...\nO=...'); en el panel entra en una sola.
const unaLinea = (texto) => String(texto ?? '').split('\n').map((x) => x.trim()).filter(Boolean).join(', ')

// ---- Estado ---------------------------------------------------------------

const filas = () => {
  const guardadas = new Map(db.prepare('SELECT * FROM certificados').all().map((f) => [f.clave, f]))
  // La lista de certificados vive en el entorno, igual que la de dominios: lo
  // que esta en la base y ya no esta configurado deja de mostrarse.
  return config.certificados.map((c) => ({ ...c, ...(guardadas.get(c.clave) ?? {}), ...c }))
}

function vista(fila, hoy = hoyLocal()) {
  const dias = fila.vence ? diasEntre(hoy, fila.vence) : null
  const legible = !fila.ultimo_error || Boolean(fila.vence)
  const sev = severidadCert({ dias, legible })

  return {
    clave: fila.clave,
    etiqueta: fila.etiqueta,
    ruta: fila.ruta,
    vence: fila.vence ?? null,
    venceLegible: fechaLegible(fila.vence),
    dias,
    plazo: plazoTexto(dias),
    severidad: sev,
    etiquetaEstado: ETIQUETA_CERT[sev],
    desde: fila.desde ?? null,
    sujeto: fila.sujeto ?? null,
    emisor: fila.emisor ?? null,
    verificadoEn: fila.verificado_en ?? null,
    fallos: fila.fallos ?? 0,
    ultimoError: fila.ultimo_error ?? null,
  }
}

export function estadoCertificados() {
  const hoy = hoyLocal()
  return config.certificados.length
    ? filas().map((f) => vista(f, hoy))
    : []
}

// ---- Chequeo --------------------------------------------------------------

let enCurso = false

const alta = () => db.prepare(
  'INSERT OR IGNORE INTO certificados (clave, etiqueta, ruta) VALUES (?, ?, ?)'
)

const guardarLectura = () => db.prepare(
  `UPDATE certificados SET
     etiqueta = @etiqueta, ruta = @ruta, vence = @vence, desde = @desde,
     sujeto = @sujeto, emisor = @emisor, huella = @huella,
     fallos = 0, ultimo_error = NULL,
     verificado_en = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
     revisado_en = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
   WHERE clave = @clave`
)

const guardarFallo = () => db.prepare(
  `UPDATE certificados SET fallos = fallos + 1, ultimo_error = @error,
          revisado_en = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
    WHERE clave = @clave`
)

const anotarAviso = (...datos) => db.prepare(
  'INSERT INTO avisos (dominio, tipo, asunto, enviado, detalle) VALUES (?, ?, ?, ?, ?)'
).run(...datos)

function marcarAvisado(clave, aviso, hoy) {
  if (aviso.tipo === 'renovado') {
    db.prepare(
      `UPDATE certificados SET vence_avisado = ?, umbral_avisado = NULL, ultimo_aviso_en = ?
        WHERE clave = ?`
    ).run(aviso.vence, hoy, clave)
    return
  }
  if (aviso.tipo === 'umbral') {
    db.prepare(
      'UPDATE certificados SET vence_avisado = ?, umbral_avisado = ?, ultimo_aviso_en = ? WHERE clave = ?'
    ).run(aviso.vence, aviso.umbral, hoy, clave)
    return
  }
  // vencido: diario
  db.prepare(
    'UPDATE certificados SET vence_avisado = COALESCE(vence_avisado, ?), ultimo_aviso_en = ? WHERE clave = ?'
  ).run(aviso.vence, hoy, clave)
}

export async function verificarCertificados({ enviar = true, motivo = 'automatico' } = {}) {
  if (!config.certificados.length) return { resultados: [] }
  if (enCurso) return { yaCorriendo: true }
  enCurso = true

  const hoy = hoyLocal()
  const resultados = []

  try {
    for (const { clave, etiqueta, ruta } of config.certificados) {
      alta().run(clave, etiqueta, ruta)
      const fila = db.prepare('SELECT * FROM certificados WHERE clave = ?').get(clave)

      try {
        const datos = await leerCertificado(ruta)

        const aviso = decidirAvisoCert({
          hoy,
          vence: datos.vence,
          estado: {
            venceAvisado: fila.vence_avisado,
            umbralAvisado: fila.umbral_avisado,
            ultimoAvisoEn: fila.ultimo_aviso_en,
          },
          umbrales: config.certUmbrales,
        })

        if (enviar) {
          guardarLectura().run({ clave, etiqueta, ruta, ...datos })
          // Igual que con los dominios: la primera lectura no manda mail de
          // "renovado", pero deja la referencia para detectar el proximo cambio.
          db.prepare('UPDATE certificados SET vence_avisado = ? WHERE clave = ? AND vence_avisado IS NULL')
            .run(datos.vence, clave)
          if (aviso) await despachar(clave, etiqueta, ruta, aviso, hoy)
        }

        resultados.push({ clave, etiqueta, ok: true, vence: datos.vence, aviso })
      } catch (e) {
        if (enviar) guardarFallo().run({ clave, error: e.message })
        resultados.push({ clave, etiqueta, ok: false, error: e.message })
      }
    }

    if (enviar) {
      guardarAjuste('ultimo_chequeo_certificados', new Date().toISOString())
      await avisarIlegibles()
    }

    const fallados = resultados.filter((r) => !r.ok).length
    console.log(
      `[vencimientos] certificados ${motivo}${enviar ? '' : ' (dry-run)'}: ` +
      `${resultados.length - fallados} ok, ${fallados} con error`
    )

    return { hoy, resultados }
  } finally {
    enCurso = false
  }
}

async function despachar(clave, etiqueta, ruta, aviso, hoy) {
  const { asunto, texto } = armarMailCert(aviso, { etiqueta, ruta })

  if (!mailConfigurado()) {
    anotarAviso(etiqueta, aviso.tipo, asunto, 0, 'SMTP sin configurar')
    console.warn(`[vencimientos] ${etiqueta}: ${asunto} — no se envio, falta configurar el SMTP`)
    return
  }

  try {
    await enviarMail({ asunto, texto })
    anotarAviso(etiqueta, aviso.tipo, asunto, 1, null)
    marcarAvisado(clave, aviso, hoy)
  } catch (e) {
    anotarAviso(etiqueta, aviso.tipo, asunto, 0, e.message)
    console.error(`[vencimientos] no se pudo enviar "${asunto}": ${e.message}`)
  }
}

// Un certificado que no se puede leer es tan grave como uno por vencer: nadie
// va a avisar cuando venza. Un solo mail por tanda, igual que con los dominios.
async function avisarIlegibles() {
  const pendientes = db.prepare(
    'SELECT clave, etiqueta, ruta, fallos, ultimo_error FROM certificados WHERE fallos >= ? AND fallo_avisado = 0'
  ).all(config.certFallosParaAvisar)
    .filter((p) => config.certificados.some((c) => c.clave === p.clave))

  if (!pendientes.length) return

  const { asunto, texto } = armarMailCertIlegible({
    fallos: Math.max(...pendientes.map((p) => p.fallos)),
    problemas: pendientes.map((p) => ({ etiqueta: p.etiqueta, ruta: p.ruta, error: p.ultimo_error })),
  })

  const marcar = db.prepare('UPDATE certificados SET fallo_avisado = 1 WHERE clave = ?')

  if (!mailConfigurado()) {
    anotarAviso('(certificados)', 'ilegible', asunto, 0, 'SMTP sin configurar')
    for (const p of pendientes) marcar.run(p.clave)
    return
  }

  try {
    await enviarMail({ asunto, texto })
    anotarAviso('(certificados)', 'ilegible', asunto, 1, null)
    for (const p of pendientes) marcar.run(p.clave)
  } catch (e) {
    anotarAviso('(certificados)', 'ilegible', asunto, 0, e.message)
  }
}

export { sumarDias }
