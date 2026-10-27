#!/usr/bin/env node
// Herramienta de linea de comandos, para usar dentro del contenedor:
//
//   docker compose exec dominios node src/cli.js --estado
//   docker compose exec dominios node src/cli.js --dry-run
//   docker compose exec dominios node src/cli.js --once
//   docker compose exec dominios node src/cli.js --test-mail
//   docker compose exec dominios node src/cli.js --whois rivara.com.ar
//
// --whois imprime la respuesta tal como la manda NIC: es la forma de confirmar
// el formato real y de diagnosticar si algun dia cambia el nombre del campo.

import { config, configPublica } from './config.js'
import { migrate } from './db.js'
import { estado, verificar } from './dominios.js'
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

  migrate()

  if (tiene('--test-mail')) {
    await mailDePrueba()
    console.log(`Mail de prueba enviado a ${config.mailPara.join(', ')}`)
    return
  }

  if (tiene('--estado')) {
    console.log(JSON.stringify({ config: configPublica(), ...estado() }, null, 2))
    return
  }

  const seco = tiene('--dry-run')
  const r = await verificar({ enviar: !seco, motivo: 'manual' })
  for (const d of r.resultados ?? []) {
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
