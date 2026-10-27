import { fechaLegible, plazoTexto } from './fechas.js'
import { diasEntre } from './fechas.js'
import { umbralPendiente } from './avisosDominios.js'
import { maqueta } from './maqueta.js'

// Mismo criterio que con los dominios: logica pura, probada sin red y sin
// esperar a que un certificado venza de verdad.
//
// La diferencia con un dominio es que un certificado NO tiene periodo de
// gracia. El dia que vence, ARCA deja de aceptar el token y la facturacion
// electronica se corta; no hay 45 dias de margen. Por eso vencido el aviso es
// diario y no hay estado "liberado".

export function severidadCert({ dias, legible = true }) {
  if (!legible) return 'ilegible'
  if (dias == null) return 'desconocido'
  if (dias < 0) return 'vencido'
  if (dias <= 15) return 'critico'
  if (dias <= 45) return 'proximo'
  return 'ok'
}

export const ETIQUETA_CERT = {
  ok: 'Al día',
  proximo: 'Por vencer',
  critico: 'Urgente',
  vencido: 'Vencido',
  ilegible: 'No se pudo leer',
  desconocido: 'Sin dato',
}

export function decidirAvisoCert({
  hoy, vence, estado = {}, umbrales = [60, 30, 15, 7, 3, 1, 0],
}) {
  const previo = estado ?? {}

  // Renovado: el .crt del servidor ya es otro, con fecha posterior.
  if (vence && previo.venceAvisado && vence > previo.venceAvisado) {
    return { tipo: 'renovado', vence, venceAnterior: previo.venceAvisado, dias: diasEntre(hoy, vence) }
  }

  if (!vence) return null

  const dias = diasEntre(hoy, vence)

  // Vencido: aviso diario. No hay nada que esperar, la facturacion ya no sale.
  if (dias < 0) {
    if (previo.ultimoAvisoEn === hoy) return null
    return { tipo: 'vencido', vence, dias }
  }

  const umbral = umbralPendiente({ dias, umbrales, umbralAvisado: previo.umbralAvisado })
  return umbral == null ? null : { tipo: 'umbral', vence, dias, umbral }
}

// ---- Textos del mail ------------------------------------------------------

const COMO_RENOVAR = [
  'Para renovarlo: generar un nuevo pedido de certificado (CSR), subirlo en ARCA',
  '(Administrador de Relaciones de Clave Fiscal → Certificados Digitales), descargar',
  'el .crt nuevo y reemplazar el archivo en la carpeta del servidor.',
].join('\n')

export function armarMailCert(aviso, { etiqueta, ruta }) {
  const vence = fechaLegible(aviso.vence)

  if (aviso.tipo === 'renovado') {
    return {
      asunto: `[Vencimientos Rivara] Certificado de ${etiqueta} renovado hasta el ${vence}`,
      html: maqueta({
        tono: 'ok',
        titulo: `El certificado de ${etiqueta} fue reemplazado`,
        intro: 'Se leyó un certificado nuevo en la carpeta del servidor. No hace falta hacer nada.',
        dato: { etiqueta: 'Nuevo vencimiento', valor: vence },
        datos: [
          { etiqueta: 'Vencimiento anterior', valor: fechaLegible(aviso.venceAnterior) },
          { etiqueta: 'Archivo', valor: ruta },
        ],
      }),
      texto: [
        `El certificado digital de ${etiqueta} fue reemplazado por uno nuevo.`,
        '',
        `Vencimiento anterior: ${fechaLegible(aviso.venceAnterior)}`,
        `Vencimiento nuevo:    ${vence}`,
        `Archivo:              ${ruta}`,
        '',
        'No hace falta hacer nada.',
      ].join('\n'),
    }
  }

  if (aviso.tipo === 'vencido') {
    return {
      asunto: `[Vencimientos Rivara] VENCIDO: el certificado de ${etiqueta} no sirve más`,
      html: maqueta({
        tono: 'alerta',
        titulo: `El certificado de ${etiqueta} venció`,
        intro: 'ARCA ya no acepta este certificado: la facturación electrónica y las liquidaciones que lo usen están cortadas hasta que se reemplace.',
        dato: { etiqueta: 'Venció el', valor: vence, pie: `hace ${Math.abs(aviso.dias)} días` },
        datos: [{ etiqueta: 'Archivo', valor: ruta }],
        nota: 'Hay que generar un pedido de certificado nuevo (CSR), subirlo en ARCA — Administrador de Relaciones de Clave Fiscal, Certificados Digitales —, descargar el .crt y reemplazar el archivo en la carpeta del servidor.',
      }),
      texto: [
        `El certificado digital de ${etiqueta} venció el ${vence}.`,
        '',
        'ARCA ya no acepta ese certificado: la facturación electrónica y las',
        'liquidaciones que lo usen están cortadas hasta que se reemplace.',
        '',
        `Días desde el vencimiento: ${Math.abs(aviso.dias)}`,
        `Archivo:                   ${ruta}`,
        '',
        COMO_RENOVAR,
        '',
        'Este aviso se repite todos los días hasta que se reemplace el archivo.',
      ].join('\n'),
    }
  }

  const urgente = aviso.dias <= 7
  return {
    asunto: `[Vencimientos Rivara] ${urgente ? 'URGENTE: ' : ''}certificado de ${etiqueta} ${plazoTexto(aviso.dias)} (${vence})`,
    html: maqueta({
      tono: urgente ? 'alerta' : 'ok',
      titulo: `El certificado de ${etiqueta} ${plazoTexto(aviso.dias)}`,
      intro: 'Un certificado no tiene período de gracia: el mismo día que vence, ARCA deja de aceptarlo y la facturación electrónica se corta.',
      dato: { etiqueta: 'Vence el', valor: vence, pie: plazoTexto(aviso.dias) },
      datos: [
        { etiqueta: 'Días restantes', valor: String(aviso.dias) },
        { etiqueta: 'Archivo', valor: ruta },
      ],
      nota: 'Se renueva generando un pedido de certificado (CSR), subiéndolo en ARCA y reemplazando el .crt en la carpeta del servidor.',
    }),
    texto: [
      `El certificado digital de ${etiqueta} ${plazoTexto(aviso.dias)}.`,
      '',
      `Vencimiento:    ${vence}`,
      `Días restantes: ${aviso.dias}`,
      `Archivo:        ${ruta}`,
      '',
      'Un certificado vencido no tiene período de gracia: el mismo día que vence,',
      'ARCA deja de aceptarlo y la facturación electrónica se corta.',
      '',
      COMO_RENOVAR,
    ].join('\n'),
  }
}

export function armarMailCertIlegible({ fallos, problemas }) {
  const titulo = problemas.length === 1
    ? `No se puede leer el certificado de ${problemas[0].etiqueta}`
    : `No se pueden leer ${problemas.length} certificados`

  return {
    asunto: `[Vencimientos Rivara] ${titulo}`,
    html: maqueta({
      tono: 'alerta',
      titulo,
      intro: 'El chequeo no pudo abrir el archivo en el recurso de red.',
      datos: [
        ...problemas.map((p) => ({ etiqueta: p.etiqueta, valor: p.error })),
        { etiqueta: 'Intentos fallidos seguidos', valor: String(fallos) },
      ],
      nota: 'Mientras no se puedan leer, nadie va a avisar si esos certificados vencen. Revisar que el recurso de red esté accesible y que las credenciales sigan siendo válidas: una contraseña de red vencida da este error.',
    }),
    texto: [
      'No se pudo leer el vencimiento de:',
      '',
      ...problemas.map((p) => `  · ${p.etiqueta} (${p.ruta}): ${p.error}`),
      '',
      `Intentos fallidos consecutivos: ${fallos}`,
      '',
      'Mientras no se puedan leer, nadie va a avisar si esos certificados vencen.',
      'Revisar que el recurso de red esté accesible y que las credenciales del',
      '.env sigan siendo válidas (una contraseña de red vencida da este error).',
    ].join('\n'),
  }
}
