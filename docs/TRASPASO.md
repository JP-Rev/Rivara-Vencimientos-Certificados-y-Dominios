# Traspaso de las alertas

Qué hacer para que los avisos de vencimiento no queden apuntando a alguien que
ya no está en la empresa.

## El problema

Las alertas de esta app —y las de varias otras— se mandan a una dirección
concreta que vive en el `.env` de cada aplicación: hoy `jreale@rivara.com.ar`.
Esa dirección no está en el código ni en la base: está en archivos del servidor.

Si esa casilla deja de leerse y nadie cambia el `.env`:

- Los mails se siguen enviando **sin error**. Nada falla, nada avisa.
- El dominio vence igual, y nadie se entera hasta que se cae la web o el correo.

Es la peor falla posible en una herramienta de alertas: la que no se nota.

## Qué hacer, paso a paso

### 1. Decidir a quién avisarle

Lo recomendable es **más de un destinatario**, y que al menos uno no sea una
persona sino un área o una lista (por ejemplo `sistemas@rivara.com.ar`). Así el
próximo traspaso no vuelve a depender de que alguien se acuerde de este archivo.

### 2. Encontrar todos los lugares donde está la dirección

En el servidor:

```bash
grep -rl "jreale@rivara.com.ar" /srv/*/.env
```

Todas las aplicaciones de Rivara viven en `/srv`. Si alguna estuviera en otra
ruta, cambiar `/srv` por la que corresponda.
También conviene revisar:

```bash
# Variables pasadas directo en el compose en vez del .env
grep -rn "jreale@rivara.com.ar" /srv/*/docker-compose.yml

# Tareas del cron que manden mail
sudo grep -rn "jreale@rivara.com.ar" /etc/cron.d /etc/crontab /var/spool/cron
```

### 3. Cambiar cada `.env`

Para cada aplicación que haya aparecido:

```bash
cd /srv/<aplicacion>
cp .env .env.bak.$(date +%F)     # respaldo, por si hay que volver atrás
nano .env                        # cambiar MAIL_PARA (o MAIL_TO)
docker compose up -d             # recrea el contenedor con el valor nuevo
docker compose logs --tail 20
```

`docker compose restart` **no alcanza**: no vuelve a leer el `.env`. Tiene que
ser `up -d`.

### 4. Confirmar que llega

En esta app:

```bash
cd /srv/vencimientos-nicar
docker compose exec vencimientos node src/cli.js --test-mail
```

O desde el panel, con **Enviar mail de prueba** (visible para administradores).
Para las demás aplicaciones, usar el mecanismo de prueba que tenga cada una.

### 5. Dejar registrado el cambio

Anotar en este archivo la fecha, quién lo hizo y a qué dirección quedó
apuntando. Así el siguiente traspaso arranca sabiendo dónde mirar.

## Registro de cambios de destinatario

| Fecha | Aplicaciones tocadas | De | A | Quién |
|---|---|---|---|---|
| — | — | — | — | — |

## Inventario de aplicaciones que mandan mail

Completar a medida que se confirmen. Sirve para que el `grep` del paso 2 no sea
la única red de seguridad.

| Aplicación | Ruta en el servidor | Variable | Qué avisa |
|---|---|---|---|
| Vencimientos NIC.ar | `/srv/vencimientos-nicar` | `MAIL_PARA` | Vencimiento de dominios `.ar` |
| | | | |

## Qué pasa si nadie hace nada

Los avisos se siguen mandando a la casilla vieja. El dominio vence, entra en el
período de gracia de 45 días **sin DNS** (web y correo caídos) y, si nadie lo
renueva, NIC lo libera y cualquiera puede registrarlo. Recuperar un dominio
liberado puede ser imposible.
