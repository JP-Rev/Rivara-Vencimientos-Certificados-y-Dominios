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
const DOMINIOS_POR_DEFECTO = 'rivara.com.ar,latranqueraverde.com.ar,praderanatural.com.ar,pedidosaxion.com.ar'

// Las listas de "Etiqueta=valor" separadas por ";" se escriben igual para
// certificados y secretos, asi que el parseo es uno solo. La clave identifica
// la fila en la base y se deriva de la etiqueta, no del valor: cambiar una
// ruta o corregir una fecha no pierde el estado de los avisos.
const entradas = (crudo, campo) =>
  String(crudo ?? '').split(';').map((e) => e.trim()).filter(Boolean).map((entrada) => {
    const corte = entrada.indexOf('=')
    if (corte < 1) return null
    const etiqueta = entrada.slice(0, corte).trim()
    const valor = entrada.slice(corte + 1).trim()
    if (!etiqueta || !valor) return null
    const clave = etiqueta.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    return { clave, etiqueta, [campo]: valor }
  }).filter(Boolean)

// Los tres certificados de SoftCereal, en el recurso \\server\d. Las rutas van
// con barra normal aunque el recurso sea de Windows: smbclient las traduce.
const CERTIFICADOS_POR_DEFECTO = [
  'Factura Electrónica=Algoritmo/Factura Electronica/certificado.crt',
  'Liquidación electrónica PR=Algoritmo/Liquidacion electronica PR/certificado.crt',
  'Liquidación electrónica LTV=Algoritmo/Liquidacion Electronica LTV/certificado.crt',
].join(';')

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

  // Para los certificados el umbral es mas bajo: que el recurso de red no
  // responda suele ser un problema real y accionable (servidor apagado,
  // contrasena de red vencida, permisos cambiados), no un hipo pasajero como
  // puede serlo una consulta WHOIS. Y cada fallo es un dia entero a ciegas.
  certFallosParaAvisar: numero(process.env.CERTIFICADOS_FALLOS_PARA_AVISAR, 2),

  // --- Certificados digitales (ARCA/AFIP) ---
  // Formato: "Etiqueta=ruta;Etiqueta=ruta". La ruta es relativa al recurso
  // compartido, o absoluta si empieza con "/" (un volumen montado en el
  // contenedor, sin pasar por SMB).
  certificados: entradas(process.env.CERTIFICADOS ?? CERTIFICADOS_POR_DEFECTO, 'ruta'),

  // Secretos de aplicacion (Entra ID) cuya fecha de vencimiento se DECLARA
  // aca, porque no hay archivo que leer: el dato solo lo tiene Entra y
  // consultarlo exigiria darle a esta app una credencial propia con permiso
  // sobre el directorio. Formato: "Etiqueta=AAAA-MM-DD;Etiqueta=AAAA-MM-DD".
  //
  // Es la unica fecha de toda la herramienta que no se relee de su fuente, y
  // por eso el panel y los mails la muestran marcada como declarada: si se
  // rota el secreto y nadie actualiza esta variable, la fecha miente.
  // El valor de cada entrada puede ser una FECHA (declarada a mano) o el
  // appId de la registracion en Entra (se lee de Microsoft Graph). Lo segundo
  // es lo preferible: no envejece.
  secretos: entradas(process.env.SECRETOS ?? '', 'valor'),

  // Credencial con la que esta app le pregunta a Graph. Conviene una
  // registracion propia de SOLO LECTURA (Application.Read.All): asi no tiene
  // acceso a archivos de nadie, solo a los metadatos de las aplicaciones.
  entra: {
    tenantId: process.env.ENTRA_TENANT_ID || '',
    clientId: process.env.ENTRA_CLIENT_ID || '',
    clientSecret: process.env.ENTRA_CLIENT_SECRET || '',
  },

  secretosUmbrales: (() => {
    const crudos = lista(process.env.SECRETOS_UMBRALES || '60,30,15,7,3,1,0')
      .map(Number).filter((n) => Number.isInteger(n) && n >= 0)
    return [...new Set(crudos)].sort((a, b) => b - a)
  })(),

  // Un certificado no tiene periodo de gracia: el dia que vence, ARCA deja de
  // aceptarlo. Por eso los umbrales arrancan antes que los de un dominio.
  certUmbrales: (() => {
    const crudos = lista(process.env.CERTIFICADOS_UMBRALES || '60,30,15,7,3,1,0')
      .map(Number).filter((n) => Number.isInteger(n) && n >= 0)
    return [...new Set(crudos)].sort((a, b) => b - a)
  })(),

  // Credenciales del recurso de red donde viven los .crt. Solo hacen falta si
  // alguna ruta NO es absoluta.
  smb: {
    servidor: process.env.SMB_SERVIDOR || '',
    // El contenedor NO resuelve nombres NetBIOS por broadcast: \\server no
    // existe para el. Con la IP anda; es el mismo problema que ya habia
    // aparecido en Tramites del Registro Automotor (guia-apps.md §5).
    ip: process.env.SMB_IP || '',
    recurso: process.env.SMB_RECURSO || '',
    usuario: process.env.SMB_USUARIO || '',
    password: process.env.SMB_PASSWORD || '',
    dominio: process.env.SMB_DOMINIO || '',
  },

  smtp: {
    host: process.env.SMTP_HOST || '',
    puerto: numero(process.env.SMTP_PUERTO || process.env.SMTP_PORT, 587),
    // none (relay interno, 25), starttls (587) o ssl (465).
    //
    // El default es `none` porque la convencion de la intranet es salir por el
    // relay `notificador`, que no cifra ni autentica: asi las cuatro variables
    // que pide el contrato de despliegue (SMTP_HOST, SMTP_PORT, MAIL_FROM,
    // MAIL_TO) alcanzan para que la app mande, sin una quinta que recordar.
    // Hablarle directo a un proveedor externo es ahora lo que hay que declarar.
    seguridad: (process.env.SMTP_SEGURIDAD || process.env.SMTP_SECURITY || 'none').toLowerCase(),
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

  // Un mail no sabe desde que host se abre, asi que para poner un enlace hay
  // que decirselo. Si no estan definidas, los mails salen sin boton: es
  // preferible eso a un enlace roto.
  appUrl: process.env.APP_URL || '',

  jwtSecret: process.env.JWT_SECRET || '',
}

// Lo que el panel puede mostrar sin filtrar secretos. La contrasena del SMTP
// no sale nunca de aca, ni siquiera enmascarada.
export const configPublica = () => ({
  dominios: config.dominios,
  umbrales: config.umbrales,
  certUmbrales: config.certUmbrales,
  secretosUmbrales: config.secretosUmbrales,
  entraConfigurado: Boolean(config.entra.tenantId && config.entra.clientId && config.entra.clientSecret),
  smb: {
    // La contrasena no sale de aca nunca, ni enmascarada.
    origen: config.smb.servidor ? `\\\\${config.smb.servidor}\\${config.smb.recurso}` : null,
    host: config.smb.ip || config.smb.servidor || null,
    usuario: config.smb.usuario || null,
    configurado: Boolean((config.smb.ip || config.smb.servidor) && config.smb.recurso && config.smb.usuario),
  },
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
