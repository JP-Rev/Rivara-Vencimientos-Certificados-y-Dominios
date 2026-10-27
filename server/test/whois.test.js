import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fechaDesde, parsearWhois } from '../src/whoisAr.js'

// Respuesta real de whois.nic.ar (rivara.com.ar, octubre de 2026), recortada
// y con el CUIT del titular reemplazado. Es la referencia de formato: si algun
// dia NIC lo cambia, este archivo y `node src/cli.js --whois` son los dos
// lugares donde se ve.
//
// Detalles del formato real que importan y que el parser tiene que soportar:
//   - las fechas van como 'AAAA-MM-DD HH:MM:SS', sin huso
//   - `changed` trae microsegundos
//   - despues del bloque del dominio vienen los del contacto y los nameservers,
//     que repiten las claves `registrar` y `created`: vale la primera aparicion
//   - cada `nserver` termina con un '()' que no es parte del nombre
const OK = `% La informacion a la que estas accediendo se provee exclusivamente para
% fines relacionados con operaciones sobre nombres de dominios y DNS,
% quedando absolutamente prohibido su uso para otros fines.
%
% La informacion personal que consta en la base de datos generada a partir
% del sistema de registro de nombres de dominios se encuentra amparada por
% la Ley N 25326 "Proteccion de Datos Personales".

domain:         rivara.com.ar
registrant:     30000000000
registrar:      nicar
registered:     2014-12-16 00:00:00
changed:        2025-12-23 18:22:11.324369
expire:         2026-12-16 00:00:00

contact:        30000000000
name:           RIVARA S A
registrar:      nicar
created:        2014-12-01 00:00:00
changed:        2025-12-23 18:22:20.627597

nserver:        mona.ns.cloudflare.com ()
nserver:        darwin.ns.cloudflare.com ()
registrar:      nicar
created:        2016-07-01 00:39:08.304005
`

const LIBRE = `% La informacion que se brinda es solo a titulo informativo.
%
% El dominio no se encuentra registrado en NIC Argentina.
`

const LIMITE = `% Se excedio el limite de consultas permitidas. Intente mas tarde.`

test('lee el vencimiento del formato real de NIC', () => {
  const d = parsearWhois(OK)
  assert.equal(d.registrado, true)
  assert.equal(d.vence, '2026-12-16')
  assert.equal(d.cambiadoEn, '2025-12-23')
  assert.equal(d.registrador, 'nicar')
  assert.deepEqual(d.nameservers, ['mona.ns.cloudflare.com', 'darwin.ns.cloudflare.com'])
})

test('el alta sale de `registered` y no del `created` del contacto, que viene despues', () => {
  // Las dos claves existen en la misma respuesta con fechas distintas; la del
  // bloque del dominio es la primera y es la que vale.
  assert.equal(parsearWhois(OK).registradoEn, '2014-12-16')
})

test('acepta el formato ISO con huso, por si NIC vuelve a el', () => {
  assert.equal(parsearWhois('expire:\t2026-11-20T00:00:00.000-03:00').vence, '2026-11-20')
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
