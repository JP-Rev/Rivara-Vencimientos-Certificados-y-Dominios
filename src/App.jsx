import { useCallback, useEffect, useMemo, useState } from 'react'
import * as api from './api.js'
import logo from './assets/logo-rivara.png'
import { Icono } from './iconos.jsx'
import './App.css'

const DIAS = ['DOM', 'LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB']
const MESES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC']

const fechaCorta = (f) =>
  `${DIAS[f.getDay()]} ${String(f.getDate()).padStart(2, '0')} ${MESES[f.getMonth()]}`

// 24 horas explicito: segun el navegador, es-AR puede salir en formato de 12 h
// y "06:37" para las 18:37 es justo la clase de ambiguedad que no sirve cuando
// se mira a que hora se verifico por ultima vez.
const fechaHora = (iso) => (iso
  ? new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' })
  : 'nunca')

// dd/mm/aaaa a partir de 'YYYY-MM-DD'. Sin pasar por Date para que no se corra
// un dia segun el huso del navegador.
const dmy = (fecha) => {
  if (!fecha) return '—'
  const [a, m, d] = fecha.split('-')
  return `${d}/${m}/${a}`
}

// Que chip le toca a cada estado. El bordo es solo para aviso y error
// (sistema de diseno §2), asi que "al dia" va en verde solido y lo demas
// escala de tint a bordo.
const CHIP = {
  ok: 'rv-chip--solido',
  proximo: 'rv-chip--tint',
  critico: 'dm-chip--alerta',
  gracia: 'dm-chip--alerta',
  perdido: 'dm-chip--alerta',
  vencido: 'dm-chip--alerta',
  ilegible: 'dm-chip--alerta',
  desconocido: 'rv-chip--neutro',
}

const ICONO_ESTADO = {
  ok: 'chequeo', proximo: 'reloj', critico: 'alerta',
  gracia: 'alerta', perdido: 'alerta', vencido: 'alerta',
  ilegible: 'alerta', desconocido: 'info',
}

// Donde se renueva un dominio .ar. No es un enlace que cambie seguido, pero
// aparece en la pantalla y en los mails, asi que se escribe una sola vez.
export const TAD = 'https://tramitesadistancia.gob.ar/'

// Los estados que ameritan el cartel rojo arriba de todo.
const PREOCUPA = new Set(['critico', 'gracia', 'perdido', 'vencido', 'ilegible'])

export default function App() {
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState('')
  const [sinSesion, setSinSesion] = useState(false)
  const [trabajando, setTrabajando] = useState('')
  const [mensaje, setMensaje] = useState('')

  const cargar = useCallback(async () => {
    try {
      setDatos(await api.estado())
      setSinSesion(false)
      setError('')
    } catch (e) {
      if (e.status === 401) setSinSesion(true)
      else setError(e.message)
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  const portalUrl = useMemo(() => {
    const puerto = datos?.config?.portalPuerto ?? 1003
    return `${window.location.protocol}//${window.location.hostname}:${puerto}/`
  }, [datos])

  if (sinSesion) return <SinSesion />
  if (error && !datos) return <p className="rv-nota rv-nota--error dm-suelta">{error}</p>
  if (!datos) return <p className="dm-suelta">Cargando…</p>

  const { dominios, certificados = [], secretos = [], config, chequeo, usuario } = datos
  const problemas = [
    ...dominios.filter((d) => PREOCUPA.has(d.severidad)).map((d) => ({ que: d.dominio, plazo: d.plazo })),
    ...certificados.filter((c) => PREOCUPA.has(c.severidad))
      .map((c) => ({ que: `certificado de ${c.etiqueta}`, plazo: c.severidad === 'ilegible' ? 'no se pudo leer' : c.plazo })),
    ...secretos.filter((x) => PREOCUPA.has(x.severidad))
      .map((x) => ({ que: `secreto de ${x.etiqueta}`, plazo: x.plazo })),
  ]
  const chequeoFallando = dominios.filter((d) => d.fallos > 0)

  async function accion(clave, fn, exito) {
    setTrabajando(clave)
    setMensaje('')
    setError('')
    try {
      await fn()
      setMensaje(exito)
      setTimeout(() => setMensaje(''), 6000)
    } catch (e) {
      setError(e.message)
    } finally {
      setTrabajando('')
    }
  }

  return (
    <div className="dm">
      <header className="dm-barra">
        <span className="dm-marca">
          <img src={logo} alt="Rivara" />
          <span className="dm-marca-texto">
            <strong>Vencimientos</strong>
            <small>Dominios .ar, certificados y secretos</small>
          </span>
        </span>

        <div className="dm-barra-acciones">
          <span className="rv-chip rv-chip--neutro rv-num">{fechaCorta(new Date())}</span>
          {usuario.esAdmin && (
            <button
              type="button"
              className="rv-btn rv-btn--secundario"
              disabled={Boolean(trabajando)}
              onClick={() => accion('verificar', async () => {
                const r = await api.verificar()
                setDatos((previo) => ({ ...previo, ...r }))
              }, 'Chequeo hecho: los datos de abajo salen del WHOIS de ahora.')}
            >
              <Icono clave="actualizar" tamano={17} />
              {trabajando === 'verificar' ? 'Consultando…' : 'Verificar ahora'}
            </button>
          )}
          <a className="rv-btn rv-btn--primario" href={portalUrl}>
            <Icono clave="enlace" tamano={16} />Volver al portal
          </a>
        </div>
      </header>

      {error && <p className="rv-nota rv-nota--error" role="alert">{error}</p>}
      {mensaje && <p className="rv-nota rv-nota--ok">{mensaje}</p>}

      {problemas.length > 0 && (
        <div className="dm-alerta">
          <span className="rv-disco rv-disco--sm dm-alerta-disco">
            <Icono clave="alerta" tamano={20} />
          </span>
          <span className="dm-alerta-texto">
            <strong>
              {problemas.length === 1
                ? `${problemas[0].que} necesita atención.`
                : `${problemas.length} vencimientos necesitan atención.`}
            </strong>{' '}
            {problemas.map((p) => `${p.que} ${p.plazo}`).join(' · ')}.
            {' '}La renovación no es automática.
          </span>
          <a className="dm-alerta-link" href={TAD} target="_blank" rel="noopener noreferrer">
            Renovar en TAD →
          </a>
        </div>
      )}

      {!config.mail.configurado && usuario.esAdmin && (
        <p className="rv-nota rv-nota--error">
          <strong>Los avisos por mail están apagados.</strong> Falta configurar SMTP_HOST,
          MAIL_DESDE y MAIL_PARA en el <code>.env</code>. El panel sigue mostrando los
          vencimientos, pero nadie va a recibir el aviso.
        </p>
      )}

      {chequeoFallando.length > 0 && usuario.esAdmin && (
        <p className="rv-nota rv-nota--error">
          <strong>El chequeo está fallando.</strong>{' '}
          {chequeoFallando.map((d) => `${d.dominio} (${d.fallos} intentos)`).join(', ')}.
          {chequeoFallando[0].ultimoError ? ` Último error: ${chequeoFallando[0].ultimoError}.` : ''}
          {' '}Mientras falle, las fechas de abajo pueden estar viejas.
        </p>
      )}

      <section className="rv-hero dm-hero">
        <span className="dm-hero-texto">
          <strong>
            {dominios.length} {dominios.length === 1 ? 'dominio' : 'dominios'}
            {certificados.length > 0 && `, ${certificados.length} certificado${certificados.length === 1 ? '' : 's'}`}
            {secretos.length > 0 && ` y ${secretos.length} secreto${secretos.length === 1 ? '' : 's'}`}
            {' '}bajo control
          </strong>
          <small>
            Las fechas se releen de la fuente en cada chequeo —el WHOIS de NIC y el
            propio archivo .crt—, así que no quedan viejas.
            {secretos.some((x) => x.declarado) && ' La excepción es un secreto de Entra con la fecha declarada: esa hay que mantenerla a mano.'}
          </small>
        </span>
        <span className="dm-hero-cifras">
          <span>
            <strong className="rv-num">{masProximo([...dominios, ...certificados, ...secretos])}</strong>
            <small>Próximo vencimiento</small>
          </span>
          <span>
            <strong className="rv-num">{String(config.hora).padStart(2, '0')}:00</strong>
            <small>Chequeo diario</small>
          </span>
        </span>
      </section>

      <div className="dm-cuerpo">
        <main className="dm-columna">
          <div className="dm-titulo"><h2>Estado de cada dominio</h2></div>
          {dominios.map((d) => (
            <Dominio dominio={d} key={d.dominio} esAdmin={usuario.esAdmin} graciaDias={config.graciaDias} />
          ))}

          {certificados.length > 0 && (
            <>
              <div className="dm-titulo">
                <h2>Certificados digitales</h2>
                <span className="rv-meta">ARCA · SoftCereal</span>
              </div>
              {certificados.map((c) => (
                <Certificado cert={c} key={c.clave} esAdmin={usuario.esAdmin} />
              ))}
            </>
          )}

          {secretos.length > 0 && (
            <>
              <div className="dm-titulo">
                <h2>Secretos de aplicación</h2>
                <span className="rv-meta">Entra ID</span>
              </div>
              {secretos.map((x) => <Secreto secreto={x} key={x.clave} />)}
            </>
          )}
        </main>

        <aside className="dm-riel">
          <PanelMail
            config={config}
            chequeo={chequeo}
            esAdmin={usuario.esAdmin}
            trabajando={trabajando}
            onProbar={() => accion('mail', async () => {
              const r = await api.mailDePrueba()
              return r
            }, 'Mail de prueba enviado. Si no llega, revisá la casilla de spam y el log del servidor SMTP.')}
          />
          <PanelRenovacion />
          {usuario.esAdmin && <PanelTraspaso config={config} />}
          {usuario.esAdmin && <Bitacora />}
        </aside>
      </div>
    </div>
  )
}

// El dato que resume todo en un numero: cuanto falta para el primer
// vencimiento, sea de un dominio o de un certificado. Algo vencido manda sobre
// algo que vence en 200 dias.
function masProximo(items) {
  const conFecha = items.filter((d) => d.dias != null)
  if (!conFecha.length) return '—'
  const dias = Math.min(...conFecha.map((d) => d.dias))
  if (dias < 0) return 'vencido'
  return `${dias} d`
}

function SinSesion() {
  // No se dibuja un login propio: la sesion es la del portal y tener dos
  // formas de autenticar es una de mas que mantener (sistema de diseno §10).
  const portal = `${window.location.protocol}//${window.location.hostname}:1003/`
  return (
    <div className="dm dm-centrado">
      <div className="rv-card dm-sesion">
        <span className="rv-disco"><Icono clave="llave" tamano={24} /></span>
        <h1>Iniciá sesión en el portal</h1>
        <p>
          Esta aplicación usa la misma sesión que el resto de la intranet. Entrá por el
          portal y volvé a abrir Vencimientos.
        </p>
        <a className="rv-btn rv-btn--primario" href={portal}>Ir al portal</a>
      </div>
    </div>
  )
}

// Una fila es un desplegable: cerrada muestra lo unico que se mira todos los
// dias —nombre, fecha y estado— y abierta el resto. Asi los dominios y los
// certificados entran juntos en la primera pantalla, sin scrollear.
function Fila({ severidad, icono, nombre, vence, plazo, etiquetaEstado, aviso, children }) {
  return (
    <details className={`rv-card dm-fila dm-fila--${severidad}`}>
      <summary className="dm-fila-cabecera">
        <span className="rv-disco dm-disco"><Icono clave={icono} tamano={24} /></span>

        <span className="dm-fila-texto">
          <strong className="dm-nombre">{nombre}</strong>
          {vence ? (
            <span className="dm-vence">
              <span className="dm-vence-etiqueta">Vence el</span>
              <span className="dm-vence-fecha rv-num">{dmy(vence)}</span>
              <span className="dm-vence-plazo">{plazo}</span>
            </span>
          ) : (
            <span className="dm-vence dm-vence--sin">
              <span className="dm-vence-fecha">Sin fecha</span>
            </span>
          )}
        </span>

        <span className={`rv-chip ${CHIP[severidad]} dm-estado`}>
          <Icono clave={ICONO_ESTADO[severidad]} tamano={15} />
          {etiquetaEstado}
        </span>

        <span className="dm-panel-flecha" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>

        {/* El aviso de algo vencido queda a la vista aunque la fila este
            cerrada: es justo lo que no se puede pasar por alto. */}
        {aviso && <span className="dm-fila-aviso">{aviso}</span>}
      </summary>

      <div className="dm-fila-detalle">{children}</div>
    </details>
  )
}

function Dominio({ dominio: d, esAdmin, graciaDias }) {
  const aviso = d.severidad === 'gracia'
    ? <>Está <strong>vencido</strong> y sin DNS: la web y el correo que dependan de él no funcionan. Se libera el {dmy(d.finGracia)}.</>
    : d.severidad === 'perdido'
      ? <>Pasó el período de gracia: NIC pudo haberlo liberado y cualquiera puede registrarlo.</>
      : null

  return (
    <Fila
      severidad={d.severidad}
      icono="globo"
      nombre={d.dominio}
      vence={d.vence}
      plazo={d.plazo}
      etiquetaEstado={d.etiqueta}
      aviso={aviso}
    >
      <dl className="dm-datos">
        <div>
          <dt>Se puede renovar desde</dt>
          <dd className="rv-num">{dmy(d.abreRenovacion)}</dd>
        </div>
        <div>
          <dt>Último día para no perderlo</dt>
          <dd className="rv-num">{dmy(d.finGracia)}</dd>
        </div>
        <div>
          <dt>Verificado</dt>
          <dd>{fechaHora(d.verificadoEn)}</dd>
        </div>
        <div>
          <dt>Servidores DNS</dt>
          <dd>{d.nameservers.length ? d.nameservers.join(' · ') : '—'}</dd>
        </div>
        {esAdmin && d.registrante && (
          <div>
            <dt>Titular (CUIT)</dt>
            <dd className="rv-num">{d.registrante}</dd>
          </div>
        )}
      </dl>

      {d.severidad === 'gracia' && (
        <p className="rv-nota rv-nota--error dm-nota-fila">
          Se libera el {dmy(d.finGracia)}, {graciaDias} días después del vencimiento,
          y a partir de ahí cualquiera puede registrarlo.
        </p>
      )}
      {!d.vence && esAdmin && d.whoisCrudo && (
        <details className="dm-crudo">
          <summary>Ver la respuesta del WHOIS</summary>
          <p className="rv-meta">
            No se encontró el campo de vencimiento. Puede que NIC haya cambiado el
            nombre del campo: con esta respuesta se ajusta el parser.
          </p>
          <pre>{d.whoisCrudo}</pre>
        </details>
      )}
    </Fila>
  )
}

// Un secreto de Entra es el unico vencimiento que la herramienta no verifica:
// la fecha se declara en el .env. La fila lo dice en vez de disimularlo, porque
// un dato declarado no vale lo mismo que uno leido de su fuente.
function Secreto({ secreto: x }) {
  const aviso = x.severidad === 'vencido'
    ? <>Entra ya no emite token con este secreto: la integración <strong>está cortada</strong>.</>
    : x.sinVerificar
      ? <>Todavía no se pudo leer de Entra, así que esta fecha no está verificada.</>
      : x.fallos > 0
        ? <>La última consulta a Entra falló. La fecha es la de la última lectura buena.</>
        : null

  return (
    <Fila
      severidad={x.severidad}
      icono="llave"
      nombre={x.etiqueta}
      vence={x.vence}
      plazo={x.plazo}
      etiquetaEstado={x.etiquetaEstado}
      aviso={aviso}
    >
      {x.declarado && (
        <p className="rv-nota rv-nota--info dm-nota-fila">
          <strong>Fecha declarada, no verificada.</strong> Sale de la variable{' '}
          <code>SECRETOS</code> del <code>.env</code>, no de Entra. Al rotar el secreto hay
          que actualizarla a mano, o esta fecha va a mentir. Poniendo ahí el{' '}
          <code>appId</code> en vez de la fecha, se lee de Entra y deja de envejecer.
        </p>
      )}
      <dl className="dm-datos">
        {!x.declarado && (
          <div>
            <dt>Leído de Entra</dt>
            <dd>{x.verificado ? fechaHora(x.verificadoEn) : 'todavía no'}</dd>
          </div>
        )}
        {x.fallos > 0 && x.ultimoError && (
          <div className="dm-datos-ancho">
            <dt>Último error</dt>
            <dd>{x.ultimoError}</dd>
          </div>
        )}
        {x.nombreEntra && (
          <div>
            <dt>Registración</dt>
            <dd>{x.nombreEntra}</dd>
          </div>
        )}
        <div className="dm-datos-ancho">
          <dt>Dónde se renueva</dt>
          <dd>Entra ID → Registros de aplicaciones → Certificados y secretos</dd>
        </div>
      </dl>
    </Fila>
  )
}

// Los paneles del riel son de consulta, no de lectura diaria: cerrados por
// defecto para que la portada muestre los dominios y nada mas. El resumen del
// encabezado deja ver lo esencial sin abrir nada.
function Panel({ icono, titulo, resumen, abierto = false, children }) {
  return (
    <details className="rv-card dm-panel" open={abierto}>
      <summary className="dm-panel-cabecera">
        <span className="rv-eyebrow"><Icono clave={icono} tamano={16} /> {titulo}</span>
        {resumen && <span className="dm-panel-resumen">{resumen}</span>}
        <span className="dm-panel-flecha" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </summary>
      <div className="dm-panel-cuerpo">{children}</div>
    </details>
  )
}

function Certificado({ cert: c, esAdmin }) {
  const aviso = c.severidad === 'vencido'
    ? <>ARCA ya no lo acepta: la facturación y las liquidaciones que lo usen <strong>están cortadas</strong>.</>
    : c.severidad === 'ilegible'
      ? <>No se pudo leer el archivo. Mientras tanto, nadie va a avisar si vence.</>
      : null

  return (
    <Fila
      severidad={c.severidad}
      icono="llave"
      nombre={c.etiqueta}
      vence={c.vence}
      plazo={c.plazo}
      etiquetaEstado={c.etiquetaEstado}
      aviso={aviso}
    >
      <dl className="dm-datos">
        <div>
          <dt>Emitido el</dt>
          <dd className="rv-num">{dmy(c.desde)}</dd>
        </div>
        <div>
          <dt>Verificado</dt>
          <dd>{fechaHora(c.verificadoEn)}</dd>
        </div>
        {esAdmin && (
          <div className="dm-datos-ancho">
            <dt>Archivo</dt>
            <dd className="dm-ruta">{c.ruta}</dd>
          </div>
        )}
        {esAdmin && c.sujeto && (
          <div className="dm-datos-ancho">
            <dt>Titular del certificado</dt>
            <dd>{c.sujeto}</dd>
          </div>
        )}
      </dl>

      {c.severidad === 'vencido' && (
        <p className="rv-nota rv-nota--error dm-nota-fila">
          Un certificado no tiene período de gracia: hay que generar uno nuevo en ARCA
          y reemplazar el archivo en la carpeta del servidor.
        </p>
      )}
      {c.severidad === 'ilegible' && esAdmin && c.ultimoError && (
        <p className="rv-nota rv-nota--error dm-nota-fila">{c.ultimoError}</p>
      )}
    </Fila>
  )
}

function PanelMail({ config, chequeo, esAdmin, trabajando, onProbar }) {
  return (
    <Panel
      icono="sobre"
      titulo="Avisos por mail"
      resumen={config.mail.configurado ? 'Activos' : 'Sin configurar'}
    >
      {!config.mail.configurado && (
        <p className="dm-panel-texto">Sin configurar: no se envía ningún aviso.</p>
      )}

      {esAdmin && (
        <dl className="dm-datos dm-datos--apiladas">
          <div>
            <dt>Avisa a</dt>
            <dd>{config.mail.para.length ? config.mail.para.join(', ') : '—'}</dd>
          </div>
          <div>
            <dt>Desde</dt>
            <dd>{config.mail.desde ?? '—'}</dd>
          </div>
          <div>
            <dt>Servidor</dt>
            <dd>{config.mail.host ? `${config.mail.host}:${config.mail.puerto} (${config.mail.seguridad})` : '—'}</dd>
          </div>
          <div>
            <dt>Días de aviso</dt>
            <dd className="rv-num">{config.umbrales.join(' · ')} — y todos los días si vence</dd>
          </div>
          <div>
            <dt>Último chequeo</dt>
            <dd>{fechaHora(chequeo.ultimo)}</dd>
          </div>
          <div>
            <dt>Servidor WHOIS</dt>
            <dd>{chequeo.whois}</dd>
          </div>
        </dl>
      )}

      {esAdmin && config.mail.configurado && (
        <button
          type="button"
          className="rv-btn rv-btn--secundario"
          disabled={Boolean(trabajando)}
          onClick={onProbar}
        >
          {trabajando === 'mail' ? 'Enviando…' : 'Enviar mail de prueba'}
        </button>
      )}
    </Panel>
  )
}

function PanelRenovacion() {
  return (
    <Panel icono="documento" titulo="Cómo se renueva" resumen="En TAD">
      <ol className="dm-pasos">
        <li>
          Entrar a <strong>TAD</strong> con CUIT y Clave Fiscal.
        </li>
        <li>Buscar el trámite de renovación de dominios de NIC Argentina.</li>
        <li>Pagar el trámite y esperar la acreditación (puede tardar hasta 1 hora).</li>
        <li>Volver acá y usar <strong>Verificar ahora</strong> para confirmar la fecha nueva.</li>
      </ol>
      <a
        className="rv-btn rv-btn--secundario"
        href={TAD}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Icono clave="enlace" tamano={16} />Abrir Trámites a Distancia
      </a>
      <p className="rv-meta">
        La ventana va desde 30 días antes del vencimiento hasta 45 días después. Vencido,
        el dominio queda sin DNS hasta que se acredite el pago.
      </p>
    </Panel>
  )
}

// Solo administradores: es la instruccion para que los avisos no queden
// apuntando a alguien que ya no esta en la empresa.
function PanelTraspaso({ config }) {
  return (
    <Panel
      icono="personas"
      titulo="Traspaso de alertas"
      resumen={config.mail.para[0] ?? 'sin destinatario'}
    >
      <p className="dm-panel-texto">
        Hoy los avisos van a <strong>{config.mail.para.join(', ') || 'nadie'}</strong>.
        Si esa persona deja la empresa, hay que cambiar el destinatario o los
        vencimientos van a avisar a una casilla que nadie lee.
      </p>
      <ol className="dm-pasos">
        <li>En el servidor: <code>cd /srv/vencimientos</code></li>
        <li>Editar el <code>.env</code> y cambiar <code>MAIL_PARA</code>.</li>
        <li><code>docker compose up -d</code> para que tome el valor nuevo.</li>
        <li>Volver acá y usar <strong>Enviar mail de prueba</strong> para confirmar.</li>
      </ol>
      <p className="rv-meta">
        La misma dirección aparece en el <code>.env</code> de otras apps. Para encontrarlas
        todas: <code>grep -rl "jreale@rivara.com.ar" /srv/*/.env</code>. El procedimiento
        completo está en <code>docs/TRASPASO.md</code> del repositorio.
      </p>
    </Panel>
  )
}

function Bitacora() {
  const [avisos, setAvisos] = useState(null)

  useEffect(() => {
    api.avisos().then((r) => setAvisos(r.avisos)).catch(() => setAvisos([]))
  }, [])

  if (!avisos) return null

  return (
    <Panel
      icono="reloj"
      titulo="Últimos avisos"
      resumen={avisos.length ? `${avisos.length}` : 'ninguno'}
    >
      {avisos.length === 0 ? (
        <p className="dm-panel-texto">
          Todavía no se envió ningún aviso. Mientras todo esté al día, eso es lo esperado.
        </p>
      ) : (
        <ul className="dm-bitacora">
          {avisos.map((a, i) => (
            <li key={`${a.creado_en}-${i}`}>
              <span className={a.enviado ? 'dm-punto dm-punto--ok' : 'dm-punto dm-punto--mal'} />
              <span>
                <strong>{a.asunto}</strong>
                <small className="rv-meta">
                  {fechaHora(a.creado_en)}
                  {a.enviado ? '' : ` · NO SE ENVIÓ${a.detalle ? `: ${a.detalle}` : ''}`}
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
