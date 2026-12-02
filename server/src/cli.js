#!/usr/bin/env node
// Herramienta de linea de comandos, para usar dentro del contenedor:
//
//   docker compose exec dominios node src/cli.js --estado
//   docker compose exec dominios node src/cli.js --dry-run
//   docker compose exec dominios node src/cli.js --once
//   docker compose exec dominios node src/cli.js --test-mail
//   docker compose exec vencimientos node src/cli.js --whois rivara.com.ar
//   docker compose exec vencimientos node src/cli.js --cert "Algoritmo/.../certificado.crt"
//   docker compose exec vencimientos node src/cli.js --ls "Algoritmo"
//
// --whois imprime la respuesta tal como la manda NIC: es la forma de confirmar
// el formato real y de diagnosticar si algun dia cambia el nombre del campo.

import { config, configPublica } from './config.js'
import { migrate } from './db.js'
import { estado } from './dominios.js'
import { estadoCertificados, leerCertificado, listarRed } from './certificados.js'
import { estadoSecretos } from './secretos.js'
import { verificarTodo } from './programador.js'
import { mailDePrueba } from './mailer.js'
import { consultarWhois, parsearWhois } from './whoisAr.js'

const args = process.argv.slice(2)
const tiene = (bandera) => args.includes(bandera)

async function main() {
  if (tiene('--whois')) {
    const dominio = args[args.indexOf('--whois') + 1] || config.dominios[0]
    const respuesta = await consultarWhois(dominio)
    console.log(respuesta)
    console.log('--- interpretado ---')
    const { crudo, ...resto } = parsearWhois(respuesta)
    console.log(resto)
    return
  }

  if (tiene('--ls')) {
    const carpeta = args[args.indexOf('--ls') + 1] ?? ''
    console.log(await listarRed(carpeta))
    return
  }

  if (tiene('--cert')) {
    const ruta = args[args.indexOf('--cert') + 1] || config.certificados[0]?.ruta
    console.log(`Leyendo ${ruta}`)
    console.log(await leerCertificado(ruta))
    return
  }

  migrate()

  if (tiene('--test-mail')) {
    await mailDePrueba()
    console.log(`Mail de prueba enviado a ${config.mailPara.join(', ')}`)
    return
  }

  if (tiene('--estado')) {
    console.log(JSON.stringify(
      { config: configPublica(), ...estado(), certificados: estadoCertificados(), secretos: estadoSecretos() },
      null, 2
    ))
    return
  }

  const seco = tiene('--dry-run')
  const { dominios, certificados, secretos } = await verificarTodo({ enviar: !seco, motivo: 'manual' })

  for (const x of secretos.resultados ?? []) {
    // Igual que con los certificados: un fallo se dice, no se deja como un
    // campo vacio. Sin esto, "vence undefined" era lo unico que se veia de un
    // error de Entra, y no se parece en nada a la causa.
    if (!x.ok) { console.log(`secreto ${x.etiqueta}: ERROR ${x.error}`); continue }
    console.log(`secreto ${x.etiqueta}: vence ${x.vence} — ${x.aviso ? `aviso ${x.aviso.tipo}` : 'sin aviso'}`)
  }

  for (const c of certificados.resultados ?? []) {
    if (!c.ok) { console.log(`cert ${c.etiqueta}: ERROR ${c.error}`); continue }
    const aviso = c.aviso ? `aviso ${c.aviso.tipo}` : 'sin aviso'
    console.log(`cert ${c.etiqueta}: vence ${c.vence} — ${aviso}`)
  }

  for (const d of dominios.resultados ?? []) {
    if (!d.ok) { console.log(`${d.dominio}: ERROR ${d.error}`); continue }
    const aviso = d.aviso ? `aviso ${d.aviso.tipo}${d.aviso.umbral != null ? ` (umbral ${d.aviso.umbral})` : ''}` : 'sin aviso'
    console.log(`${d.dominio}: vence ${d.vence ?? 'desconocido'} — ${aviso}`)
  }
  if (seco) console.log('\n(dry-run: no se envio ningun mail ni se modifico el estado)')
}

main().then(() => process.exit(0)).catch((e) => {
  console.error(e.message)
  process.exit(1)
})
