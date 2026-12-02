# Vencimientos — dominios y certificados

Controla lo que vence y nadie mira: los **dominios `.ar`** de Rivara en NIC
Argentina y los **certificados digitales de ARCA** que usa SoftCereal. Avisa
por mail antes de que venzan. Es una aplicación más de la intranet: misma
identidad visual que el portal, misma sesión, mismo Docker.

Dominios (vía WHOIS de NIC):

- `rivara.com.ar`
- `latranqueraverde.com.ar`
- `praderanatural.com.ar`
- `pedidosaxion.com.ar`

Secretos de aplicación de **Entra ID** (leídos de Microsoft Graph):

- Movimientos históricos — el que da acceso al OneDrive de `rivaracampos@rivara.com.ar`

Certificados (`certificado.crt`, leídos del recurso de red `\\server\d`):

- Factura Electrónica — `Algoritmo/Factura Electronica/`
- Liquidación electrónica PR — `Algoritmo/Liquidacion electronica PR/`
- Liquidación electrónica LTV — `Algoritmo/Liquidacion Electronica LTV/`

## Por qué existe

La renovación de un dominio `.ar` **no es automática**. La ventana va desde 30
días antes del vencimiento hasta 45 días después (período de gracia), y hay que
hacer el trámite a mano en TAD con CUIT y Clave Fiscal.

Lo caro no es el trámite, es no enterarse:

- **Vencido**, el dominio queda **sin DNS**: se cae la web, el correo y
  cualquier API que cuelgue de ese nombre, aunque el dominio siga siendo de la
  empresa.
- **Pasado el período de gracia**, NIC lo libera y cualquiera puede registrarlo.

Con los certificados es peor, porque **no hay período de gracia**: el día que
vence, ARCA deja de aceptarlo y la facturación electrónica y las liquidaciones
se cortan en el acto. Por eso los avisos arrancan 60 días antes.

## Cómo funciona

- Una vez por día consulta el **WHOIS de NIC** (`whois.nic.ar`, puerto 43) y lee
  la fecha de vencimiento de cada dominio.
- La fecha **nunca se configura a mano**: se relee en cada chequeo. Una fecha
  anotada en un archivo quedaría vieja sin que nadie lo note.
- **Al renovar, NIC conserva el aniversario.** Verificado en noviembre de 2026
  con los tres dominios: `19/11/2026 → 19/11/2027` y `16/12/2026 → 16/12/2027`.
  No se cuenta desde la fecha de pago. Aun así la fecha se sigue releyendo del
  WHOIS en cada chequeo: es la fuente, y nada obliga a NIC a mantener ese
  criterio.
- Manda un mail cuando faltan 30, 15, 7, 3, 1 y 0 días (configurable), **todos
  los días** mientras esté vencido y en gracia, y uno solo si pasó la gracia.
- No repite un aviso ya enviado, ni siquiera después de reiniciar el contenedor:
  el estado vive en un SQLite dentro del volumen.
- Detecta la renovación (la fecha del WHOIS se corrió hacia adelante) y manda un
  mail de confirmación.
- Para los certificados lee el `.crt` del recurso de red con `smbclient` (o de
  un volumen montado, si la ruta es absoluta), saca el `notAfter` del X.509 y
  aplica la misma lógica, con umbrales de 60, 30, 15, 7, 3, 1 y 0 días. Vencido,
  el aviso es diario y no se detiene: no hay nada que "se libere".
- Los mails salen con la identidad del portal (HTML con la paleta de la
  intranet) y en texto plano como alternativa, y dicen de dónde vienen: un
  aviso automático que llega solo y sin firma parece spam.
- Si no puede leer un certificado —el servidor de archivos caído, la contraseña
  de red vencida, permisos cambiados— **también manda mail**, a los 2 intentos
  fallidos. Lo mismo con el WHOIS, a los 3. **Una herramienta de alertas que
  falla en silencio es peor que no tenerla.**

## Puesta en marcha

```bash
# 1. Clonar en el servidor
cd /srv
git clone https://github.com/JP-Rev/Rivara-Vencimientos-Certificados-y-Dominios.git vencimientos
cd vencimientos

# 2. Preparar el directorio de datos
#    El chown es necesario: el contenedor corre como usuario no-root (uid 1000)
#    y un directorio creado con sudo queda a nombre de root, con lo cual SQLite
#    no puede escribir y el contenedor entra en bucle de reinicio.
sudo mkdir -p /storage/vencimientos
sudo chown -R 1000:1000 /storage/vencimientos

# 3. Configurar
cp .env.example .env
nano .env          # JWT_SECRET (el mismo del portal) y los datos del SMTP

# 4. Levantar
docker compose up -d --build

# 5. Verificar que arrancó
docker compose logs -f
curl -s http://localhost:1011/healthz
```

Después, en el portal (Administración → Aplicativos), dar de alta un aplicativo
con **puerto 1011** para que aparezca como tarjeta.

### Comprobar que todo anda, en orden

```bash
# ¿El servidor llega al WHOIS de NIC y qué contesta exactamente?
docker compose exec vencimientos node src/cli.js --whois rivara.com.ar

# ¿Qué mails mandaría hoy? (no envía nada ni toca el estado)
docker compose exec vencimientos node src/cli.js --dry-run

# ¿Se puede leer un certificado del recurso de red?
docker compose exec vencimientos node src/cli.js --cert "Algoritmo/Factura Electronica/certificado.crt"

# ¿Qué hay en una carpeta del recurso? (para cuando la ruta no coincide)
docker compose exec vencimientos node src/cli.js --ls "Algoritmo"

# ¿El SMTP funciona?
docker compose exec vencimientos node src/cli.js --test-mail

# Forzar un chequeo real ahora
docker compose exec vencimientos node src/cli.js --once

# Estado completo en JSON
docker compose exec vencimientos node src/cli.js --estado
```

Los errores de `smbclient` vienen traducidos: `NT_STATUS_LOGON_FAILURE` dice
que revises usuario y contraseña, `NT_STATUS_BAD_NETWORK_NAME` que el recurso
está mal escrito, `NT_STATUS_ACCESS_DENIED` que faltan permisos, y un fallo de
conexión recuerda que probablemente falte `SMB_IP`.

Si `--whois` no contesta, lo primero que hay que mirar es que el servidor tenga
salida al **puerto 43** (no es HTTP; un proxy o un firewall que solo deja pasar
80/443 lo bloquea).

## Variables de entorno

Todas en `.env` (ver `.env.example`). El `.env` **nunca** se commitea.

| Variable | Por defecto | Para qué |
|---|---|---|
| `JWT_SECRET` | — | **Obligatoria.** El mismo valor que en el `.env` del portal. Sin esto la app responde 401 a todo. |
| `DOMINIOS` | los tres de Rivara | Dominios a controlar, separados por coma. |
| `DOMINIOS_UMBRALES` | `30,15,7,3,1,0` | Días restantes en los que avisa. |
| `DOMINIOS_GRACIA_DIAS` | `45` | Período de gracia de NIC. |
| `DOMINIOS_HORA` | `9` | Hora local del chequeo diario. |
| `TZ` | `America/Argentina/Buenos_Aires` | Zona horaria. Importa: los días restantes se cuentan en hora local. |
| `DOMINIOS_FALLOS_PARA_AVISAR` | `3` | Fallos seguidos antes de avisar que el chequeo no anda. |
| `CERTIFICADOS` | los tres de SoftCereal | `Etiqueta=ruta`, separados por `;`. Vacío desactiva esta parte. |
| `CERTIFICADOS_UMBRALES` | `60,30,15,7,3,1,0` | Días restantes en los que avisa. |
| `CERTIFICADOS_FALLOS_PARA_AVISAR` | `2` | Fallos de lectura seguidos antes de avisar que no llega al archivo. |
| `SECRETOS` | — | Secretos de Entra: `Etiqueta=<appId>` (leído de Graph) o `Etiqueta=AAAA-MM-DD` (declarado), separados por `;`. |
| `ENTRA_TENANT_ID` / `ENTRA_CLIENT_ID` / `ENTRA_CLIENT_SECRET` | — | Credencial para consultar Graph. Solo si hay algún `appId` en `SECRETOS`. |
| `SECRETOS_UMBRALES` | `60,30,15,7,3,1,0` | Días restantes en los que avisa. |
| `SMB_IP` | `192.168.0.20` | **Casi siempre necesaria**: el contenedor no resuelve nombres NetBIOS, así que `server` a secas no existe para él. |
| `SMB_SERVIDOR` / `SMB_RECURSO` | `server` / `d` | El recurso compartido: `\\server\d`. Si hay `SMB_IP`, manda la IP. |
| `SMB_USUARIO` / `SMB_PASSWORD` | — | Credenciales de red. **Usar una cuenta dedicada de solo lectura** (ver abajo). |
| `SMB_DOMINIO` | — | Dominio Windows, si hace falta. |
| `SMTP_HOST` / `SMTP_PUERTO` | — / `587` | Servidor de correo. |
| `SMTP_SEGURIDAD` | `none` | `none` (el relay interno), `starttls` (587) o `ssl` (465). Solo hay que escribirla para salir directo a un proveedor externo. |
| `SMTP_USUARIO` / `SMTP_PASSWORD` | — | Credenciales. Conviene una **contraseña de aplicación** o una casilla dedicada, nunca la clave principal. |
| `MAIL_DESDE` | — | Remitente. |
| `MAIL_PARA` | `jreale@rivara.com.ar` | Destinatarios, separados por coma. |
| `PORTAL_PUERTO` | `1003` | Para el enlace "volver al portal". |
| `APP_URL` | — | URL de esta app, solo para el enlace de los mails. Sin ella, los mails salen sin botón. |

Los nombres en inglés que usan otras apps (`SMTP_PORT`, `SMTP_USER`,
`SMTP_PASS`, `MAIL_FROM`, `MAIL_TO`) **también se leen**, así que un `.env`
copiado de otro proyecto funciona sin renombrar nada.

## Los secretos de Entra

La fecha se lee de **Microsoft Graph** (`passwordCredentials[].endDateTime`),
igual que la de un dominio se lee del WHOIS: no hay nada anotado a mano que
pueda quedar viejo.

Para eso hace falta una credencial en `ENTRA_*`. **Conviene una registración
propia de esta app con `Application.Read.All`**, que es un permiso de solo
lectura sobre los metadatos de las aplicaciones: no da acceso a archivos ni
buzones de nadie. Lo otorga un administrador de Entra una vez.

Reusar la credencial de la app que se vigila también funciona —ya tiene
permiso para leerse a sí misma— pero le da a esta herramienta todo el alcance
de esa app. En el caso de `movimiento-granos`, el OneDrive entero: demasiado
para saber una fecha.

**Si hay varios secretos cargados** en la registración —lo normal durante una
rotación, cuando conviven el viejo y el nuevo— se toma el que vence más tarde.
Avisar por el viejo sería una falsa alarma justo después de haber hecho las
cosas bien.

**Si no se puede consultar Graph**, sale un mail: una credencial sin permiso o
vencida deja a la herramienta ciega, y eso hay que saberlo.

### La alternativa sin permisos

Si no se consigue el permiso, se puede poner la fecha a mano
(`Etiqueta=AAAA-MM-DD`). Funciona, pero **miente en cuanto alguien rota el
secreto y no la actualiza**, así que el panel y los mails la marcan como
*declarada y no verificada*. Un aviso que miente enseña a ignorar los avisos.

## Sobre las credenciales de red

Las credenciales del `.env` quedan **en texto plano** en el servidor. Eso es
inevitable si la app tiene que leer un recurso SMB por su cuenta, pero se
acota:

- Usar un **usuario de red dedicado, de solo lectura**, con permiso únicamente
  sobre `Algoritmo`. Nunca una cuenta personal ni de administrador: si ese
  `.env` se filtra (un backup, un `docker inspect`, alguien con acceso al
  servidor), se filtra todo lo que esa cuenta pueda ver.
- `chmod 600 .env`, para que no lo lea cualquier usuario del servidor.
- La contraseña no sale nunca por la API ni se muestra en el panel, ni
  enmascarada. Tampoco viaja por la línea de comandos: se escribe en un archivo
  de autenticación temporal con permisos `600` dentro del contenedor, porque un
  `ps` la dejaría a la vista.

**La alternativa sin credenciales**, si preferís: montar el recurso en el host
(`/etc/fstab` con un archivo de credenciales de root), bind-mountearlo de solo
lectura en el contenedor, y poner en `CERTIFICADOS` rutas absolutas:

```yaml
volumes:
  - /storage/vencimientos:/data
  - /mnt/algoritmo:/certificados:ro
```

```bash
CERTIFICADOS=Factura Electrónica=/certificados/Factura Electronica/certificado.crt;…
```

Así la app no sabe ninguna contraseña: el acceso lo maneja el sistema operativo.

### Salir por el relay interno

Contra el relay interno (`notificador`) el envío va sin cifrado y sin
autenticación:

```bash
SMTP_HOST=notificador
SMTP_PUERTO=25
SMTP_SEGURIDAD=none
SMTP_USUARIO=
SMTP_PASSWORD=
```

Con `SMTP_USUARIO` vacío no se manda `AUTH`, y con `SMTP_SEGURIDAD=none` no se
negocia TLS: la conexión es `EHLO → MAIL FROM → RCPT TO → DATA` y nada más.

Para que el nombre `notificador` se resuelva, el servicio tiene que estar en la
red `correo`, que ya está declarada en `docker-compose.yml` como externa. La
crea el stack del relay: si no existe, `docker compose up` falla con
`network correo declared as external, but could not be found`.

## Quién ve qué

La app usa la cookie `rivara_he` del portal: no tiene usuarios ni contraseñas
propias. Sin sesión válida muestra una pantalla que invita a entrar por el
portal.

- **Cualquier usuario con sesión** ve el estado de los dominios.
- **Solo administradores** ven los destinatarios de los avisos, los datos del
  servidor SMTP, el titular del dominio, la respuesta cruda del WHOIS, la ruta
  de red de cada certificado, su titular, la bitácora de avisos y el panel de
  traspaso; y solo ellos pueden forzar un chequeo o mandar un mail de prueba.

## Traspaso

Los avisos van hoy a una persona concreta. Si esa persona deja la empresa y
nadie cambia el `MAIL_PARA`, los vencimientos siguen avisando a una casilla que
nadie lee, que es exactamente el problema que esto venía a resolver.

El procedimiento está en **[`docs/TRASPASO.md`](docs/TRASPASO.md)** y resumido
en el panel "Traspaso de alertas" de la propia app (visible solo para
administradores).

## Desarrollo

```bash
npm install && (cd server && npm install)

# Back (puerto 1011)
cd server && JWT_SECRET=... DATA_DIR=../data npm run dev

# Front (puerto 5173, con proxy a /api)
npm run dev

# Tests: no tocan la red ni mandan mails
cd server && npm test
```

### Estructura

```
├── src/                   front React (misma base visual que el portal)
│   ├── rivara-ui.css      copiado de Rivara-Intranet; no se edita acá
│   ├── App.jsx            la pantalla entera
│   └── iconos.jsx         subconjunto del catálogo del portal
├── server/src/
│   ├── whoisAr.js            consulta al puerto 43 + parser tolerante
│   ├── avisosDominios.js     umbrales, gracia y textos (puro)
│   ├── avisosCertificados.js lo mismo para certificados (puro)
│   ├── fechas.js             helpers de fecha compartidos
│   ├── dominios.js           estado y chequeo de dominios
│   ├── certificados.js       lectura SMB/local del .crt y chequeo
│   ├── programador.js        el chequeo diario de las dos cosas
│   ├── mailer.js             envío SMTP
│   ├── config.js             variables de entorno
│   ├── auth.js               valida la cookie del portal
│   └── routes.js             API
└── server/test/              parsers y lógica de avisos, sin red
```

### Sobre el parser del WHOIS

NIC no documenta el formato de su WHOIS y ya cambió el nombre del campo al menos
una vez. Por eso el parser **acepta varios alias** (`expire`, `expires`,
`expiry`, `expiration date`, `vencimiento`…) y varios formatos de fecha
(ISO, `YYYY-MM-DD HH:MM:SS`, `dd/mm/aaaa`).

Si algún día deja de encontrar la fecha, la app no inventa nada: muestra el
dominio como "sin dato", guarda la respuesta cruda y la ofrece en el panel
(para administradores) bajo **Ver la respuesta del WHOIS**. Con esa respuesta se
agrega el alias nuevo en `server/src/whoisAr.js` y se suma un caso a
`server/test/whois.test.js`.

El fixture de `server/test/whois.test.js` es la respuesta **real** de NIC
(octubre de 2026), con el CUIT del titular reemplazado:

```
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

nserver:        mona.ns.cloudflare.com ()
nserver:        darwin.ns.cloudflare.com ()
```

Tres detalles del formato que el parser contempla: las fechas van sin huso
horario y `changed` trae microsegundos; después del bloque del dominio vienen
los del contacto y los nameservers, que **repiten** las claves `registrar` y
`created` (vale la primera aparición, la del dominio); y cada `nserver` termina
con un `()` que no es parte del nombre.

## Seguridad y reversibilidad

- Ninguna credencial en el repositorio: el `.env` está en `.gitignore`.
- El contenedor corre como usuario no-root.
- Consultas WHOIS con timeout y reintentos espaciados, una vez por día por
  dominio: el WHOIS de NIC es gratuito y compartido, y abusarlo lleva a que
  corten por límite de consultas.
- El volumen `/storage/vencimientos` solo guarda el estado de los avisos.
  Se puede borrar sin riesgo: se regenera leyendo el WHOIS, con el único costo
  de repetir un aviso ya enviado.
- La app no modifica nada fuera de su contenedor y su volumen. No renueva
  dominios ni automatiza TAD.
