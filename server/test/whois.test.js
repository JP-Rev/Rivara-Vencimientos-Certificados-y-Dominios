import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fechaDesde, parsearWhois } from '../src/whoisAr.js'

// Respuesta con el formato que usa hoy whois.nic.ar. Sanitizada: el CUIT del
// titular esta reemplazado. Si algun dia NIC cambia el formato, el primer
// lugar donde se ve es este archivo (y `node src/cli.js --whois`).
const OK = `% La informacion que se brinda es solo a titulo informativo.
%
domain:		rivara.com.ar
registrant:	20000000001
registrar:	nicar
registered:	2011-02-16T00:00:00.000-03:00
changed:	2025-11-18T10:21:03.000-03:00
expire:		2026-11-20T00:00:00.000-03:00

nserver:	ns1.ejemplo.com.ar
nserver:	ns2.ejemplo.com.ar
dnssec:		unsigned
`

const LIBRE = `% La informacion que se brinda es solo a titulo informativo.
%
% El dominio no se encuentra registrado en NIC Argentina.
`

const LIMITE = `% Se excedio el limite de consultas permitidas. Intente mas tarde.`

test('lee el vencimiento del formato actual de NIC', () => {
  const d = parsearWhois(OK)
  assert.equal(d.registrado, true)
  assert.equal(d.vence, '2026-11-20')
  assert.equal(d.registradoEn, '2011-02-16')
  assert.equal(d.cambiadoEn, '2025-11-18')
  assert.equal(d.registrador, 'nicar')
  assert.deepEqual(d.nameservers, ['ns1.ejemplo.com.ar', 'ns2.ejemplo.com.ar'])
})

test('acepta otros nombres de campo y otros formatos de fecha', () => {
  assert.equal(parsearWhois('Expiration Date: 2027-03-01 00:00:00').vence, '2027-03-01')
  assert.equal(parsearWhois('Fecha de vencimiento: 01/03/2027').vence, '2027-03-01')
  assert.equal(parsearWhois('expiry:\t2027.03.01').vence, '2027-03-01')
})

test('un dominio libre no es un error de chequeo', () => {
  const d = parsearWhois(LIBRE)
  assert.equal(d.registrado, false)
  assert.equal(d.vence, null)
})

test('el limite de consultas se reporta como error, no como dominio sin fecha', () => {
  assert.match(parsearWhois(LIMITE).error, /limite/i)
})

test('una respuesta sin vencimiento queda registrada pero sin fecha', () => {
  const d = parsearWhois('domain: rivara.com.ar\nregistrar: nicar\n')
  assert.equal(d.registrado, true)
  assert.equal(d.vence, null)
})

test('ignora las lineas de descargo legal', () => {
  assert.equal(parsearWhois('% expire: 1999-01-01\nexpire: 2026-11-20').vence, '2026-11-20')
})

test('descarta fechas imposibles en vez de darlas por validas', () => {
  assert.equal(fechaDesde('2026-02-31'), null)
  assert.equal(fechaDesde('2026-13-01'), null)
  assert.equal(fechaDesde('sin fecha'), null)
  assert.equal(fechaDesde(''), null)
})
