import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { config } from './config.js'

// Igual que en el portal: se monta el DIRECTORIO de datos, nunca el archivo
// .db suelto, porque SQLite necesita crear los hermanos -wal y -shm al lado.
const DB_FILE = path.join(config.dataDir, 'dominios.db')

fs.mkdirSync(config.dataDir, { recursive: true })

// El error crudo de better-sqlite3 cuando no puede abrir el archivo es
// "unable to open database file", que no dice nada del motivo real. En la
// practica siempre es el mismo: el contenedor corre como usuario no-root y el
// directorio del bind mount quedo a nombre de root (el chown del Dockerfile no
// alcanza, porque el montaje lo pisa).
function abrir() {
  try {
    return new Database(DB_FILE)
  } catch (e) {
    if (e.code === 'SQLITE_CANTOPEN') {
      throw new Error(
        `No se pudo abrir ${DB_FILE}. Casi siempre es que el directorio de datos ` +
        'pertenece a root y el contenedor corre como usuario node (uid 1000). ' +
        'En el host: sudo chown -R 1000:1000 <directorio montado en /data>'
      )
    }
    throw e
  }
}

export const db = abrir()

db.pragma('journal_mode = WAL')
db.pragma('busy_timeout = 5000')

export function migrate() {
  db.exec(`
    -- Una fila por dominio. La fecha de vencimiento NO es un dato de
    -- configuracion: se relee del WHOIS en cada chequeo, porque no esta
    -- confirmado si al renovar se conserva el aniversario o se cuenta desde
    -- el pago. Lo que se guarda es para comparar con la lectura anterior.
    CREATE TABLE IF NOT EXISTS dominios (
      dominio          TEXT PRIMARY KEY,
      registrado       INTEGER NOT NULL DEFAULT 1,
      vence            TEXT,
      registrado_en    TEXT,
      cambiado_en      TEXT,
      registrante      TEXT,
      registrador      TEXT,
      nameservers      TEXT NOT NULL DEFAULT '',

      -- Estado de los avisos ya enviados. Es lo que evita que el mismo mail
      -- salga todos los dias y lo que sobrevive a un reinicio del contenedor.
      vence_avisado    TEXT,
      umbral_avisado   INTEGER,
      ultimo_aviso_en  TEXT,
      aviso_liberado   INTEGER NOT NULL DEFAULT 0,

      -- Salud del chequeo.
      fallos           INTEGER NOT NULL DEFAULT 0,
      fallo_avisado    INTEGER NOT NULL DEFAULT 0,
      ultimo_error     TEXT,
      verificado_en    TEXT,
      revisado_en      TEXT,

      -- Solo se guarda la respuesta cruda cuando NO se pudo leer la fecha de
      -- vencimiento: es el unico caso en que hay algo que diagnosticar, y asi
      -- no queda el CUIT del titular en la base sin necesidad.
      whois_crudo      TEXT
    );

    -- Certificados digitales de ARCA. A diferencia de un dominio no tienen
    -- periodo de gracia: el dia que vencen, ARCA deja de aceptarlos.
    CREATE TABLE IF NOT EXISTS certificados (
      clave           TEXT PRIMARY KEY,
      etiqueta        TEXT NOT NULL DEFAULT '',
      ruta            TEXT NOT NULL DEFAULT '',
      vence           TEXT,
      desde           TEXT,
      sujeto          TEXT,
      emisor          TEXT,
      -- Huella del archivo leido: si cambia, el certificado fue reemplazado.
      huella          TEXT,

      vence_avisado   TEXT,
      umbral_avisado  INTEGER,
      ultimo_aviso_en TEXT,

      fallos          INTEGER NOT NULL DEFAULT 0,
      fallo_avisado   INTEGER NOT NULL DEFAULT 0,
      ultimo_error    TEXT,
      verificado_en   TEXT,
      revisado_en     TEXT
    );

    -- Secretos de aplicacion de Entra. Solo estado de avisos: la fecha vive en
    -- el .env, no aca, porque es declarada y puede corregirse a mano.
    CREATE TABLE IF NOT EXISTS secretos (
      clave           TEXT PRIMARY KEY,
      etiqueta        TEXT NOT NULL DEFAULT '',
      vence           TEXT,
      vence_avisado   TEXT,
      umbral_avisado  INTEGER,
      ultimo_aviso_en TEXT,
      revisado_en     TEXT,
      -- Solo para los que se leen de Entra.
      app_id          TEXT,
      nombre_entra    TEXT,
      fallos          INTEGER NOT NULL DEFAULT 0,
      fallo_avisado   INTEGER NOT NULL DEFAULT 0,
      ultimo_error    TEXT,
      verificado_en   TEXT
    );

    -- Bitacora corta de lo que se mando, para poder responder "¿avisó?" sin
    -- entrar al servidor de mail.
    CREATE TABLE IF NOT EXISTS avisos (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      dominio   TEXT NOT NULL,
      tipo      TEXT NOT NULL,
      asunto    TEXT NOT NULL,
      enviado   INTEGER NOT NULL DEFAULT 0,
      detalle   TEXT,
      -- ISO con la Z de UTC y no datetime('now'), que devuelve la hora UTC
      -- sin marca de zona: el navegador la toma como hora local y la muestra
      -- corrida tres horas.
      creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );

    CREATE TABLE IF NOT EXISTS ajustes (
      clave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );
  `)

  // Aditiva: las bases creadas antes de que los secretos se leyeran de Entra
  // no tienen estas columnas, y ALTER TABLE no admite IF NOT EXISTS.
  const columnas = db.prepare('PRAGMA table_info(secretos)').all().map((c) => c.name)
  for (const [nombre, tipo] of [
    ['app_id', 'TEXT'], ['nombre_entra', 'TEXT'],
    ['fallos', 'INTEGER NOT NULL DEFAULT 0'], ['fallo_avisado', 'INTEGER NOT NULL DEFAULT 0'],
    ['ultimo_error', 'TEXT'], ['verificado_en', 'TEXT'],
  ]) {
    if (!columnas.includes(nombre)) db.exec(`ALTER TABLE secretos ADD COLUMN ${nombre} ${tipo}`)
  }

  // Las filas nacen solas: la lista de dominios vive en el entorno, no en la
  // base, asi que agregar uno al .env alcanza.
  const alta = db.prepare('INSERT OR IGNORE INTO dominios (dominio) VALUES (?)')
  for (const dominio of config.dominios) alta.run(dominio)
}

export const leerAjuste = (clave) =>
  db.prepare('SELECT valor FROM ajustes WHERE clave = ?').get(clave)?.valor ?? null

export const guardarAjuste = (clave, valor) =>
  db.prepare(
    `INSERT INTO ajustes (clave, valor) VALUES (?, ?)
     ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`
  ).run(clave, String(valor))
