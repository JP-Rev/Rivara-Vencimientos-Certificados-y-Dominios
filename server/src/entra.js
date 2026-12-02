import { config } from './config.js'

// Lectura de la fecha de vencimiento de un secreto de aplicacion en Entra ID,
// por Microsoft Graph. Es lo que evita tener la fecha anotada a mano.
//
// La credencial de esta app deberia ser una registracion PROPIA de solo
// lectura (Application.Read.All): puede leer los metadatos de cualquier
// aplicacion del directorio, pero no toca archivos ni buzones de nadie.
//
// Reusar aca la credencial de la app que se quiere vigilar tambien funciona
// —ya tiene permiso para leerse a si misma— pero le da a esta herramienta el
// acceso de esa app (en el caso de movimiento-granos, el OneDrive entero),
// que no necesita para saber una fecha.

// Las URL se pueden redirigir por entorno para probar contra un Graph
// simulado, igual que DOMINIOS_WHOIS_HOST con el WHOIS. En produccion no se
// definen.
const LOGIN = process.env.ENTRA_LOGIN_URL || 'https://login.microsoftonline.com'

// El recurso y la URL de la API son dos cosas distintas, y confundirlas cuesta
// un AADSTS500011 ("resource principal not found"): el scope del token se pide
// para el recurso, SIN la version, y el /v1.0 va solo en la URL de la consulta.
const RECURSO = process.env.ENTRA_GRAPH_URL || 'https://graph.microsoft.com'
const GRAPH = `${RECURSO}/v1.0`

export const SCOPE = `${RECURSO}/.default`

export const entraConfigurado = () =>
  Boolean(config.entra.tenantId && config.entra.clientId && config.entra.clientSecret)

// El token de client_credentials dura una hora. Se cachea en memoria: el
// chequeo es diario, pero un chequeo manual puede mirar varios secretos
// seguidos y no tiene sentido pedir un token por cada uno.
let token = null
let tokenVence = 0

async function obtenerToken() {
  if (token && Date.now() < tokenVence) return token

  const cuerpo = new URLSearchParams({
    client_id: config.entra.clientId,
    client_secret: config.entra.clientSecret,
    scope: SCOPE,
    grant_type: 'client_credentials',
  })

  const res = await fetch(`${LOGIN}/${config.entra.tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: cuerpo,
    signal: AbortSignal.timeout(15_000),
  })

  const datos = await res.json().catch(() => ({}))
  if (!res.ok || !datos.access_token) {
    // El error de Entra es util y no lleva secretos: se propaga tal cual.
    throw new Error(datos.error_description?.split('\n')[0] || `Entra respondio ${res.status}`)
  }

  token = datos.access_token
  // Un minuto de margen, para no usar un token que vence en el camino.
  tokenVence = Date.now() + ((datos.expires_in ?? 3600) - 60) * 1000
  return token
}

export const esAppId = (valor) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(valor ?? '').trim())

/**
 * Devuelve { vence, nombre, cuantos } de la registracion.
 *
 * Si hay varios secretos cargados —lo normal durante una rotacion, cuando
 * conviven el viejo y el nuevo— se toma el que vence MAS TARDE: es el que
 * mantiene viva la integracion. Avisar por el viejo seria una falsa alarma
 * justo despues de haber hecho las cosas bien.
 */
export async function leerSecreto(appId) {
  if (!entraConfigurado()) {
    throw new Error('faltan ENTRA_TENANT_ID, ENTRA_CLIENT_ID o ENTRA_CLIENT_SECRET en el .env')
  }

  const url = `${GRAPH}/applications(appId='${encodeURIComponent(appId)}')` +
    '?$select=displayName,passwordCredentials'

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${await obtenerToken()}` },
    signal: AbortSignal.timeout(20_000),
  })

  const datos = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(explicar(datos, res.status))

  return interpretar(datos)
}

// Separado de la llamada para poder probarlo sin red.
export function interpretar(datos) {
  const credenciales = (datos.passwordCredentials ?? [])
    .map((c) => ({ vence: String(c.endDateTime ?? '').slice(0, 10), nombre: c.displayName }))
    .filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.vence))
    .sort((a, b) => (a.vence < b.vence ? 1 : -1))

  if (!credenciales.length) {
    // Una registracion puede autenticarse con certificado en vez de secreto.
    // No es un error del chequeo, pero tampoco hay fecha que vigilar.
    throw new Error('la registración no tiene ningún secreto de cliente cargado')
  }

  return {
    vence: credenciales[0].vence,
    nombre: datos.displayName ?? null,
    cuantos: credenciales.length,
  }
}

function explicar(datos, estado) {
  const mensaje = datos?.error?.message ?? `Graph respondio ${estado}`
  if (/Insufficient privileges|Authorization_RequestDenied/i.test(mensaje)) {
    return `${mensaje} — a la credencial del .env le falta el permiso Application.Read.All, que otorga un administrador de Entra.`
  }
  if (/Request_ResourceNotFound|does not exist/i.test(mensaje)) {
    return `${mensaje} — revisá el appId configurado en SECRETOS.`
  }
  return mensaje
}
