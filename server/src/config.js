// Toda la configuracion en un solo lugar, leida del entorno y validada al
// arrancar. Nada de credenciales en el codigo: el .env queda fuera de git.

const lista = (valor) =>
  String(valor ?? '').split(',').map((x) => x.trim()).filter(Boolean)

const numero = (valor, porDefecto) => {
  const n = Number(valor)
  return Number.isFinite(n) ? n : porDefecto
}

// Los dominios de Rivara vienen por defecto para que la app arranque util
// incluso sin .env; igual se pueden cambiar por entorno sin tocar el codigo.
const DOMINIOS_POR_DEFECTO = 'rivara.com.ar,latranqueraverde.com.ar,praderanatural.com.ar'

export const config = {
  puerto: numero(process.env.PORT, 80),
  dataDir: process.env.DATA_DIR || '/data',

  dominios: lista(process.env.DOMINIOS || DOMINIOS_POR_DEFECTO).map((d) => d.toLowerCase()),

  // Umbrales de aviso, en dias restantes. Ordenados de mayor a menor: es el
  // orden en que se recorren y el que espera decidirAviso().
  umbrales: (() => {
    const crudos = lista(process.env.DOMINIOS_UMBRALES || '30,15,7,3,1,0')
      .map(Number).filter((n) => Number.isInteger(n) && n >= 0)
    return [...new Set(crudos)].sort((a, b) => b - a)
  })(),

  // NIC Argentina da 45 dias de gracia despues del vencimiento. Durante ese
  // plazo el dominio sigue siendo del titular pero queda sin DNS.
  graciaDias: numero(process.env.DOMINIOS_GRACIA_DIAS, 45),

  // Hora local del chequeo diario.
  hora: Math.min(23, Math.max(0, numero(process.env.DOMINIOS_HORA, 9))),
  zona: process.env.TZ || 'America/Argentina/Buenos_Aires',

  // Fallos consecutivos antes de avisar que el chequeo no funciona. Una
  // herramienta de alertas que falla en silencio es peor que no tenerla.
  fallosParaAvisar: numero(process.env.DOMINIOS_FALLOS_PARA_AVISAR, 3),

  smtp: {
    host: process.env.SMTP_HOST || '',
    puerto: numero(process.env.SMTP_PUERTO || process.env.SMTP_PORT, 587),
    // starttls (587), ssl (465) o none (25 interno).
    seguridad: (process.env.SMTP_SEGURIDAD || process.env.SMTP_SECURITY || 'starttls').toLowerCase(),
    usuario: process.env.SMTP_USUARIO || process.env.SMTP_USER || '',
    password: process.env.SMTP_PASSWORD || process.env.SMTP_PASS || '',
    // Algunos servidores internos usan certificado autofirmado. Por defecto se
    // valida; se puede relajar a mano sabiendo lo que se hace.
    verificarCertificado: (process.env.SMTP_VERIFICAR_CERTIFICADO ?? 'true') !== 'false',
  },

  mailDesde: process.env.MAIL_DESDE || process.env.MAIL_FROM || '',
  mailPara: lista(process.env.MAIL_PARA || process.env.MAIL_TO),

  // Para el enlace "volver al portal". El host lo pone el navegador, asi que
  // alcanza con el puerto y el mismo build sirve en cualquier maquina.
  portalPuerto: numero(process.env.PORTAL_PUERTO, 1003),

  jwtSecret: process.env.JWT_SECRET || '',
}

// Lo que el panel puede mostrar sin filtrar secretos. La contrasena del SMTP
// no sale nunca de aca, ni siquiera enmascarada.
export const configPublica = () => ({
  dominios: config.dominios,
  umbrales: config.umbrales,
  graciaDias: config.graciaDias,
  hora: config.hora,
  zona: config.zona,
  portalPuerto: config.portalPuerto,
  mail: {
    configurado: Boolean(config.smtp.host && config.mailDesde && config.mailPara.length),
    host: config.smtp.host || null,
    puerto: config.smtp.puerto,
    seguridad: config.smtp.seguridad,
    desde: config.mailDesde || null,
    para: config.mailPara,
  },
})
