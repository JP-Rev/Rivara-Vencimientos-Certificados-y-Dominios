import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import express from 'express'
import cookieParser from 'cookie-parser'
import { config } from './config.js'
import { migrate } from './db.js'
import { api } from './routes.js'
import { programar } from './programador.js'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = process.env.PUBLIC_DIR || path.resolve(aqui, '../public')

migrate()

const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '32kb' }))
app.use(cookieParser())

app.get('/healthz', (_req, res) => res.json({ ok: true }))
app.use('/api', api)
app.use('/api', (_req, res) => res.status(404).json({ error: 'No encontrado' }))

app.use('/assets', express.static(path.join(PUBLIC_DIR, 'assets'), { immutable: true, maxAge: '1y' }))
app.use(express.static(PUBLIC_DIR, { index: false, maxAge: '1h' }))

// Equivalente al try_files: recargar cualquier ruta devuelve el index y la
// app resuelve del lado del navegador.
const indexHtml = path.join(PUBLIC_DIR, 'index.html')
app.get('*', (_req, res) => {
  if (!fs.existsSync(indexHtml)) return res.status(500).send('Falta el build del front.')
  res.set('Cache-Control', 'no-cache').sendFile(indexHtml)
})

app.listen(config.puerto, '0.0.0.0', () => {
  console.log(`Vencimientos NIC.ar escuchando en el puerto ${config.puerto}`)
  programar()
})
