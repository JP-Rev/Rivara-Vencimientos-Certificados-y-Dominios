import { db, guardarAjuste } from './db.js'
import { config } from './config.js'
import { diasEntre, fechaLegible, hoyLocal, plazoTexto } from './fechas.js'
import { decidirAvisoCert, ETIQUETA_CERT, severidadCert } from './avisosCertificados.js'
import { maqueta } from './maqueta.js'
import { enviarMail, mailConfigurado } from './mailer.js'
import { esAppId, leerSecreto } from './entra.js'

// Secretos de aplicacion de Entra ID.
//
// Cada entrada de SECRETOS puede configurarse de dos maneras:
//
//   Etiqueta=<appId>        se lee de Microsoft Graph en cada chequeo
//   Etiqueta=AAAA-MM-DD     la fecha se declara a mano
//
// La primera es la que corresponde: la fecha sale de su fuente, igual que el
// WHOIS de un dominio, y no envejece. La segunda existe para no depender de
// que alguien en Entra otorgue el permiso, pero una fecha declarada miente en
// cuanto se rota el secreto y nadie la actualiza — por eso el panel y los
// mails la marcan como declarada y no verificada.

// La logica de umbrales es la de los certificados: tampoco hay periodo de
// gracia. El dia que vence, Entra deja de emitir token y la integracion se
// corta.
function vista(entrada, fila, hoy = hoyLocal()) {
  const leido = esAppId(entrada.valor)
  // Lo leido de Graph vive en la base; lo declarado, en el .env.
  const vence = leido ? (fila?.vence ?? null) : entrada.valor
  const dias = vence ? diasEntre(hoy, vence) : null

  // Una fecha guardada de antes no es una fecha leida. Si la fuente es Entra
  // y nunca hubo una consulta buena, la fila no puede mostrarse como si
  // estuviera verificada: puede venir de cuando la fecha se declaraba a mano,
  // o de una configuracion anterior. Sin esto, la pantalla miente en silencio
  // justo cuando el chequeo dejo de funcionar.
  const verificado = Boolean(fila?.verificado_en)
  const sev = severidadCert({ dias, legible: !leido || verificado })

  return {
    clave: entrada.clave,
    etiqueta: entrada.etiqueta,
    vence,
    venceLegible: fechaLegible(vence),
    dias,
    plazo: plazoTexto(dias),
    severidad: sev,
    etiquetaEstado: ETIQUETA_CERT[sev],
    // El front lo usa para marcar la fila cuando la fecha no se verifico.
    declarado: !leido,
    // Con fuente Entra: si hubo alguna lectura buena y si la ultima fallo.
    verificado,
    sinVerificar: leido && !verificado,
    appId: leido ? entrada.valor : null,
    nombreEntra: fila?.nombre_entra ?? null,
    // Mas de uno es lo normal durante una rotacion.
    verificadoEn: fila?.verificado_en ?? null,
    fallos: fila?.fallos ?? 0,
    ultimoError: fila?.ultimo_error ?? null,
    ultimoAvisoEn: fila?.ultimo_aviso_en ?? null,
  }
}

export function estadoSecretos() {
  if (!config.secretos.length) return []
  const hoy = hoyLocal()
  const guardadas = new Map(db.prepare('SELECT * FROM secretos').all().map((f) => [f.clave, f]))
  return config.secretos.map((s) => vista(s, guardadas.get(s.clave), hoy))
}

// ---- Chequeo --------------------------------------------------------------

function marcarAvisado(clave, aviso, hoy) {
  if (aviso.tipo === 'umbral') {
    db.prepare(
      'UPDATE secretos SET vence_avisado = ?, umbral_avisado = ?, ultimo_aviso_en = ? WHERE clave = ?'
    ).run(aviso.vence, aviso.umbral, hoy, clave)
    return
  }
  if (aviso.tipo === 'renovado') {
    db.prepare(
      `UPDATE secretos SET vence_avisado = ?, umbral_avisado = NULL, ultimo_aviso_en = ?
        WHERE clave = ?`
    ).run(aviso.vence, hoy, clave)
    return
  }
  // vencido: diario
  db.prepare(
    'UPDATE secretos SET vence_avisado = COALESCE(vence_avisado, ?), ultimo_aviso_en = ? WHERE clave = ?'
  ).run(aviso.vence, hoy, clave)
}

export async function verificarSecretos({ enviar = true, motivo = 'automatico' } = {}) {
  if (!config.secretos.length) return { resultados: [] }

  const hoy = hoyLocal()
  const resultados = []

  for (const entrada of config.secretos) {
    const { clave, etiqueta } = entrada
    db.prepare('INSERT OR IGNORE INTO secretos (clave, etiqueta) VALUES (?, ?)').run(clave, etiqueta)
    const fila = db.prepare('SELECT * FROM secretos WHERE clave = ?').get(clave)

    let vence = entrada.valor
    let nombreEntra = null

    if (esAppId(entrada.valor)) {
      try {
        const leido = await leerSecreto(entrada.valor)
        vence = leido.vence
        nombreEntra = leido.nombre
        if (enviar) {
          db.prepare(
            `UPDATE secretos SET app_id = ?, nombre_entra = ?, fallos = 0, ultimo_error = NULL,
                    verificado_en = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
              WHERE clave = ?`
          ).run(entrada.valor, leido.nombre, clave)
        }
      } catch (e) {
        if (enviar) {
          db.prepare(
            `UPDATE secretos SET app_id = ?, fallos = fallos + 1, ultimo_error = ?,
                    revisado_en = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
              WHERE clave = ?`
          ).run(entrada.valor, e.message, clave)
        }
        resultados.push({ clave, etiqueta, ok: false, error: e.message })
        continue
      }
    }

    const aviso = decidirAvisoCert({
      hoy,
      vence,
      estado: {
        venceAvisado: fila.vence_avisado,
        umbralAvisado: fila.umbral_avisado,
        ultimoAvisoEn: fila.ultimo_aviso_en,
      },
      umbrales: config.secretosUmbrales,
    })

    if (enviar) {
      db.prepare(
        `UPDATE secretos SET etiqueta = ?, vence = ?,
                revisado_en = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
          WHERE clave = ?`
      ).run(etiqueta, vence, clave)
      // Igual que en el resto: la primera lectura fija la referencia sin
      // mandar mail de "renovado", que no tendria con que comparar.
      db.prepare('UPDATE secretos SET vence_avisado = ? WHERE clave = ? AND vence_avisado IS NULL')
        .run(vence, clave)
      if (aviso) await despachar(clave, etiqueta, aviso, hoy, !esAppId(entrada.valor))
    }

    resultados.push({ clave, etiqueta, ok: true, vence, aviso, nombreEntra })
  }

  if (enviar) {
    guardarAjuste('ultimo_chequeo_secretos', new Date().toISOString())
    await avisarIlegibles()
  }

  console.log(
    `[vencimientos] secretos ${motivo}${enviar ? '' : ' (dry-run)'}: ${resultados.length} revisado(s)`
  )
  return { hoy, resultados }
}

async function despachar(clave, etiqueta, aviso, hoy, declarado) {
  const { asunto, texto, html } = armarMailSecreto(aviso, { etiqueta, declarado })
  const anotar = (enviado, detalle) => db.prepare(
    'INSERT INTO avisos (dominio, tipo, asunto, enviado, detalle) VALUES (?, ?, ?, ?, ?)'
  ).run(etiqueta, aviso.tipo, asunto, enviado, detalle)

  if (!mailConfigurado()) {
    anotar(0, 'SMTP sin configurar')
    console.warn(`[vencimientos] ${etiqueta}: ${asunto} — no se envio, falta configurar el SMTP`)
    return
  }

  try {
    await enviarMail({ asunto, texto, html })
    anotar(1, null)
    marcarAvisado(clave, aviso, hoy)
  } catch (e) {
    anotar(0, e.message)
    console.error(`[vencimientos] no se pudo enviar "${asunto}": ${e.message}`)
  }
}

// Que no se pueda consultar Entra es tan grave como un secreto por vencer:
// mientras dure, nadie va a avisar cuando venza. Mismo criterio que con los
// certificados que no se pueden leer.
async function avisarIlegibles() {
  const pendientes = db.prepare(
    'SELECT clave, etiqueta, fallos, ultimo_error FROM secretos WHERE fallos >= ? AND fallo_avisado = 0'
  ).all(config.certFallosParaAvisar)
    .filter((p) => config.secretos.some((x) => x.clave === p.clave))

  if (!pendientes.length) return

  const asunto = pendientes.length === 1
    ? `[Vencimientos Rivara] No se puede consultar el secreto de ${pendientes[0].etiqueta}`
    : `[Vencimientos Rivara] No se pueden consultar ${pendientes.length} secretos en Entra`

  const texto = [
    'No se pudo leer de Entra el vencimiento de:',
    '',
    ...pendientes.map((p) => `  · ${p.etiqueta}: ${p.ultimo_error}`),
    '',
    'Mientras no se pueda consultar, nadie va a avisar si esos secretos vencen.',
  ].join('\n')

  const html = maqueta({
    tono: 'alerta',
    titulo: asunto.replace('[Vencimientos Rivara] ', ''),
    intro: 'El chequeo no pudo consultar Microsoft Graph.',
    datos: pendientes.map((p) => ({ etiqueta: p.etiqueta, valor: p.ultimo_error })),
    nota: 'Mientras no se pueda consultar, nadie va a avisar si esos secretos vencen. Si el error habla de permisos, la credencial del .env perdió Application.Read.All; si habla de credenciales, puede haber vencido el secreto de la propia registración que usa esta app.',
  })

  const anotar = (enviado, detalle) => db.prepare(
    'INSERT INTO avisos (dominio, tipo, asunto, enviado, detalle) VALUES (?, ?, ?, ?, ?)'
  ).run('(secretos)', 'ilegible', asunto, enviado, detalle)
  const marcar = db.prepare('UPDATE secretos SET fallo_avisado = 1 WHERE clave = ?')

  if (!mailConfigurado()) {
    anotar(0, 'SMTP sin configurar')
    for (const p of pendientes) marcar.run(p.clave)
    return
  }
  try {
    await enviarMail({ asunto, texto, html })
    anotar(1, null)
    for (const p of pendientes) marcar.run(p.clave)
  } catch (e) {
    anotar(0, e.message)
  }
}

// ---- Mail -----------------------------------------------------------------

const DECLARADA =
  'Esta fecha está declarada en la variable SECRETOS del .env de Vencimientos, no leída de Entra. ' +
  'Si el secreto ya se rotó y nadie actualizó esa variable, el aviso no corresponde: ' +
  'hay que corregirla ahí y en MS_SECRET_VENCE del .env de la app que lo usa.'

const COMO_RENOVAR = [
  'Para renovarlo: en Entra ID → Registros de aplicaciones → la aplicación →',
  'Certificados y secretos → Nuevo secreto de cliente. El valor se copia UNA sola',
  'vez: después Entra ya no lo muestra. Hay que pegarlo en el .env de la app que',
  'lo usa, reiniciarla, y actualizar la fecha nueva en los dos .env.',
].join('\n')

export function armarMailSecreto(aviso, { etiqueta, declarado = true }) {
  const vence = fechaLegible(aviso.vence)
  const nota = declarado ? DECLARADA : undefined

  if (aviso.tipo === 'vencido') {
    return {
      asunto: `[Vencimientos Rivara] VENCIDO: el secreto de ${etiqueta} no sirve más`,
      html: maqueta({
        tono: 'alerta',
        titulo: `El secreto de ${etiqueta} venció`,
        intro: 'Entra ya no emite token con ese secreto: la integración está cortada hasta que se reemplace.',
        dato: { etiqueta: 'Venció el', valor: vence, pie: `hace ${Math.abs(aviso.dias)} días` },
        nota,
      }),
      texto: [
        `El secreto de aplicación de ${etiqueta} venció el ${vence}.`,
        '',
        'Entra ya no emite token con ese secreto, así que la integración',
        'está cortada hasta que se reemplace.',
        '',
        COMO_RENOVAR,
        ...(declarado ? ['', DECLARADA] : []),
      ].join('\n'),
    }
  }

  if (aviso.tipo === 'renovado') {
    return {
      asunto: `[Vencimientos Rivara] Secreto de ${etiqueta} actualizado hasta el ${vence}`,
      html: maqueta({
        tono: 'ok',
        titulo: `El secreto de ${etiqueta} figura renovado`,
        intro: 'Cambió la fecha declarada en el .env. No hace falta hacer nada.',
        dato: { etiqueta: 'Nuevo vencimiento', valor: vence },
        datos: [{ etiqueta: 'Vencimiento anterior', valor: fechaLegible(aviso.venceAnterior) }],
      }),
      texto: [
        `La fecha declarada para el secreto de ${etiqueta} cambió.`,
        '',
        `Vencimiento anterior: ${fechaLegible(aviso.venceAnterior)}`,
        `Vencimiento nuevo:    ${vence}`,
        '',
        'No hace falta hacer nada.',
      ].join('\n'),
    }
  }

  const urgente = aviso.dias <= 15
  return {
    asunto: `[Vencimientos Rivara] ${urgente ? 'URGENTE: ' : ''}el secreto de ${etiqueta} ${plazoTexto(aviso.dias)} (${vence})`,
    html: maqueta({
      tono: urgente ? 'alerta' : 'ok',
      titulo: `El secreto de ${etiqueta} ${plazoTexto(aviso.dias)}`,
      intro: 'Un secreto de aplicación no tiene prórroga: el día que vence, Entra deja de emitir token y la integración se corta.',
      dato: { etiqueta: 'Vence el', valor: vence, pie: plazoTexto(aviso.dias) },
      datos: [{ etiqueta: 'Días restantes', valor: String(aviso.dias) }],
      nota,
    }),
    texto: [
      `El secreto de aplicación de ${etiqueta} ${plazoTexto(aviso.dias)}.`,
      '',
      `Vencimiento:    ${vence}`,
      `Días restantes: ${aviso.dias}`,
      '',
      'Un secreto no tiene prórroga: el día que vence, Entra deja de emitir',
      'token y la integración se corta.',
      '',
      COMO_RENOVAR,
      ...(declarado ? ['', DECLARADA] : []),
    ].join('\n'),
  }
}
