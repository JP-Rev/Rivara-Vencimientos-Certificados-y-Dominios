import nodemailer from 'nodemailer'
import { config } from './config.js'
import { maqueta } from './maqueta.js'

// Un solo transporte reutilizado. Se crea en la primera necesidad y no al
// arrancar: sin SMTP configurado la app tiene que levantar igual y mostrar el
// panel, solo que sin poder avisar.
let transporte = null

export const mailConfigurado = () =>
  Boolean(config.smtp.host && config.mailDesde && config.mailPara.length)

function obtenerTransporte() {
  if (transporte) return transporte

  const { host, puerto, seguridad, usuario, password, verificarCertificado } = config.smtp

  transporte = nodemailer.createTransport({
    host,
    port: puerto,
    // 'ssl' es SMTPS (puerto 465, TLS desde el principio). 'starttls' negocia
    // el TLS sobre la conexion en claro (587). 'none' es sin cifrado: solo
    // tiene sentido contra un relay interno de la propia LAN.
    secure: seguridad === 'ssl',
    requireTLS: seguridad === 'starttls',
    ...(usuario ? { auth: { user: usuario, pass: password } } : {}),
    tls: { rejectUnauthorized: verificarCertificado },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  })

  return transporte
}

export async function enviarMail({ asunto, texto, html }) {
  if (!mailConfigurado()) {
    throw new Error('El envío de mails no está configurado (faltan SMTP_HOST, MAIL_DESDE o MAIL_PARA).')
  }

  await obtenerTransporte().sendMail({
    from: config.mailDesde,
    to: config.mailPara.join(', '),
    subject: asunto,
    // Las dos versiones: el HTML con la identidad del portal y el texto plano
    // como alternativa. Los clientes eligen; el que bloquea HTML, el que lee
    // por voz y el que busca por texto se quedan con el plano, asi que no es
    // un repuesto muerto.
    text: texto,
    ...(html ? { html } : {}),
  })
}

export async function mailDePrueba() {
  const { host, puerto, seguridad } = config.smtp
  await enviarMail({
    asunto: '[Vencimientos Rivara] Mail de prueba',
    html: maqueta({
      tono: 'ok',
      titulo: 'El envío de mails funciona',
      intro: 'Si estás leyendo esto, el control de vencimientos puede avisar por mail. Lo disparó alguien a mano desde el panel: no indica ningún problema.',
      datos: [
        { etiqueta: 'Servidor', valor: `${host}:${puerto} (${seguridad})` },
        { etiqueta: 'Remitente', valor: config.mailDesde },
        { etiqueta: 'Destinatarios', valor: config.mailPara.join(', ') },
      ],
    }),
    texto: [
      'Si estás leyendo esto, el control de vencimiento de dominios puede avisar por mail.',
      '',
      `Servidor:      ${host}:${puerto} (${seguridad})`,
      `Remitente:     ${config.mailDesde}`,
      `Destinatarios: ${config.mailPara.join(', ')}`,
      '',
      'Este mail lo disparó alguien a mano desde el panel; no indica ningún problema.',
    ].join('\n'),
  })
}
