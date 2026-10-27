import { test } from 'node:test'
import assert from 'node:assert/strict'
import { armarMail, decidirAviso, severidad } from '../src/avisosDominios.js'
import { diasEntre, sumarDias } from '../src/fechas.js'

const UMBRALES = [30, 15, 7, 3, 1, 0]
const base = { umbrales: UMBRALES, graciaDias: 45 }

// Para no depender de "hoy": se fija el dia y se mueve el vencimiento.
const HOY = '2026-10-27'
const enDias = (n) => sumarDias(HOY, n)

test('cuenta los dias sin que lo corra el horario de verano', () => {
  assert.equal(diasEntre('2026-10-27', '2026-11-20'), 24)
  // En Argentina no hay DST desde 2009, pero el calculo igual se hace en UTC
  // para que no dependa de donde corra el contenedor.
  assert.equal(diasEntre('2026-02-28', '2026-03-01'), 1)
})

test('no avisa cuando falta mucho', () => {
  assert.equal(decidirAviso({ ...base, hoy: HOY, vence: enDias(60), estado: {} }), null)
})

test('avisa al entrar en el primer umbral', () => {
  const a = decidirAviso({ ...base, hoy: HOY, vence: enDias(30), estado: {} })
  assert.equal(a.tipo, 'umbral')
  assert.equal(a.umbral, 30)
})

test('no repite el mismo umbral', () => {
  const estado = { umbralAvisado: 30, venceAvisado: enDias(30), ultimoAvisoEn: HOY }
  assert.equal(decidirAviso({ ...base, hoy: HOY, vence: enDias(30), estado }), null)
  assert.equal(decidirAviso({ ...base, hoy: HOY, vence: enDias(20), estado }), null)
})

test('al bajar al umbral siguiente vuelve a avisar', () => {
  const estado = { umbralAvisado: 30, venceAvisado: enDias(15) }
  const a = decidirAviso({ ...base, hoy: HOY, vence: enDias(15), estado })
  assert.equal(a.umbral, 15)
})

test('si se saltearon umbrales manda uno solo, el que corresponde hoy', () => {
  // El servicio estuvo caido entre los 30 y los 3 dias restantes.
  const estado = { umbralAvisado: 30, venceAvisado: enDias(3) }
  const a = decidirAviso({ ...base, hoy: HOY, vence: enDias(3), estado })
  assert.equal(a.umbral, 3)
})

test('el dia del vencimiento usa el umbral 0', () => {
  const estado = { umbralAvisado: 1, venceAvisado: HOY }
  assert.equal(decidirAviso({ ...base, hoy: HOY, vence: HOY, estado }).umbral, 0)
})

test('vencido y en gracia avisa todos los dias, una vez por dia', () => {
  const estado = { umbralAvisado: 0, venceAvisado: enDias(-5) }
  const a = decidirAviso({ ...base, hoy: HOY, vence: enDias(-5), estado })
  assert.equal(a.tipo, 'gracia')
  assert.equal(a.diasParaLiberarse, 40)

  const yaHoy = { ...estado, ultimoAvisoEn: HOY }
  assert.equal(decidirAviso({ ...base, hoy: HOY, vence: enDias(-5), estado: yaHoy }), null)
})

test('pasada la gracia avisa una sola vez', () => {
  const estado = { venceAvisado: enDias(-50) }
  const a = decidirAviso({ ...base, hoy: HOY, vence: enDias(-50), estado })
  assert.equal(a.tipo, 'liberado')
  assert.equal(decidirAviso({ ...base, hoy: HOY, vence: enDias(-50), estado: { ...estado, avisoLiberado: 1 } }), null)
})

test('detecta la renovacion y lo dice', () => {
  const estado = { umbralAvisado: 0, venceAvisado: '2026-11-20' }
  const a = decidirAviso({ ...base, hoy: HOY, vence: '2027-11-20', estado })
  assert.equal(a.tipo, 'renovado')
  assert.equal(a.venceAnterior, '2026-11-20')
})

test('un dominio que ya no figura registrado avisa como liberado', () => {
  const a = decidirAviso({ ...base, hoy: HOY, vence: null, registrado: false, estado: { venceAvisado: enDias(-60) } })
  assert.equal(a.tipo, 'liberado')
})

test('sin fecha de vencimiento no manda mail: no es un problema del dominio', () => {
  assert.equal(decidirAviso({ ...base, hoy: HOY, vence: null, estado: {} }), null)
})

test('la severidad clasifica como lo que muestra el panel', () => {
  assert.equal(severidad({ dias: 90 }), 'ok')
  assert.equal(severidad({ dias: 30 }), 'proximo')
  assert.equal(severidad({ dias: 7 }), 'critico')
  assert.equal(severidad({ dias: 0 }), 'critico')
  assert.equal(severidad({ dias: -1 }), 'gracia')
  assert.equal(severidad({ dias: -46 }), 'perdido')
  assert.equal(severidad({ dias: null }), 'desconocido')
  assert.equal(severidad({ dias: 10, registrado: false }), 'perdido')
})

test('el mail dice el dominio, la fecha y el fin de la gracia', () => {
  const { asunto, texto } = armarMail(
    { tipo: 'umbral', vence: '2026-11-20', dias: 7, umbral: 7 },
    { dominio: 'rivara.com.ar', graciaDias: 45 }
  )
  assert.match(asunto, /rivara\.com\.ar/)
  assert.match(asunto, /vence en 7 días/)
  assert.match(texto, /20\/11\/2026/)
  assert.match(texto, /04\/01\/2027/)   // 45 dias despues
  assert.match(texto, /TAD/)
})

test('el mail de gracia avisa que el dominio quedo sin DNS', () => {
  const { asunto, texto } = armarMail(
    { tipo: 'gracia', vence: '2026-10-20', dias: -7, diasParaLiberarse: 38 },
    { dominio: 'rivara.com.ar', graciaDias: 45 }
  )
  assert.match(asunto, /URGENTE/)
  assert.match(texto, /SIN DNS/)
})
