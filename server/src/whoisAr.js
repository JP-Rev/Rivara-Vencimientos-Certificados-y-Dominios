import net from 'node:net'

// NIC Argentina no publica una API de consulta de vencimientos, pero si expone
// un servidor WHOIS propio en el puerto 43. Se habla el protocolo a mano con
// un socket en vez de invocar el binario `whois`: la imagen es node:alpine y no
// lo trae, y asi el timeout y los reintentos quedan bajo nuestro control.
const HOST = process.env.DOMINIOS_WHOIS_HOST || 'whois.nic.ar'
const PUERTO = Number(process.env.DOMINIOS_WHOIS_PUERTO || 43)
const TIMEOUT_MS = Number(process.env.DOMINIOS_WHOIS_TIMEOUT_MS || 12_000)
const INTENTOS = Number(process.env.DOMINIOS_WHOIS_INTENTOS || 3)

export const whoisHost = () => `${HOST}:${PUERTO}`

// Una sola consulta, sin reintentos. El protocolo es: se abre el socket, se
// manda el dominio terminado en CRLF y el servidor contesta y cierra.
function consultaCruda(dominio) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: HOST, port: PUERTO })
    let respuesta = ''
    let terminado = false

    const terminar = (error, valor) => {
      if (terminado) return
      terminado = true
      socket.destroy()
      error ? reject(error) : resolve(valor)
    }

    socket.setTimeout(TIMEOUT_MS)
    socket.on('connect', () => socket.write(`${dominio}\r\n`))
    socket.on('data', (trozo) => { respuesta += trozo })
    socket.on('end', () => terminar(null, respuesta))
    socket.on('timeout', () => terminar(new Error(`${whoisHost()} no respondio en ${TIMEOUT_MS / 1000}s`)))
    socket.on('error', (e) => terminar(new Error(`no se pudo consultar ${whoisHost()}: ${e.message}`)))
  })
}

const dormir = (ms) => new Promise((listo) => setTimeout(listo, ms))

// Reintentos con backoff (2s, 4s). Son pocos y espaciados a proposito: el
// chequeo es una vez por dia por dominio y no hay que castigar al servidor de
// NIC, que es gratuito y compartido.
export async function consultarWhois(dominio) {
  let ultimo
  for (let intento = 1; intento <= INTENTOS; intento++) {
    try {
      const respuesta = await consultaCruda(dominio)
      if (!respuesta.trim()) throw new Error('respuesta vacia')
      return respuesta
    } catch (e) {
      ultimo = e
      if (intento < INTENTOS) await dormir(2000 * intento)
    }
  }
  throw ultimo
}

// ---- Parser ---------------------------------------------------------------

// El nombre del campo de vencimiento no esta documentado y cambio al menos una
// vez en el historial del WHOIS de NIC, asi que se aceptan varios alias en vez
// de atarse a uno. Mismo criterio para el resto de los campos: lo que no
// coincida queda en null y el panel lo muestra como desconocido, pero el
// vencimiento —que es el unico dato que importa— se busca por todos los
// nombres plausibles.
const ALIAS = {
  vence: ['expire', 'expires', 'expiry', 'expiry date', 'expiration', 'expiration date',
    'expire date', 'registry expiry date', 'paid-till', 'renewal date',
    'vencimiento', 'fecha de vencimiento', 'fecha de expiracion'],
  registradoEn: ['registered', 'created', 'creation date', 'fecha de alta', 'fecha de registro'],
  cambiadoEn: ['changed', 'updated', 'last updated', 'modificado', 'fecha de modificacion'],
  registrante: ['registrant', 'registrant name', 'registrante', 'titular'],
  registrador: ['registrar', 'registrador', 'agente registrador'],
}

const NS = ['nserver', 'nameserver', 'name server', 'ns']

// Que el dominio no este registrado no es un error del chequeo: es una
// respuesta valida, y de las importantes (significa que se perdio).
const LIBRE = /(no se encuentra registrad|no existe el dominio|dominio no registrad|not found|no entries found|no match|disponible para (su )?registr)/i

// Si NIC corta por abuso hay que tratarlo como fallo y reintentar otro dia, no
// como "sin fecha de vencimiento".
const LIMITE = /(l[ií]mite de consultas|excedi[oó]|too many requests|rate limit|query limit|access denied|connection refused by)/i

// Normaliza para comparar nombres de campo: sin acentos, sin mayusculas y sin
// guiones bajos, que es donde difieren las variantes del mismo campo.
const normalizar = (texto) =>
  texto.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/_/g, ' ').replace(/\s+/g, ' ').trim()

// Devuelve 'YYYY-MM-DD' o null. Se queda solo con la fecha y descarta hora y
// zona: el vencimiento de NIC es a nivel dia y mezclar husos solo agrega
// errores de un dia para arriba o para abajo.
export function fechaDesde(valor) {
  if (!valor) return null
  const texto = String(valor).trim()

  // 2026-11-20, 2026-11-20 00:00:00, 2026-11-20T00:00:00.000-03:00
  const iso = texto.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (iso) return armarFecha(iso[1], iso[2], iso[3])

  // 20/11/2026, 20-11-2026. Dia primero: es el orden que se usa en Argentina.
  const latino = texto.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/)
  if (latino) return armarFecha(latino[3], latino[2], latino[1])

  return null
}

function armarFecha(anio, mes, dia) {
  const a = Number(anio), m = Number(mes), d = Number(dia)
  if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null
  // Rechaza un 31 de febrero: sin esto una respuesta rara entraria como fecha
  // valida y el calculo de dias saldria corrido.
  const prueba = new Date(Date.UTC(a, m - 1, d))
  if (prueba.getUTCMonth() !== m - 1 || prueba.getUTCDate() !== d) return null
  return `${String(a).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function parsearWhois(respuesta) {
  const texto = String(respuesta ?? '')

  if (LIMITE.test(texto)) {
    return { error: 'el servidor WHOIS rechazo la consulta (posible limite de consultas)' }
  }

  const campos = {}
  const nameservers = []

  for (const linea of texto.split(/\r?\n/)) {
    // Las lineas que arrancan con % o # son el descargo legal de NIC, no datos.
    if (!linea.trim() || /^\s*[%#]/.test(linea)) continue
    const corte = linea.indexOf(':')
    if (corte < 1) continue

    const clave = normalizar(linea.slice(0, corte))
    const valor = linea.slice(corte + 1).trim()
    if (!valor) continue

    if (NS.includes(clave)) {
      // La linea de nserver puede traer el nombre y la IP separados por espacio.
      nameservers.push(valor.split(/\s+/)[0].toLowerCase())
      continue
    }
    for (const [destino, alias] of Object.entries(ALIAS)) {
      if (alias.includes(clave) && campos[destino] === undefined) campos[destino] = valor
    }
  }

  const vence = fechaDesde(campos.vence)

  // Primero el vencimiento y despues el "no registrado": una respuesta con
  // fecha es un dominio vivo aunque el texto legal mencione disponibilidad.
  if (!vence && LIBRE.test(texto)) {
    return { registrado: false, vence: null, nameservers: [], crudo: texto }
  }

  return {
    registrado: true,
    vence,
    registradoEn: fechaDesde(campos.registradoEn),
    cambiadoEn: fechaDesde(campos.cambiadoEn),
    registrante: campos.registrante ?? null,
    registrador: campos.registrador ?? null,
    nameservers: [...new Set(nameservers)],
    // Se devuelve siempre; quien llama decide si lo guarda. Solo se persiste
    // cuando no se encontro la fecha, que es cuando hay algo que diagnosticar.
    crudo: texto,
  }
}
