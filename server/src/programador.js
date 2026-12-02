import { config } from './config.js'
import { leerAjuste } from './db.js'
import { hoyLocal } from './fechas.js'
import { verificar as verificarDominios } from './dominios.js'
import { verificarCertificados } from './certificados.js'
import { verificarSecretos } from './secretos.js'

const PASO_MS = 10 * 60 * 1000

const horaLocal = () =>
  Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: config.zona, hour: '2-digit', hour12: false,
  }).format(new Date()))

// Un chequeo completo: dominios y certificados. Es lo que corre el loop
// diario y lo que dispara el boton "Verificar ahora".
export async function verificarTodo({ enviar = true, motivo = 'automatico' } = {}) {
  const dominios = await verificarDominios({ enviar, motivo })
  const certificados = await verificarCertificados({ enviar, motivo })
  const secretos = await verificarSecretos({ enviar, motivo })
  return { dominios, certificados, secretos }
}

// Un loop propio en vez de cron dentro del contenedor: no hay que instalar
// nada mas y el chequeo se dispara igual despues de un reinicio a media
// manana, porque la condicion es "hoy todavia no se chequeo", no "son las 9".
export function programar() {
  const paso = () => {
    try {
      if (leerAjuste('ultimo_chequeo_dia') === hoyLocal()) return
      if (horaLocal() < config.hora) return
      verificarTodo({ motivo: 'automatico' }).catch((e) =>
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
    `(${config.zona}) — ${config.dominios.length} dominio(s), ` +
    `${config.certificados.length} certificado(s) y ${config.secretos.length} secreto(s)`
  )
}
