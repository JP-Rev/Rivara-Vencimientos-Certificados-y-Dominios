import jwt from 'jsonwebtoken'
import { config } from './config.js'

// Esta app NO tiene usuarios propios: usa la sesion del portal. Es la misma
// cookie rivara_he firmada con el mismo JWT_SECRET (sistema de diseno §10).
// Por RFC 6265 las cookies no estan aisladas por puerto, asi que la que el
// portal setea en :1003 llega igual a :1007.
export const AUTH_COOKIE = 'rivara_he'

if (!config.jwtSecret) {
  console.warn(
    'ATENCION: falta JWT_SECRET. Sin el no se puede validar la sesion del portal ' +
    'y la app va a responder 401 a todo. Tiene que ser el MISMO valor que en el .env del portal.'
  )
}

function usuarioDe(req) {
  const token = req.cookies?.[AUTH_COOKIE]
  if (!token || !config.jwtSecret) return null
  try {
    const p = jwt.verify(token, config.jwtSecret)
    return { id: p.sub, email: p.email ?? '', nombre: p.name ?? '', rol: p.role ?? 'OPERADOR' }
  } catch {
    return null
  }
}

export function requireAuth(req, res, next) {
  const usuario = usuarioDe(req)
  // 401 con un motivo legible: el front lo usa para mostrar "inicia sesion en
  // el portal" en vez de dibujar un login propio, que seria una segunda forma
  // de autenticar y una segunda cosa que mantener.
  if (!usuario) return res.status(401).json({ error: 'Iniciá sesión en el portal de la intranet.' })
  req.usuario = usuario
  next()
}

// Lo de infraestructura y el traspaso de alertas es solo para administradores:
// el resto no tiene nada que operar ahi y son datos de configuracion interna.
export function requireAdmin(req, res, next) {
  if (req.usuario?.rol !== 'ADMIN') {
    return res.status(403).json({ error: 'Requiere permisos de administrador.' })
  }
  next()
}

export const esAdmin = (req) => usuarioDe(req)?.rol === 'ADMIN'
