import { config } from './config.js'

// Maqueta HTML de los mails, con la identidad del portal.
//
// Un mail no es una pagina web: muchos clientes (Outlook sobre todo) no
// entienden flexbox, grid ni hojas de estilo externas, y recortan lo que no
// pueden interpretar. Por eso esto es tabla sobre tabla y estilos en linea,
// que es feo de escribir pero es lo unico que se ve igual en todos lados.
//
// Tampoco se cargan tipografias remotas: Archivo no esta instalada en la
// maquina de quien lee, y la mayoria de los clientes bloquea @font-face. Se
// usa la pila del sistema, que es lo mas parecido.
const FUENTE = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"

// Los mismos colores de rivara-ui.css, escritos a mano porque en un mail no
// hay variables CSS.
const C = {
  papel: '#F4F3EC',
  blanco: '#FFFFFF',
  tinte: '#EDF1E5',
  borde: '#D3DCC6',
  verde: '#3c5a32',
  verdeOsc: '#2b4324',
  bordo: '#7f2a24',
  texto: '#23301F',
  texto2: '#4A5540',
  texto4: '#7A6F55',
}

const escapar = (texto) => String(texto ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

/**
 * @param tono    'alerta' (bordo) u 'ok' (verde). Pinta la barra y el dato grande.
 * @param titulo  Una linea: de que se trata.
 * @param intro   Parrafo de contexto.
 * @param dato    { etiqueta, valor, pie } — el numero grande, opcional.
 * @param datos   [{ etiqueta, valor }] — la tabla de detalle.
 * @param nota    Parrafo destacado, opcional.
 * @param accion  { texto, url } — el boton, opcional.
 */
export function maqueta({ tono = 'ok', titulo, intro, dato, datos = [], nota, accion }) {
  const acento = tono === 'alerta' ? C.bordo : C.verde

  const filas = datos.map(({ etiqueta, valor }) => `
          <tr>
            <td style="padding:7px 0;font:400 13px ${FUENTE};color:${C.texto4};white-space:nowrap;">${escapar(etiqueta)}</td>
            <td style="padding:7px 0 7px 18px;font:600 14px ${FUENTE};color:${C.texto};text-align:right;">${escapar(valor)}</td>
          </tr>`).join('')

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapar(titulo)}</title>
</head>
<body style="margin:0;padding:0;background:${C.papel};">
<!-- El texto de preencabezado es lo que el cliente muestra en la lista junto
     al asunto. Si no se pone, muestra el principio del HTML, que suele ser
     basura. Va oculto. -->
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapar(intro)}</div>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.papel};padding:24px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:${C.blanco};border-radius:16px;overflow:hidden;">

      <!-- Cabecera -->
      <tr><td style="background:${acento};padding:18px 24px;">
        <div style="font:800 19px ${FUENTE};color:#ffffff;letter-spacing:-0.01em;">Vencimientos</div>
        <div style="font:400 13px ${FUENTE};color:rgba(255,255,255,0.82);padding-top:2px;">Portal de intranet · Compañía Agrícola Rivara</div>
      </td></tr>

      <tr><td style="padding:24px;">
        <div style="font:800 18px ${FUENTE};color:${C.texto};letter-spacing:-0.01em;">${escapar(titulo)}</div>
        <div style="font:400 14px ${FUENTE};color:${C.texto2};line-height:1.55;padding-top:8px;">${escapar(intro)}</div>

        ${dato ? `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;background:${C.tinte};border-radius:12px;">
          <tr><td style="padding:16px 18px;">
            <div style="font:700 11px ${FUENTE};color:${C.texto4};letter-spacing:0.08em;text-transform:uppercase;">${escapar(dato.etiqueta)}</div>
            <div style="font:800 30px ${FUENTE};color:${acento};letter-spacing:-0.02em;padding-top:4px;">${escapar(dato.valor)}</div>
            ${dato.pie ? `<div style="font:700 14px ${FUENTE};color:${acento};padding-top:2px;">${escapar(dato.pie)}</div>` : ''}
          </td></tr>
        </table>` : ''}

        ${filas ? `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;border-top:1px solid ${C.borde};">
          ${filas}
        </table>` : ''}

        ${nota ? `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;">
          <tr><td style="padding:12px 14px;background:${tono === 'alerta' ? '#FBEDED' : C.tinte};border-radius:10px;font:600 13px ${FUENTE};color:${tono === 'alerta' ? C.bordo : C.verdeOsc};line-height:1.5;">${nota}</td></tr>
        </table>` : ''}

        ${accion ? `
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:20px;">
          <tr><td style="background:${C.verde};border-radius:999px;">
            <a href="${escapar(accion.url)}" style="display:inline-block;padding:12px 22px;font:700 14px ${FUENTE};color:#ffffff;text-decoration:none;">${escapar(accion.texto)}</a>
          </td></tr>
        </table>` : ''}
      </td></tr>

      <!-- Pie: de donde sale este mail. Sin esto, un aviso automatico que
           llega solo parece spam o una broma. -->
      <tr><td style="padding:16px 24px 22px;border-top:1px solid ${C.borde};">
        <div style="font:400 12px ${FUENTE};color:${C.texto4};line-height:1.55;">
          Este aviso lo envía automáticamente <strong style="color:${C.texto2};">Vencimientos</strong>,
          una aplicación del <strong style="color:${C.texto2};">portal de intranet de Rivara</strong>.
          Nadie lo escribió a mano.
          ${config.appUrl ? `<br><a href="${escapar(config.appUrl)}" style="color:${C.verdeOsc};">Ver el estado de todos los vencimientos</a>` : ''}
          <br>Para dejar de recibirlo o cambiar el destinatario hay que editar la
          configuración de la aplicación en el servidor.
        </div>
      </td></tr>

    </table>
  </td></tr>
</table>
</body>
</html>`
}
