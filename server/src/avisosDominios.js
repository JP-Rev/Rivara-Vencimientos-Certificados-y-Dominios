import { diasEntre, fechaLegible, plazoTexto, sumarDias } from './fechas.js'
import { maqueta } from './maqueta.js'

// Decision de que avisar y con que texto. Todo lo de este archivo es puro
// (entra la fecha de hoy y el estado guardado, sale un aviso o null) para que
// los umbrales y el periodo de gracia se puedan probar sin red, sin base y sin
// esperar un ano a que venza un dominio de verdad.

// Clasificacion del estado de un dominio. Es lo que pinta el chip del panel y
// lo que decide si la portada muestra el cartel.
export function severidad({ dias, registrado = true, graciaDias = 45 }) {
  if (registrado === false) return 'perdido'
  if (dias == null) return 'desconocido'
  if (dias < -graciaDias) return 'perdido'
  if (dias < 0) return 'gracia'
  if (dias <= 7) return 'critico'
  if (dias <= 30) return 'proximo'
  return 'ok'
}

export const ETIQUETA_SEVERIDAD = {
  ok: 'Al día',
  proximo: 'Por vencer',
  critico: 'Urgente',
  gracia: 'Vencido',
  perdido: 'Liberado',
  desconocido: 'Sin dato',
}

// Decide el aviso de un dominio. `estado` es la fila guardada del chequeo
// anterior; `null` o campos vacios significan que es la primera vez.
//
// Devuelve null cuando no hay nada que avisar, que es el caso normal: la
// herramienta tiene que ser silenciosa para que un mail suyo signifique algo.
export function decidirAviso({
  hoy, vence, registrado = true, estado = {}, umbrales = [30, 15, 7, 3, 1, 0], graciaDias = 45,
}) {
  const previo = estado ?? {}

  // Renovado: la fecha que trae el WHOIS es posterior a la que teniamos. Va
  // primero porque reinicia los umbrales; si no, el proximo aviso saldria con
  // el umbral viejo y la fecha nueva.
  if (vence && previo.venceAvisado && vence > previo.venceAvisado) {
    return { tipo: 'renovado', vence, venceAnterior: previo.venceAvisado, dias: diasEntre(hoy, vence) }
  }

  if (registrado === false) {
    return previo.avisoLiberado ? null : { tipo: 'liberado', vence: previo.venceAvisado ?? vence, dias: null }
  }

  // Sin fecha no se puede calcular nada. No se avisa por mail (el WHOIS pudo
  // haber cambiado de formato, no es un problema del dominio): queda como
  // "sin dato" en el panel, y el aviso de chequeo fallido cubre la ceguera.
  if (!vence) return null

  const dias = diasEntre(hoy, vence)

  // Pasado el periodo de gracia el dominio pudo haberse liberado. Un solo
  // mail: a partir de ahi ya no hay nada que hacer desde el portal.
  if (dias < -graciaDias) {
    return previo.avisoLiberado ? null : { tipo: 'liberado', vence, dias }
  }

  // Periodo de gracia: el dominio esta sin DNS, asi que el mail es diario
  // hasta que se renueve o se libere.
  if (dias < 0) {
    if (previo.ultimoAvisoEn === hoy) return null
    return { tipo: 'gracia', vence, dias, diasParaLiberarse: graciaDias + dias }
  }

  // Antes de vencer: se avisa en el umbral mas cercano que todavia no se
  // notifico. Si el servicio estuvo caido y se saltearon umbrales, sale un
  // solo mail (el del umbral que corresponde hoy) y no una rafaga.
  const umbral = umbralPendiente({ dias, umbrales, umbralAvisado: previo.umbralAvisado })
  return umbral == null ? null : { tipo: 'umbral', vence, dias, umbral }
}

/**
 * El umbral que corresponde avisar hoy, o null si no hay ninguno nuevo.
 *
 * Se elige el umbral mas chico de los que todavia cubren los dias restantes.
 * Si el servicio estuvo caido y se saltearon umbrales, sale uno solo —el que
 * corresponde hoy— y no una rafaga de mails atrasados.
 */
export function umbralPendiente({ dias, umbrales, umbralAvisado }) {
  const candidatos = [...umbrales].filter((u) => u >= dias)
  if (!candidatos.length) return null

  const umbral = Math.min(...candidatos)
  if (umbralAvisado != null && umbral >= umbralAvisado) return null
  return umbral
}

// ---- Textos del mail ------------------------------------------------------

const RENOVACION =
  'La renovación no es automática: se hace en TAD con CUIT y Clave Fiscal, y la ventana ' +
  'va desde 30 días antes del vencimiento hasta 45 días después.\n' +
  'Trámites a Distancia: https://tramitesadistancia.gob.ar/'

export const TAD = 'https://tramitesadistancia.gob.ar/'
const RENOVAR = { texto: 'Renovar en Trámites a Distancia', url: TAD }

export function armarMail(aviso, { dominio, graciaDias = 45 }) {
  const vence = fechaLegible(aviso.vence)
  const limite = aviso.vence ? fechaLegible(sumarDias(aviso.vence, graciaDias)) : 'desconocida'

  if (aviso.tipo === 'renovado') {
    return {
      asunto: `[Vencimientos Rivara] ${dominio} renovado hasta el ${vence}`,
      html: maqueta({
        tono: 'ok',
        titulo: `${dominio} quedó renovado`,
        intro: `El dominio figura renovado en NIC Argentina. No hace falta hacer nada: los avisos vuelven a empezar cuando se acerque la nueva fecha.`,
        dato: { etiqueta: 'Nuevo vencimiento', valor: vence },
        datos: [{ etiqueta: 'Vencimiento anterior', valor: fechaLegible(aviso.venceAnterior) }],
      }),
      texto: [
        `El dominio ${dominio} figura renovado en NIC Argentina.`,
        '',
        `Vencimiento anterior: ${fechaLegible(aviso.venceAnterior)}`,
        `Vencimiento nuevo:    ${vence}`,
        '',
        'No hace falta hacer nada. Los avisos vuelven a empezar cuando se acerque la nueva fecha.',
      ].join('\n'),
    }
  }

  if (aviso.tipo === 'liberado') {
    return {
      asunto: `[Vencimientos Rivara] ATENCIÓN: ${dominio} pudo haberse liberado`,
      html: maqueta({
        tono: 'alerta',
        titulo: `${dominio} pudo haberse liberado`,
        intro: `Pasó el período de gracia de ${graciaDias} días sin renovarse. NIC Argentina lo libera y cualquiera puede registrarlo.`,
        dato: { etiqueta: 'Venció el', valor: vence },
        nota: 'Si todavía figura disponible conviene intentar registrarlo cuanto antes. <strong>Este es el último aviso automático para este dominio.</strong>',
        accion: RENOVAR,
      }),
      texto: [
        `El dominio ${dominio} pasó el período de gracia de ${graciaDias} días sin renovarse.`,
        '',
        `Vencimiento: ${vence}`,
        '',
        'Pasado ese plazo NIC Argentina lo libera y cualquiera puede registrarlo. Si todavía',
        'figura disponible conviene intentar registrarlo cuanto antes.',
        '',
        'Este es el último aviso automático para este dominio.',
      ].join('\n'),
    }
  }

  if (aviso.tipo === 'gracia') {
    return {
      asunto: `[Vencimientos Rivara] URGENTE: ${dominio} venció — ${aviso.diasParaLiberarse} días para que se libere`,
      html: maqueta({
        tono: 'alerta',
        titulo: `${dominio} está vencido`,
        intro: 'Mientras esté vencido, el dominio queda sin DNS: la web, las APIs y el correo que dependan de él no funcionan.',
        dato: { etiqueta: 'Venció el', valor: vence, pie: `hace ${Math.abs(aviso.dias)} días` },
        datos: [
          { etiqueta: 'Se libera el', valor: limite },
          { etiqueta: 'Días para que se libere', valor: String(aviso.diasParaLiberarse) },
        ],
        nota: 'La renovación no es automática: se hace en TAD con CUIT y Clave Fiscal. Este aviso se repite todos los días hasta que se renueve.',
        accion: RENOVAR,
      }),
      texto: [
        `El dominio ${dominio} venció el ${vence} y está en el período de gracia.`,
        '',
        'Mientras esté vencido el dominio queda SIN DNS: la web, las APIs y el correo',
        'que dependan de él no funcionan.',
        '',
        `Días desde el vencimiento: ${Math.abs(aviso.dias)}`,
        `Se libera el:              ${limite} (en ${aviso.diasParaLiberarse} días)`,
        '',
        RENOVACION,
        '',
        'Este aviso se repite todos los días hasta que el dominio se renueve.',
      ].join('\n'),
    }
  }

  // Umbral.
  const urgente = aviso.dias <= 3
  return {
    asunto: `[Vencimientos Rivara] ${urgente ? 'URGENTE: ' : ''}${dominio} ${plazoTexto(aviso.dias)} (${vence})`,
    html: maqueta({
      tono: urgente ? 'alerta' : 'ok',
      titulo: `${dominio} ${plazoTexto(aviso.dias)}`,
      intro: 'La renovación de un dominio .ar no es automática: hay que hacer el trámite a mano en TAD, con CUIT y Clave Fiscal.',
      dato: { etiqueta: 'Vence el', valor: vence, pie: plazoTexto(aviso.dias) },
      datos: [
        { etiqueta: 'Días restantes', valor: String(aviso.dias) },
        { etiqueta: 'Fin del período de gracia', valor: limite },
      ],
      nota: 'Si no se renueva, al vencer el dominio queda <strong>sin DNS</strong> hasta que se acredite el pago.',
      accion: RENOVAR,
    }),
    texto: [
      `El dominio ${dominio} ${plazoTexto(aviso.dias)}.`,
      '',
      `Vencimiento:        ${vence}`,
      `Días restantes:     ${aviso.dias}`,
      `Fin de la gracia:   ${limite}`,
      '',
      RENOVACION,
      '',
      'Si no se renueva, al vencer el dominio queda sin DNS hasta que se pague.',
    ].join('\n'),
  }
}

export function armarMailFallo({ dominios, fallos, detalle }) {
  return {
    asunto: `[Vencimientos Rivara] El chequeo de vencimientos falla desde hace ${fallos} intentos`,
    html: maqueta({
      tono: 'alerta',
      titulo: 'El chequeo de dominios está fallando',
      intro: `No se pudo consultar el vencimiento de: ${dominios.join(', ')}.`,
      datos: [
        { etiqueta: 'Intentos fallidos seguidos', valor: String(fallos) },
        { etiqueta: 'Último error', valor: detalle },
      ],
      nota: 'Mientras el chequeo falle, nadie va a avisar de un vencimiento próximo. Conviene revisar a mano en nic.ar y verificar que el servidor tenga salida al puerto 43 de whois.nic.ar.',
    }),
    texto: [
      `No se pudo consultar el vencimiento de: ${dominios.join(', ')}.`,
      '',
      `Intentos fallidos consecutivos: ${fallos}`,
      `Último error: ${detalle}`,
      '',
      'Mientras el chequeo falle, el portal no puede avisar de un vencimiento próximo.',
      'Conviene revisar a mano en https://nic.ar y verificar que el servidor tenga',
      'salida al puerto 43 de whois.nic.ar.',
    ].join('\n'),
  }
}

export function armarMailRecuperado({ dominios }) {
  return {
    asunto: '[Vencimientos Rivara] El chequeo de vencimientos volvió a funcionar',
    html: maqueta({
      tono: 'ok',
      titulo: 'El chequeo volvió a funcionar',
      intro: `Se pudo volver a consultar: ${dominios.join(', ')}. No hace falta hacer nada.`,
    }),
    texto: [
      `Se pudo volver a consultar: ${dominios.join(', ')}.`,
      '',
      'No hace falta hacer nada.',
    ].join('\n'),
  }
}
