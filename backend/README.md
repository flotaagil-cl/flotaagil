# backend/

API REST, WebSocket y tareas asíncronas de FlotaÁgil.

**Responsable:** Carlos Ortiz.

- Django 5.2 LTS + DRF 3.16 + GeoDjango (PostgreSQL 16 + PostGIS 3.4).
- Channels 4 + Daphne para WebSocket (posiciones GPS, panel en tiempo real y chat interno `/ws/chat/`); Redis 7.2 como capa de canales, caché y broker.
- Celery 5.5 (worker y beat): expiración de reservas, timeout de 60 s, monitoreo de vuelos, publicación programada de tarifas y retención de datos.
- Integraciones: API de vuelos, geocodificador y sugerencias de direcciones (OpenStreetMap/Nominatim/Photon o Google), correo (`Amazon SES`), `Web Push (VAPID)` y Sentry. WhatsApp (Twilio) se retiró por completo con `CC-19`.
- Modelos según el diccionario de datos ([`docs/diccionario-datos.md`](../docs/diccionario-datos.md)); los agregados y desvíos están en [`docs/diccionario-cambios.md`](../docs/diccionario-cambios.md).

Pruebas: pytest + pytest-django + coverage (≥ 70 % en módulos de negocio), Ruff y Bandit.

## Estructura

```
config/            settings (todo por variables de entorno), urls, asgi, wsgi
apps/comun/        validadores (RUT, kebab-case), permisos por rol, aislamiento por empresa (RN-13)
apps/cuentas/      EMPRESA, CONFIGURACION_EMPRESA, USUARIO; autenticación JWT; datos_demo
apps/flota/        CONDUCTOR, VEHICULO, CONDUCTOR_VEHICULO
apps/convenios/    CONVENIO
apps/reservas/     PASAJERO, VIAJE, HISTORIAL_ESTADO, COTIZACION_VIAJE, LINEA_COBRO; máquina de estados y API de reservas
apps/portal/       portal público, reservas de invitados y convenios sin cuenta, encuesta por correo
apps/chat/         chat interno por WebSocket (Central ↔ conductor, directos, grupos, viaje y soporte; CC-19)
apps/tarifas/      tarifarios por empresa, catálogo de comunas RM, zonas, reglas, peajes, simulador y cotización (CC-28)
apps/aeropuerto/   VUELO, ALERTA_VUELO, monitoreo de vuelos y fila virtual
apps/auditoria/    AUDITORIA (solo inserción, protegida también con un trigger en la base)
apps/integraciones/  geocodificador (Nominatim/Google), sugeridor (Photon), correo (Amazon SES), Web Push (VAPID) y vuelos
openapi.yaml       esquema OpenAPI generado (contrato de la API)
```

## Desarrollo local

Requisitos: Docker Desktop (con WSL2). Todo corre en contenedores (`infra/docker-compose.dev.yml`): PostgreSQL + PostGIS, Redis y Django con GDAL/GEOS/PROJ de Debian. El código está montado y `runserver` recarga al guardar.

Desde la raíz del repositorio:

```
copy backend\.env.example backend\.env                     # una sola vez
docker compose -f infra/docker-compose.dev.yml up -d --build  # levanta db, redis, backend, worker y beat
docker compose -f infra/docker-compose.dev.yml exec backend python manage.py migrate
docker compose -f infra/docker-compose.dev.yml exec backend python manage.py cargar_comunas
docker compose -f infra/docker-compose.dev.yml exec backend python manage.py datos_demo
```

Si ejecutas el backend directamente en el host (con `db` y `redis` en Docker):

```
python backend\manage.py migrate
python backend\manage.py cargar_comunas
python backend\manage.py datos_demo
python backend\manage.py runserver 0.0.0.0:8000
```

- API: http://localhost:8000/api/ · Swagger (solo con DEBUG): http://localhost:8000/api/docs/
- Usuarios demo: `admin@`, `despacho@`, `conductor1@`…`conductor4@` en `transportes-andes.example` y `taxi-pacifico.example`; contraseña: `DATOS_DEMO_PASSWORD` del `.env`.
- Convenio demo: en Transportes Andes (con `modulo_cuentas`) entra con la cuenta `convenio@transportes-andes.example`; en Taxi Pacífico (sin el módulo) no tiene cuenta y pide en `/solicitar/taxi-pacifico` → «Empresa con convenio» con `convenio@taxi-pacifico.example` y la clave del convenio, que en los datos demo es `DATOS_DEMO_PASSWORD` (solo se guarda su hash). Una base cargada antes deja inactiva la cuenta de convenio de Taxi Pacífico.
- Admin de mantenimiento interno: `python manage.py createsuperuser` y http://localhost:8000/admin/.

Comandos frecuentes (prefijo `docker compose -f infra/docker-compose.dev.yml`):

| Tarea | Comando |
|---|---|
| Pruebas con cobertura | `run --rm backend pytest --cov --cov-fail-under=70` |
| Lint y formato | `run --rm --no-deps backend ruff check .` · `... ruff format --check .` |
| Seguridad | `run --rm --no-deps backend bandit -r . -q -x ./.venv,./tests,*/tests/*,*/migrations/*` |
| Migraciones | `run --rm --no-deps backend python manage.py makemigrations` |
| Regenerar OpenAPI | `run --rm --no-deps backend python manage.py spectacular --file openapi.yaml --validate --fail-on-warn` |
| Logs | `logs -f backend` |
| Detener | `down` (agrega `-v` para borrar la base de datos) |

El `.venv` local (`py -3.12 -m venv backend\.venv` + `pip install -r backend\requirements-dev.txt`) es solo para el editor; no hace falta GDAL en Windows.

`datos_demo` es idempotente. Para volver a cargar todo desde cero hay que borrar la base (`down -v` y `up -d`): AUDITORIA es de solo inserción y no permite borrar los usuarios que la referencian.

## Variables de entorno (`backend/.env.example`)

| Grupo | Variables principales |
|---|---|
| Base y seguridad | `DJANGO_SECRET_KEY`, `DJANGO_DEBUG`, `DJANGO_ALLOWED_HOSTS`, `DJANGO_ADMIN_URL`, `DJANGO_NUM_PROXIES`, `PANEL_ORIGENES` |
| Datos y caché | `DATABASE_URL`, `REDIS_URL`, `CELERY_BROKER_URL` |
| Sesión y JWT | `JWT_ACCESS_MIN`, `JWT_REFRESH_HORAS`, `JWT_SESION_MAX_HORAS`, `JWT_COOKIE_SECURE`, `PASSWORD_TEMPORAL_HORAS`, `LOGIN_BLOQUEO_MIN` |
| Portal y límites | `THROTTLE_LOGIN`, `THROTTLE_PORTAL_MINUTO`, `THROTTLE_PORTAL_HORA`, `PORTAL_MAX_SOLICITUDES_POR_TELEFONO`, `PORTAL_VENTANA_TELEFONO_MIN`, `AVISO_PRIVACIDAD_VERSION`, `WEB_URL_BASE` |
| Convenios y recuperación | `CONVENIO_MAX_INTENTOS`, `CONVENIO_BLOQUEO_MIN`, `CONVENIO_SESION_MIN`, `RECUPERAR_PASSWORD_MINUTOS`, `RECUPERAR_MAX_ENVIOS`, `RECUPERAR_VENTANA_MIN`, `ACTIVACION_MAX_REENVIOS` |
| Correo (`Amazon SES`) | `CORREO_PROVEEDOR` (`consola` \| `ses`), `CORREO_REMITENTE`, `SES_SMTP_HOST`, `SES_SMTP_PUERTO`, `SES_SMTP_USUARIO`, `SES_SMTP_CLAVE`, `SOPORTE_CORREO` |
| `Web Push` (`VAPID`) | `WEBPUSH_VAPID_PUBLICA`, `WEBPUSH_VAPID_PRIVADA`, `WEBPUSH_CONTACTO` |
| Mapas, vuelos y retención | `GEOCODIFICADOR` (`google` \| `nominatim` \| `desarrollo`), `GOOGLE_GEOCODING_API_KEY`, `SUGERIDOR_DIRECCIONES` (`photon` \| `ninguno`), `FLIGHTAWARE_API_KEY`, `AEROPUERTO_IATA`, `RETENCION_MENSAJES_DIAS` |
| Almacenamiento y demo | `ARCHIVOS_BACKEND`, `ARCHIVOS_S3_BUCKET`, `ARCHIVOS_S3_REGION`, `DATOS_DEMO_PASSWORD` |

## Reservas (HU-03)

Solo administrador y despachador, y solo viajes de su empresa (RN-13).

| Operación | Endpoint | Notas |
|---|---|---|
| Listar | `GET /api/viajes/` | Filtros: `estado` (repetible), `fecha` (día local), `desde`/`hasta`, `sentido`, `canal`, `q` (pasajero, teléfono, dirección, vuelo), `ordenar` |
| Ingresar | `POST /api/viajes/` | Queda en SOLICITADO. Vuelo solo si el sentido es DESDE_AEROPUERTO. Origen dentro de la zona de operación |
| Ver | `GET /api/viajes/{id}/` | Incluye el historial de estados |
| Editar | `PATCH /api/viajes/{id}/` | Solo en PENDIENTE_CONFIRMACION o SOLICITADO; si no, 409 |
| Cancelar | `POST /api/viajes/{id}/cancelar/` | Exige `motivo`; registra HISTORIAL_ESTADO y AUDITORIA; desde estados no cancelables, 409 |

Las transiciones de estado están en `apps/reservas/estados.py`, que es el único lugar que cambia `VIAJE.estado`.

## Portal público (HU-19)

Sin autenticación. La empresa se identifica por su `slug` (DC-01).

| Operación | Endpoint | Notas |
|---|---|---|
| Datos de la empresa | `GET /api/portal/{slug}/` | Razón social, anticipación mínima, plazo de verificación y margen del aeropuerto (`margen_nacional_min`); 404 si no existe o está inactiva |
| Solicitar viaje | `POST /api/portal/{slug}/solicitudes/` | Queda en PENDIENTE_CONFIRMACION; responde `expira_en` |

Protección: throttling por IP (`THROTTLE_PORTAL_MINUTO`, `THROTTLE_PORTAL_HORA`; caché en Redis), máximo de solicitudes por teléfono y empresa (`PORTAL_MAX_SOLICITUDES_POR_TELEFONO` en `PORTAL_VENTANA_TELEFONO_MIN`), campo trampa `sitio_web` y anticipación mínima por empresa (DC-10). Desde el aeropuerto, si no viene `recogida_en` se calcula como llegada del vuelo + margen nacional (RN-17, DC-12).

**Límites y 429.** El 429 lleva `code` para que el portal explique el caso: `limite_ip` (throttling por IP) o `limite_telefono` (varias solicitudes con el mismo número). Los límites por IP son holgados a propósito, **20/min y 200/hour** por defecto: con el wifi del aeropuerto (o cualquier NAT) muchos pasajeros comparten la misma IP pública, y un límite estricto bloquearía a pasajeros legítimos. El control principal contra abusos se complementa con límites configurables por empresa y confirmación por correo (`Amazon SES`).

Desde CC-19 no hay verificación ni avisos por WhatsApp: la cuenta se activa por correo y los avisos van por correo o Web Push. Las solicitudes vencidas quedan «Sin confirmar» (RN-06 con CC-22): Celery beat lo revisa cada 60 s; `python manage.py expirar_pendientes` hace una pasada manual. Los mensajes del chat y el historial de WhatsApp se purgan a los 12 meses (`purgar_mensajes`, HU-68).

**Celery:** el compose levanta `worker` y `beat`. El worker no recarga al guardar: tras cambiar una tarea, usa `docker compose -f infra/docker-compose.dev.yml restart worker`. Las pruebas usan `config/settings_pruebas.py`, con broker en memoria, y no llegan a este worker.

## Autenticación

| Canal | Login | Renovación | Roles |
|---|---|---|---|
| Panel web | `POST /api/auth/token/` → `access` en la respuesta, refresh en cookie `refresh_panel` (httpOnly, SameSite=Lax, Secure en producción, `Path=/api/auth/`) | `POST /api/auth/refresh/` (cookie, con rotación) · `POST /api/auth/logout/` | Administrador, despachador |
| App del conductor | `POST /api/auth/app/token/` → `access` y `refresh` en la respuesta | `POST /api/auth/app/refresh/` con `{"refresh"}` | Conductor |

Access de 15 min y refresh de 12 h (`JWT_ACCESS_MIN`, `JWT_REFRESH_HORAS`). Al quinto intento fallido la cuenta se bloquea `LOGIN_BLOQUEO_MIN` minutos. En desarrollo la web usa el proxy de Vite (`/api` → `localhost:8000`) para quedar en el mismo origen que la cookie.

Cada login emite el claim `canal` (`panel` o `app`) y cada refresh rechaza los tokens del otro canal. Los errores de estos endpoints llevan `code` además de `detail` (`credenciales_invalidas`, `cuenta_bloqueada`, `rol_no_permitido`, `origen_no_permitido`…).

**Origen (anti-CSRF).** Login, refresh y logout del panel exigen que el navegador envíe `Origin` (o, si falta, `Referer`) con un origen de `PANEL_ORIGENES`; si no, 403 `origen_no_permitido`. La comparación es exacta y nunca contra `Host`: detrás de Nginx el resultado es el mismo, porque `Origin` y `Referer` llegan tal como los mandó el navegador (Nginx no debe reescribirlos). En desarrollo, `PANEL_ORIGENES=http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000` (Vite y Swagger); en producción, solo el https público (placeholder: `https://panel.flotaagil.example`). La app del conductor no usa estos endpoints y no se le exige origen. Los tres solo aceptan JSON (form → 415).

**Refresh rechazado.** Responde 401 sin `Set-Cookie`: la cookie solo la borra el logout. Así, si dos pestañas renuevan a la vez, la respuesta tardía de la que perdió no borra la cookie que la otra ya renovó. Las renovaciones del mismo usuario se ponen en serie con un bloqueo de su fila, así que dos peticiones con el mismo refresh no pueden ganar las dos.

**Tope de la sesión del panel.** Desde el login, la sesión dura a lo más `JWT_SESION_MAX_HORAS` (12) aunque se renueve: el login guarda `sesion_inicio` en el refresh, la rotación lo conserva y limita la expiración del access, del refresh y el `Max-Age` de la cookie a lo que queda. Desde las 12 h el refresh responde 401 `sesion_expirada`; si simplejwt lo rechaza antes por su `exp`, responde `sesion_invalida`. **El frontend debe tratar ambos códigos igual (volver al login) y no depender de recibir `sesion_expirada`.** La app del conductor mantiene su rotación deslizante de 12 h.

**Sesiones anteriores.** Los refresh emitidos antes de existir el claim `canal` reciben 401 `sesion_invalida`: hay que volver a iniciar sesión.

Prueba rápida con curl (desarrollo):

```
curl -i -X POST http://localhost:8000/api/auth/token/ -H "Origin: http://localhost:5173" \
     -H "Content-Type: application/json" -c cookies.txt \
     -d '{"email": "despacho@transportes-andes.example", "password": "<DATOS_DEMO_PASSWORD>"}'
curl -i -X POST http://localhost:8000/api/auth/refresh/ -H "Origin: http://localhost:5173" -b cookies.txt -c cookies.txt
curl -i -X POST http://localhost:8000/api/auth/logout/  -H "Origin: http://localhost:5173" -b cookies.txt
```

Sin `-H "Origin: …"` las tres responden 403.

## Producción detrás de Nginx

En producción hay **exactamente un proxy** delante de Django: Nginx en la instancia EC2, sin balanceador ni CDN. Con esa topología es obligatorio:

```
DJANGO_NUM_PROXIES=1
```

y en Nginx:

```nginx
location /api/ {
    proxy_pass http://backend:8000;
    proxy_set_header Host              $host;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;   # sobrescribe; lo usa SECURE_PROXY_SSL_HEADER
}
```

**Por qué.** El throttling por IP (login y portal) identifica al cliente con `get_ident()` de DRF:

- Con `NUM_PROXIES` vacío, DRF usa el encabezado `X-Forwarded-For` **completo** como identificador. El cliente lo escribe a su gusto, así que cada petición cae en un contador nuevo y los límites (`THROTTLE_LOGIN`, `THROTTLE_PORTAL_*`) no sirven.
- Con `NUM_PROXIES=1`, DRF toma el **último** elemento de la lista. `$proxy_add_x_forwarded_for` agrega al final `$remote_addr`, la IP de la conexión TCP que recibió Nginx, que el cliente no puede falsificar. Lo que el cliente haya enviado queda a la izquierda y se ignora.

**Condiciones para que sea cierto:**

1. El puerto del backend (Gunicorn/Daphne) **no se publica**: solo es accesible desde la red interna del compose. Si alguien se conecta directo, él mismo escribe el último elemento.
2. No usar el módulo `real_ip` con `set_real_ip_from` amplio: convertiría `$remote_addr` en un valor del cliente.
3. No usar `$http_x_forwarded_for` solo: copia lo del cliente sin agregar la IP real.
4. Si cambia la topología, cambia el número. Con un balanceador delante de Nginx serían 2 proxies; dejar 1 haría que todos los clientes compartan la IP del balanceador, y poner 2 con un solo proxy volvería a tomar un valor del cliente.

### Revisión antes de desplegar

```
python manage.py check --deploy --fail-level WARNING
```

Además de las revisiones de Django, avisa si `DJANGO_NUM_PROXIES` está vacío (`flotaagil.W001`), si `PANEL_ORIGENES` está vacío (`W002`) o incluye orígenes sin https (`W003`). Un `PANEL_ORIGENES` mal formado es un error en cualquier entorno (`flotaagil.E001`). En desarrollo (`DEBUG=true`) los avisos de despliegue no aparecen.
