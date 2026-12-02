import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parsearCertificado } from '../src/certificados.js'
import {
  armarMailCert, decidirAvisoCert, severidadCert,
} from '../src/avisosCertificados.js'
import { sumarDias } from '../src/fechas.js'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const fixture = (nombre) => fs.readFileSync(path.join(aqui, 'fixtures', nombre))

// Los .crt de prueba se generan con openssl y no son de nadie: no hay ninguna
// clave privada ni certificado real en el repositorio.

test('lee el vencimiento de un .crt en PEM', () => {
  const c = parsearCertificado(fixture('vigente.crt'))
  assert.match(c.vence, /^\d{4}-\d{2}-\d{2}$/)
  assert.match(c.sujeto, /RIVARA S A/)
  assert.match(c.huella, /^[0-9A-F:]+$/)
  assert.ok(c.desde < c.vence)
})

test('tambien lee un .crt exportado en DER', () => {
  // Un .crt puede venir en cualquiera de los dos formatos segun con que lo
  // hayan exportado, y desde afuera no se distinguen por la extension.
  const c = parsearCertificado(fixture('vigente.der'))
  assert.match(c.vence, /^\d{4}-\d{2}-\d{2}$/)
  assert.match(c.sujeto, /softcereal-der/)
})

test('un archivo que no es un certificado falla con un error, no con una fecha inventada', () => {
  assert.throws(() => parsearCertificado(Buffer.from('esto no es un certificado')))
})

// ---- Avisos ---------------------------------------------------------------

const HOY = '2026-10-27'
const enDias = (n) => sumarDias(HOY, n)
const UMBRALES = [60, 30, 15, 7, 3, 1, 0]
const base = { umbrales: UMBRALES }

test('no avisa cuando falta mucho', () => {
  assert.equal(decidirAvisoCert({ ...base, hoy: HOY, vence: enDias(90), estado: {} }), null)
})

test('avisa 60 dias antes, que es el primer umbral', () => {
  const a = decidirAvisoCert({ ...base, hoy: HOY, vence: enDias(60), estado: {} })
  assert.equal(a.tipo, 'umbral')
  assert.equal(a.umbral, 60)
})

test('no repite el mismo umbral y si avisa en el siguiente', () => {
  const estado = { umbralAvisado: 30, venceAvisado: enDias(20) }
  assert.equal(decidirAvisoCert({ ...base, hoy: HOY, vence: enDias(20), estado }), null)
  assert.equal(decidirAvisoCert({ ...base, hoy: HOY, vence: enDias(15), estado }).umbral, 15)
})

test('vencido avisa todos los dias: no hay periodo de gracia', () => {
  const estado = { umbralAvisado: 0, venceAvisado: enDias(-3) }
  const a = decidirAvisoCert({ ...base, hoy: HOY, vence: enDias(-3), estado })
  assert.equal(a.tipo, 'vencido')

  // Y una sola vez por dia.
  assert.equal(
    decidirAvisoCert({ ...base, hoy: HOY, vence: enDias(-3), estado: { ...estado, ultimoAvisoEn: HOY } }),
    null
  )

  // A diferencia de un dominio, pasados 45 dias sigue avisando: el certificado
  // no se "libera", simplemente la facturacion sigue cortada.
  const viejo = { umbralAvisado: 0, venceAvisado: enDias(-60) }
  assert.equal(decidirAvisoCert({ ...base, hoy: HOY, vence: enDias(-60), estado: viejo }).tipo, 'vencido')
})

test('detecta que el .crt fue reemplazado por uno nuevo', () => {
  const estado = { umbralAvisado: 0, venceAvisado: '2026-11-01' }
  const a = decidirAvisoCert({ ...base, hoy: HOY, vence: '2028-11-01', estado })
  assert.equal(a.tipo, 'renovado')
  assert.equal(a.venceAnterior, '2026-11-01')
})

test('la severidad usa umbrales mas anchos que la de un dominio', () => {
  assert.equal(severidadCert({ dias: 90 }), 'ok')
  assert.equal(severidadCert({ dias: 45 }), 'proximo')
  assert.equal(severidadCert({ dias: 15 }), 'critico')
  assert.equal(severidadCert({ dias: -1 }), 'vencido')
  assert.equal(severidadCert({ dias: null, legible: false }), 'ilegible')
})

test('el mail de vencido dice que la facturacion esta cortada', () => {
  const { asunto, texto } = armarMailCert(
    { tipo: 'vencido', vence: '2026-10-20', dias: -7 },
    { etiqueta: 'Factura Electrónica', ruta: 'Algoritmo/Factura Electronica/certificado.crt' }
  )
  assert.match(asunto, /VENCIDO/)
  assert.match(texto, /cortadas/)
  assert.match(texto, /20\/10\/2026/)
  assert.match(texto, /Algoritmo/)
})

test('el mail de umbral explica que no hay periodo de gracia', () => {
  const { texto } = armarMailCert(
    { tipo: 'umbral', vence: '2026-12-01', dias: 15, umbral: 15 },
    { etiqueta: 'Liquidación PR', ruta: '/datos/certificado.crt' }
  )
  assert.match(texto, /no tiene período de gracia/)
})

// ---- Secretos de Entra ------------------------------------------------------

test('el mail de un secreto dice que la fecha es declarada, no verificada', async () => {
  const { armarMailSecreto } = await import('../src/secretos.js')

  const a = armarMailSecreto(
    { tipo: 'umbral', vence: '2027-05-14', dias: 30, umbral: 30 },
    { etiqueta: 'Movimientos históricos' }
  )
  assert.match(a.asunto, /Movimientos históricos/)
  assert.match(a.texto, /14\/05\/2027/)
  // Lo importante: que no se lea como un dato verificado.
  assert.match(a.texto, /declarada/)
  assert.match(a.texto, /MS_SECRET_VENCE/)

  const v = armarMailSecreto({ tipo: 'vencido', vence: '2026-11-01', dias: -30 }, { etiqueta: 'X' })
  assert.match(v.asunto, /VENCIDO/)
  assert.match(v.texto, /cortada/)
})

test('de varios secretos cargados toma el que vence mas tarde', async () => {
  const { interpretar } = await import('../src/entra.js')

  // Es la situacion normal durante una rotacion: conviven el viejo y el nuevo.
  // Avisar por el viejo seria una falsa alarma justo despues de haber hecho
  // las cosas bien.
  const r = interpretar({
    displayName: 'movimiento-granos',
    passwordCredentials: [
      { displayName: 'viejo', endDateTime: '2026-12-10T00:00:00Z' },
      { displayName: 'servidor admin', endDateTime: '2028-11-29T19:07:21.081Z' },
    ],
  })
  assert.equal(r.vence, '2028-11-29')
  assert.equal(r.cuantos, 2)
  assert.equal(r.nombre, 'movimiento-granos')
})

test('una registracion sin secretos falla con un motivo, no con una fecha vacia', async () => {
  const { interpretar } = await import('../src/entra.js')
  // Puede autenticarse con certificado en vez de secreto.
  assert.throws(() => interpretar({ displayName: 'x', passwordCredentials: [] }), /ningún secreto/)
})

test('distingue un appId de una fecha declarada', async () => {
  const { esAppId } = await import('../src/entra.js')
  assert.equal(esAppId('a10747d5-1111-2222-3333-444455556666'), true)
  assert.equal(esAppId('2028-11-29'), false)
  assert.equal(esAppId(''), false)
})

test('una fecha guardada de antes no se muestra como leida de Entra', async () => {
  // El caso real: la fecha estaba declarada a mano, se cambio la fuente al
  // appId y todavia no hubo ninguna consulta buena. La fila conserva la fecha
  // vieja, y mostrarla como verificada seria mentir justo cuando el chequeo
  // no esta funcionando.
  const { severidadCert } = await import('../src/avisosCertificados.js')
  assert.equal(severidadCert({ dias: 728, legible: false }), 'ilegible')
  assert.equal(severidadCert({ dias: 728, legible: true }), 'ok')
})

test('el scope del token es el recurso, sin la version de la API', async () => {
  // Pedirlo como https://graph.microsoft.com/v1.0/.default da un
  // AADSTS500011 ("resource principal not found"), que no menciona el scope
  // por ningun lado y manda a buscar el problema a los permisos.
  const { SCOPE } = await import('../src/entra.js')
  assert.equal(SCOPE, 'https://graph.microsoft.com/.default')
})
