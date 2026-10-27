// Utilidades de fecha compartidas por dominios y certificados. Se trabaja
// siempre con cadenas 'YYYY-MM-DD' y se calcula en UTC: asi un cambio de
// horario no suma ni resta medio dia, y no hay objetos Date dando vueltas con
// husos distintos segun donde corra el contenedor.

export const ZONA = process.env.TZ || 'America/Argentina/Buenos_Aires'

// 'YYYY-MM-DD' del dia de hoy en la zona de Argentina. Con `new Date()` crudo
// el calculo de dias restantes se corre un dia cada vez que el contenedor
// corre en UTC, que es lo normal si nadie definio TZ.
export function hoyLocal(zona = ZONA, ahora = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(ahora)
  return partes // en-CA ya formatea como YYYY-MM-DD
}

const aUTC = (fecha) => {
  const [a, m, d] = String(fecha).split('-').map(Number)
  return Date.UTC(a, m - 1, d)
}

// Dias enteros entre dos fechas 'YYYY-MM-DD'. Se calcula en UTC a proposito:
// asi un cambio de horario de verano no suma ni resta medio dia.
export const diasEntre = (desde, hasta) =>
  Math.round((aUTC(hasta) - aUTC(desde)) / 86_400_000)

export const sumarDias = (fecha, dias) => {
  const f = new Date(aUTC(fecha) + dias * 86_400_000)
  return f.toISOString().slice(0, 10)
}

export const fechaLegible = (fecha) => {
  if (!fecha) return 'desconocida'
  const [a, m, d] = String(fecha).split('-')
  return `${d}/${m}/${a}`
}

// Cuanto falta, en palabras. Se usa en el panel y en el asunto del mail.
export function plazoTexto(dias) {
  if (dias == null) return 'sin fecha'
  if (dias === 0) return 'vence hoy'
  if (dias === 1) return 'vence mañana'
  if (dias > 0) return `vence en ${dias} días`
  if (dias === -1) return 'venció ayer'
  return `venció hace ${Math.abs(dias)} días`
}
