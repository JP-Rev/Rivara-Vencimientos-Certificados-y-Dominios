import { db, leerAjuste, guardarAjuste } from './db.js'
import { config } from './config.js'
import { consultarWhois, parsearWhois, whoisHost } from './whoisAr.js'
import {
  armarMail, armarMailFallo, armarMailRecuperado, decidirAviso, diasEntre,
  ETIQUETA_SEVERIDAD, fechaLegible, hoyLocal, plazoTexto, severidad, sumarDias,
} from './avisosDominios.js'
import { enviarMail, mailConfigurado } from './mailer.js'

const CRUDO_MAX = 4000

// ---- Lectura del estado ---------------------------------------------------

const filas = () =>
  db.prepare('SELECT * FROM dominios ORDER BY dominio').all()
    // Solo los dominios que hoy estan configurados. Si se saca uno del .env su
    // fila queda en la base (no se borra historial) pero deja de mostrarse.
    .filter((f) => config.dominios.includes(f.dominio))

// Lo que el estado guardado significa para decidirAviso(). La traduccion vive
// aca y no en avisosDominios.js para que ese modulo no sepa de SQL.
const estadoDe = (fila) => ({
  venceAvisado: fila.vence_avisado,
  umbralAvisado: fila.umbral_avisado,
  ultimoAvisoEn: fila.ultimo_aviso_en,
  avisoLiberado: Boolean(fila.aviso_liberado),
})

// Una fila de la base + todo lo calculado, listo para dibujar. El calculo se
// hace en el server y no en el front para que no haya dos implementaciones de
// los dias restantes que se puedan contradecir.
function vista(fila, hoy = hoyLocal()) {
  const registrado = Boolean(fila.registrado)
  const dias = fila.vence ? diasEntre(hoy, fila.vence) : null
  const sev = severidad({ dias, registrado, graciaDias: config.graciaDias })

  return {
    dominio: fila.dominio,
    registrado,
    vence: fila.vence,
    venceLegible: fechaLegible(fila.vence),
    dias,
    plazo: plazoTexto(dias),
    severidad: sev,
    etiqueta: ETIQUETA_SEVERIDAD[sev],
    // Ultimo dia para renovar sin perder el dominio.
    finGracia: fila.vence ? sumarDias(fila.vence, config.graciaDias) : null,
    // La ventana de renovacion de NIC abre 30 dias antes del vencimiento.
    abreRenovacion: fila.vence ? sumarDias(fila.vence, -30) : null,
    registradoEn: fila.registrado_en,
    cambiadoEn: fila.cambiado_en,
    registrante: fila.registrante,
    registrador: fila.registrador,
    nameservers: fila.nameservers ? fila.nameservers.split(',') : [],
    verificadoEn: fila.verificado_en,
    revisadoEn: fila.revisado_en,
    fallos: fila.fallos,
    ultimoError: fila.ultimo_error,
    ultimoAvisoEn: fila.ultimo_aviso_en,
    umbralAvisado: fila.umbral_avisado,
    // Se manda al front solo para administradores (routes.js lo recorta).
    whoisCrudo: fila.whois_crudo,
  }
}

export function estado() {
  const hoy = hoyLocal()
  return {
    hoy,
    dominios: filas().map((f) => vista(f, hoy)),
    chequeo: {
      ultimo: leerAjuste('ultimo_chequeo'),
      ultimoDia: leerAjuste('ultimo_chequeo_dia'),
      enCurso: enCurso,
      whois: whoisHost(),
      mailConfigurado: mailConfigurado(),
    },
  }
}

export const ultimosAvisos = (limite = 20) =>
  db.prepare('SELECT dominio, tipo, asunto, enviado, detalle, creado_en FROM avisos ORDER BY id DESC LIMIT ?')
    .all(limite)

// ---- Chequeo --------------------------------------------------------------

let enCurso = false

// Las sentencias se preparan dentro de cada funcion y no al cargar el modulo:
// db.prepare() necesita que la tabla ya exista, y migrate() corre despues del
// import. better-sqlite3 las cachea igual, asi que no se paga de mas.
const guardarLectura = () => db.prepare(
  `UPDATE dominios SET
     registrado = @registrado, vence = @vence, registrado_en = @registradoEn,
     cambiado_en = @cambiadoEn, registrante = @registrante, registrador = @registrador,
     nameservers = @nameservers, whois_crudo = @crudo,
     fallos = 0, ultimo_error = NULL,
     verificado_en = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), revisado_en = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
   WHERE dominio = @dominio`
)

const guardarFallo = () => db.prepare(
  `UPDATE dominios SET fallos = fallos + 1, ultimo_error = @error,
          revisado_en = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
    WHERE dominio = @dominio`
)

const anotarAviso = (...datos) => db.prepare(
  'INSERT INTO avisos (dominio, tipo, asunto, enviado, detalle) VALUES (?, ?, ?, ?, ?)'
).run(...datos)

// La primera lectura buena de un dominio no manda mail de "renovado": no hay
// con que comparar. Pero hay que dejar la referencia, o una renovacion
// posterior pasaria desapercibida.
const fijarReferencia = (vence, dominio) => db.prepare(
  'UPDATE dominios SET vence_avisado = ? WHERE dominio = ? AND vence_avisado IS NULL'
).run(vence, dominio)

// Marca el aviso como ya enviado para no repetirlo. Cada tipo toca lo suyo:
// el umbral avanza el contador, el de gracia solo la fecha del dia (porque es
// diario) y el de renovacion reinicia todo.
function marcarAvisado(dominio, aviso, hoy) {
  if (aviso.tipo === 'renovado') {
    db.prepare(
      `UPDATE dominios SET vence_avisado = ?, umbral_avisado = NULL,
              aviso_liberado = 0, ultimo_aviso_en = ? WHERE dominio = ?`
    ).run(aviso.vence, hoy, dominio)
    return
  }
  if (aviso.tipo === 'umbral') {
    db.prepare(
      'UPDATE dominios SET vence_avisado = ?, umbral_avisado = ?, ultimo_aviso_en = ? WHERE dominio = ?'
    ).run(aviso.vence, aviso.umbral, hoy, dominio)
    return
  }
  if (aviso.tipo === 'gracia') {
    db.prepare(
      'UPDATE dominios SET vence_avisado = COALESCE(vence_avisado, ?), ultimo_aviso_en = ? WHERE dominio = ?'
    ).run(aviso.vence, hoy, dominio)
    return
  }
  // liberado
  db.prepare(
    'UPDATE dominios SET aviso_liberado = 1, ultimo_aviso_en = ? WHERE dominio = ?'
  ).run(hoy, dominio)
}

/**
 * Consulta el WHOIS de cada dominio, decide que avisar y manda los mails.
 *
 * @param enviar  false = no manda mails ni toca el estado de avisos (--dry-run).
 * @param motivo  'automatico' | 'manual' — solo para el log.
 */
export async function verificar({ enviar = true, motivo = 'automatico' } = {}) {
  if (enCurso) return { yaCorriendo: true }
  enCurso = true

  const hoy = hoyLocal()
  const resultados = []

  try {
    for (const fila of filas()) {
      const { dominio } = fila
      try {
        const respuesta = await consultarWhois(dominio)
        const datos = parsearWhois(respuesta)
        if (datos.error) throw new Error(datos.error)

        const aviso = decidirAviso({
          hoy,
          vence: datos.vence,
          registrado: datos.registrado,
          estado: estadoDe(fila),
          umbrales: config.umbrales,
          graciaDias: config.graciaDias,
        })

        if (enviar) {
          guardarLectura().run({
            dominio,
            registrado: datos.registrado ? 1 : 0,
            vence: datos.vence ?? null,
            registradoEn: datos.registradoEn ?? null,
            cambiadoEn: datos.cambiadoEn ?? null,
            registrante: datos.registrante ?? null,
            registrador: datos.registrador ?? null,
            nameservers: (datos.nameservers ?? []).join(','),
            // La respuesta cruda solo se guarda si no se pudo leer la fecha:
            // es el unico caso con algo que diagnosticar.
            crudo: datos.vence ? null : String(datos.crudo ?? '').slice(0, CRUDO_MAX),
          })

          if (fila.fallo_avisado) {
            await avisarRecuperado(dominio)
          }
          if (datos.vence) fijarReferencia(datos.vence, dominio)
        }

        if (aviso && enviar) await despachar(dominio, aviso, hoy)

        resultados.push({
          dominio, ok: true, vence: datos.vence, registrado: datos.registrado,
          aviso: aviso ? { ...aviso } : null,
        })
      } catch (e) {
        if (enviar) guardarFallo().run({ dominio, error: e.message })
        resultados.push({ dominio, ok: false, error: e.message })
      }
    }

    if (enviar) {
      guardarAjuste('ultimo_chequeo', new Date().toISOString())
      guardarAjuste('ultimo_chequeo_dia', hoy)
      await avisarFallosPersistentes()
    }

    const fallados = resultados.filter((r) => !r.ok).length
    console.log(
      `[vencimientos] chequeo ${motivo}${enviar ? '' : ' (dry-run)'}: ` +
      `${resultados.length - fallados} ok, ${fallados} con error`
    )

    return { hoy, enviar, resultados }
  } finally {
    enCurso = false
  }
}

async function despachar(dominio, aviso, hoy) {
  const { asunto, texto } = armarMail(aviso, { dominio, graciaDias: config.graciaDias })

  if (!mailConfigurado()) {
    // Queda anotado como no enviado: el panel lo muestra y asi el aviso no se
    // pierde en silencio por una configuracion incompleta.
    anotarAviso(dominio, aviso.tipo, asunto, 0, 'SMTP sin configurar')
    console.warn(`[vencimientos] ${dominio}: ${asunto} — no se envio, falta configurar el SMTP`)
    return
  }

  try {
    await enviarMail({ asunto, texto })
    anotarAviso(dominio, aviso.tipo, asunto, 1, null)
    // Solo se marca como avisado si el mail salio: si fallo el SMTP, el
    // proximo chequeo lo reintenta en vez de darlo por hecho.
    marcarAvisado(dominio, aviso, hoy)
  } catch (e) {
    anotarAviso(dominio, aviso.tipo, asunto, 0, e.message)
    console.error(`[vencimientos] no se pudo enviar "${asunto}": ${e.message}`)
  }
}

// Un solo mail por tanda aunque fallen varios dominios: el problema casi
// siempre es el mismo (sin salida al puerto 43) y tres mails no agregan nada.
async function avisarFallosPersistentes() {
  const pendientes = db.prepare(
    `SELECT dominio, fallos, ultimo_error FROM dominios
      WHERE fallos >= ? AND fallo_avisado = 0 AND dominio IN (${config.dominios.map(() => '?').join(',') || "''"})`
  ).all(config.fallosParaAvisar, ...config.dominios)

  if (!pendientes.length) return

  const { asunto, texto } = armarMailFallo({
    dominios: pendientes.map((p) => p.dominio),
    fallos: Math.max(...pendientes.map((p) => p.fallos)),
    detalle: pendientes[0].ultimo_error ?? 'sin detalle',
  })

  const marcar = db.prepare('UPDATE dominios SET fallo_avisado = 1 WHERE dominio = ?')

  if (!mailConfigurado()) {
    anotarAviso('(chequeo)', 'fallo', asunto, 0, 'SMTP sin configurar')
    for (const p of pendientes) marcar.run(p.dominio)
    return
  }

  try {
    await enviarMail({ asunto, texto })
    anotarAviso('(chequeo)', 'fallo', asunto, 1, null)
    for (const p of pendientes) marcar.run(p.dominio)
  } catch (e) {
    anotarAviso('(chequeo)', 'fallo', asunto, 0, e.message)
  }
}

async function avisarRecuperado(dominio) {
  const { asunto, texto } = armarMailRecuperado({ dominios: [dominio] })
  db.prepare('UPDATE dominios SET fallo_avisado = 0 WHERE dominio = ?').run(dominio)
  if (!mailConfigurado()) return
  try {
    await enviarMail({ asunto, texto })
    anotarAviso(dominio, 'recuperado', asunto, 1, null)
  } catch (e) {
    anotarAviso(dominio, 'recuperado', asunto, 0, e.message)
  }
}

// ---- Programacion diaria --------------------------------------------------

const PASO_MS = 10 * 60 * 1000

const horaLocal = () =>
  Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: config.zona, hour: '2-digit', hour12: false,
  }).format(new Date()))

// Un loop propio en vez de cron dentro del contenedor: no hay que instalar
// nada mas y el chequeo se dispara igual despues de un reinicio a media
// manana, porque la condicion es "hoy todavia no se chequeo", no "son las 9".
export function programar() {
  const paso = () => {
    try {
      if (enCurso) return
      if (leerAjuste('ultimo_chequeo_dia') === hoyLocal()) return
      if (horaLocal() < config.hora) return
      verificar({ motivo: 'automatico' }).catch((e) =>
        console.error('[vencimientos] el chequeo diario fallo:', e.message))
    } catch (e) {
      console.error('[vencimientos] error programando el chequeo:', e.message)
    }
  }

  // Un primer intento al minuto de arrancar y despues cada 10 minutos. El
  // intervalo no mantiene el proceso vivo por si solo (unref) para que el
  // contenedor pueda terminar limpio.
  setTimeout(paso, 60_000).unref?.()
  setInterval(paso, PASO_MS).unref?.()

  console.log(
    `[vencimientos] chequeo diario a partir de las ${String(config.hora).padStart(2, '0')}:00 ` +
    `(${config.zona}) para ${config.dominios.join(', ')}`
  )
}
