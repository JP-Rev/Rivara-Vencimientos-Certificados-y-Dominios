import express from 'express'
import { config, configPublica } from './config.js'
import { requireAuth, requireAdmin } from './auth.js'
import { estado, ultimosAvisos } from './dominios.js'
import { estadoCertificados } from './certificados.js'
import { estadoSecretos } from './secretos.js'
import { verificarTodo } from './programador.js'
import { mailDePrueba } from './mailer.js'

export const api = express.Router()

api.use(requireAuth)

// El panel entero necesita una sola llamada. Lo que es informacion de
// infraestructura —destinatarios de los avisos, respuesta cruda del WHOIS,
// datos del titular— sale solo para administradores.
api.get('/estado', (req, res) => {
  const admin = req.usuario.rol === 'ADMIN'
  const datos = estado()
  const publica = configPublica()
  const certificados = estadoCertificados()
  const secretos = estadoSecretos()

  res.json({
    usuario: { nombre: req.usuario.nombre, email: req.usuario.email, esAdmin: admin },
    config: admin
      ? publica
      : { ...publica, mail: { configurado: publica.mail.configurado } },
    hoy: datos.hoy,
    chequeo: datos.chequeo,
    dominios: datos.dominios.map((d) => (admin ? d : {
      ...d, registrante: null, whoisCrudo: null, ultimoError: d.ultimoError ? 'sin detalle' : null,
    })),
    // La ruta de red y el error exacto son datos de infraestructura: al resto
    // le alcanza con saber que vence y cuando.
    certificados: certificados.map((c) => (admin ? c : {
      ...c, ruta: null, sujeto: null, emisor: null,
      ultimoError: c.ultimoError ? 'sin detalle' : null,
    })),
    secretos,
  })
})

api.use(requireAdmin)

// Forzar un chequeo. Util despues de renovar: en vez de esperar al dia
// siguiente se confirma en el momento que NIC ya tiene la fecha nueva.
api.post('/verificar', async (_req, res) => {
  try {
    const r = await verificarTodo({ motivo: 'manual' })
    if (r.dominios?.yaCorriendo) return res.status(409).json({ error: 'Ya hay un chequeo en curso.' })
    res.json({ ok: true, ...estado(), certificados: estadoCertificados(), secretos: estadoSecretos() })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Chequeo en seco: dice que mails saldrian, sin enviarlos ni tocar el estado.
api.post('/simular', async (_req, res) => {
  try {
    const r = await verificarTodo({ enviar: false, motivo: 'manual' })
    if (r.dominios?.yaCorriendo) return res.status(409).json({ error: 'Ya hay un chequeo en curso.' })
    res.json(r)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

api.post('/mail-de-prueba', async (_req, res) => {
  try {
    await mailDePrueba()
    res.json({ ok: true, para: config.mailPara })
  } catch (e) {
    res.status(502).json({ error: e.message })
  }
})

api.get('/avisos', (_req, res) => {
  res.json({ avisos: ultimosAvisos(30) })
})
