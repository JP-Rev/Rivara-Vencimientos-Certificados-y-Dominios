import { db, guardarAjuste } from './db.js'
import { config } from './config.js'
import { diasEntre, fechaLegible, hoyLocal, plazoTexto } from './fechas.js'
import { decidirAvisoCert, ETIQUETA_CERT, severidadCert } from './avisosCertificados.js'
import { maqueta } from './maqueta.js'
import { enviarMail, mailConfigurado } from './mailer.js'

// Secretos de aplicacion de Entra ID. A diferencia de los dominios y los
// certificados, la fecha NO se lee de ninguna fuente: se declara en el .env.
//
// Es a proposito y es la excepcion de toda la herramienta. El dato solo lo
// tiene Entra, y leerlo por Microsoft Graph exigiria que esta app tuviera su
// propia credencial con permiso sobre el directorio. La alternativa —copiar
// aca el client secret de la app que lo usa— seria peor: le daria a esta app
// el acceso al OneDrive, que no necesita.
//
// Consecuencia, y por eso el panel y los mails lo dicen: si alguien rota el
// secreto y no actualiza la variable, esta fecha miente. Un dato declarado no
// es lo mismo que un dato verificado.

// La logica de umbrales es la de los certificados: tampoco hay periodo de
// gracia. El dia que vence, Entra deja de emitir token y la integracion se
// corta.
function vista(entrada, fila, hoy = hoyLocal()) {
  const dias = diasEntre(hoy, entrada.vence)
  const sev = severidadCert({ dias })

  return {
    clave: entrada.clave,
    etiqueta: entrada.etiqueta,
    vence: entrada.vence,
    venceLegible: fechaLegible(entrada.vence),
    dias,
    plazo: plazoTexto(dias),
    severidad: sev,
    etiquetaEstado: ETIQUETA_CERT[sev],
    // El front lo usa para marcar la fila: esta fecha no se verifico.
    declarado: true,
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
    const { clave, etiqueta, vence } = entrada
    db.prepare('INSERT OR IGNORE INTO secretos (clave, etiqueta, vence) VALUES (?, ?, ?)')
      .run(clave, etiqueta, vence)
    const fila = db.prepare('SELECT * FROM secretos WHERE clave = ?').get(clave)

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
      if (aviso) await despachar(clave, etiqueta, aviso, hoy)
    }

    resultados.push({ clave, etiqueta, vence, aviso })
  }

  if (enviar) guardarAjuste('ultimo_chequeo_secretos', new Date().toISOString())

  console.log(
    `[vencimientos] secretos ${motivo}${enviar ? '' : ' (dry-run)'}: ${resultados.length} revisado(s)`
  )
  return { hoy, resultados }
}

async function despachar(clave, etiqueta, aviso, hoy) {
  const { asunto, texto, html } = armarMailSecreto(aviso, { etiqueta })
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

export function armarMailSecreto(aviso, { etiqueta }) {
  const vence = fechaLegible(aviso.vence)

  if (aviso.tipo === 'vencido') {
    return {
      asunto: `[Vencimientos Rivara] VENCIDO: el secreto de ${etiqueta} no sirve más`,
      html: maqueta({
        tono: 'alerta',
        titulo: `El secreto de ${etiqueta} venció`,
        intro: 'Entra ya no emite token con ese secreto: la integración está cortada hasta que se reemplace.',
        dato: { etiqueta: 'Venció el', valor: vence, pie: `hace ${Math.abs(aviso.dias)} días` },
        nota: DECLARADA,
      }),
      texto: [
        `El secreto de aplicación de ${etiqueta} venció el ${vence}.`,
        '',
        'Entra ya no emite token con ese secreto, así que la integración',
        'está cortada hasta que se reemplace.',
        '',
        COMO_RENOVAR,
        '',
        DECLARADA,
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
      nota: DECLARADA,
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
      '',
      DECLARADA,
    ].join('\n'),
  }
}
