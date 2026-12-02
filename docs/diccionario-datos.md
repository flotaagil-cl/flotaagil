# Diccionario de datos — FlotaÁgil

Modelo lógico del Anexo D del Informe 2. Nombres de tablas y columnas tal como deben implementarse (singular, snake_case).

## EMPRESA

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador de la empresa | Autoincremental | — |  |
| rut | VARCHAR(12) | No | UK | RUT de la empresa | Formato 12345678-9; dígito verificador válido | — |  |
| razon_social | VARCHAR(120) | No |  | Razón social | Texto no vacío | — |  |
| plan | VARCHAR(12) | No |  | Plan contratado (DC-39) | INICIAL \| ESTANDAR \| AVANZADO | ESTANDAR |  |
| activa | BOOLEAN | No |  | Indica si la empresa opera | true/false | true |  |
| creado_en | TIMESTAMPTZ | No |  | Fecha de alta | UTC | now() |  |

## USUARIO

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador del usuario | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa a la que pertenece | → EMPRESA.id | — |  |
| nombre | VARCHAR(80) | No |  | Nombre completo | Texto no vacío | — | Personal |
| email | VARCHAR(120) | No | UK | Correo de acceso | Formato correo; único | — | Personal |
| password_hash | VARCHAR(128) | No |  | Hash de la contraseña | PBKDF2-SHA256 con salt | — | Credencial |
| rol | VARCHAR(14) | No |  | Rol de acceso | ADMINISTRADOR \| DESPACHADOR \| CONDUCTOR \| CONVENIO \| PASAJERO (DC-34) | — |  |
| activo | BOOLEAN | No |  | Cuenta habilitada | true/false | true |  |
| intentos_fallidos | SMALLINT | No |  | Intentos fallidos consecutivos | 0–5; bloqueo al llegar a 5 | 0 |  |
| bloqueado_hasta | TIMESTAMPTZ | Sí |  | Fin del bloqueo temporal | UTC | NULL |  |

## CONDUCTOR

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador del conductor | Autoincremental | — |  |
| usuario_id | BIGINT | No | FK, UK | Cuenta de acceso asociada | → USUARIO.id (1:1) | — |  |
| rut | VARCHAR(12) | No | UK | RUT del conductor | Dígito verificador válido | — | Personal |
| telefono | VARCHAR(16) | No |  | Teléfono de contacto | E.164 (+569XXXXXXXX) | — | Personal |
| licencia_clase | VARCHAR(4) | No |  | Clase de licencia | A1 \| A2 \| A3 | — |  |
| licencia_vence | DATE | No |  | Vencimiento de la licencia | Fecha futura al alta | — |  |
| estado | VARCHAR(14) | No |  | Estado operativo | DISPONIBLE \| NO_DISPONIBLE \| EN_VIAJE | NO_DISPONIBLE |  |
| vehiculo_activo_id | BIGINT | Sí | FK | Vehículo declarado para el turno | → VEHICULO.id; obligatorio si DISPONIBLE (RN-05) | NULL |  |
| consentimiento_gps_en | TIMESTAMPTZ | Sí |  | Aceptación informada del tratamiento de ubicación | Requerido para iniciar turno | NULL |  |

## VEHICULO

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador del vehículo | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa propietaria | → EMPRESA.id | — |  |
| patente | VARCHAR(8) | No | UK | Placa patente | Formato chileno (AB1234 o ABCD12) | — |  |
| marca_modelo | VARCHAR(60) | No |  | Marca y modelo | Texto no vacío | — |  |
| anio | SMALLINT | No |  | Año de fabricación | ≥ año actual − 12 (antigüedad máx. del servicio) | — |  |
| capacidad | SMALLINT | No |  | Número de pasajeros | 1–7 | 4 |  |
| activo | BOOLEAN | No |  | Vehículo habilitado | true/false | true |  |

## CONDUCTOR_VEHICULO

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| conductor_id | BIGINT | No | PK, FK | Conductor | → CONDUCTOR.id | — |  |
| vehiculo_id | BIGINT | No | PK, FK | Vehículo | → VEHICULO.id | — |  |
| desde | DATE | No |  | Inicio de la asociación | — | current_date |  |

## CONVENIO

Con los cambios de DC-35 (HU-34): el link con token y la contraseña compartida se retiraron.

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador del convenio | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa de taxi que otorga el convenio | → EMPRESA.id | — |  |
| cliente_nombre | VARCHAR(120) | No |  | Razón social de la empresa cliente | Texto no vacío | — |  |
| cliente_rut | VARCHAR(12) | No |  | RUT de la empresa cliente | Dígito verificador válido | — |  |
| direccion | VARCHAR(200) | Sí |  | Dirección de la empresa cliente | Obligatoria en el registro | NULL |  |
| encargado_nombre | VARCHAR(80) | Sí |  | Encargado del convenio | — | NULL | Personal |
| encargado_telefono | VARCHAR(16) | Sí |  | Teléfono del encargado | E.164 | NULL | Personal |
| estado | VARCHAR(11) | No |  | Estado del convenio | EN_REVISION \| APROBADO \| RECHAZADO \| INACTIVO (RN-08) | APROBADO |  |
| motivo_rechazo | VARCHAR(200) | Sí |  | Motivo del rechazo | Obligatorio si RECHAZADO | NULL |  |
| revisado_por | BIGINT | Sí | FK | Administrador que aprobó o rechazó | → USUARIO.id | NULL |  |
| revisado_en | TIMESTAMPTZ | Sí |  | Momento de la revisión | UTC | NULL |  |
| usuario_id | BIGINT | Sí | FK, UK | Cuenta de la empresa cliente | → USUARIO.id (rol CONVENIO); NULL sin cuenta | NULL |  |
| creado_en | TIMESTAMPTZ | No |  | Fecha de alta | UTC | now() |  |

## PASAJERO

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador del pasajero | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa que lo atiende | → EMPRESA.id | — |  |
| nombre | VARCHAR(80) | No |  | Nombre declarado | Texto no vacío | — | Personal |
| telefono | VARCHAR(16) | No | UK (empresa) | Número de WhatsApp | E.164; único por empresa | — | Personal |
| verificado_en | TIMESTAMPTZ | Sí |  | Fecha de verificación por WhatsApp | UTC | NULL |  |
| opt_in_en | TIMESTAMPTZ | Sí |  | Aceptación de avisos por WhatsApp | Requerido antes de enviar plantillas | NULL |  |

## VIAJE

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador del viaje | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa | → EMPRESA.id | — |  |
| pasajero_id | BIGINT | No | FK | Pasajero | → PASAJERO.id | — |  |
| convenio_id | BIGINT | Sí | FK | Convenio, si es corporativo | → CONVENIO.id | NULL |  |
| conductor_id | BIGINT | Sí | FK | Conductor asignado | → CONDUCTOR.id | NULL |  |
| vehiculo_id | BIGINT | Sí | FK | Vehículo usado | → VEHICULO.id | NULL |  |
| canal | VARCHAR(12) | No |  | Canal de ingreso | WEB \| WHATSAPP \| TELEFONO \| CONVENIO \| CONTINGENCIA (DC-33) | — |  |
| folio_contingencia | VARCHAR(20) | Sí | UK (empresa) | Folio de la hoja de contingencia (DC-33) | Obligatorio solo con canal CONTINGENCIA | NULL |  |
| turno_id | BIGINT | Sí | FK | Turno en que se aceptó (DC-32) | → TURNO.id | NULL |  |
| sentido | VARCHAR(16) | No |  | Tipo de trayecto | DESDE_AEROPUERTO \| HACIA_AEROPUERTO \| URBANO | URBANO |  |
| origen_dir | VARCHAR(200) | No |  | Dirección de recogida | Texto no vacío | — | Personal |
| origen_geo | GEOGRAPHY(Point,4326) | No |  | Coordenadas de recogida | Dentro de la RM | — | Ubicación |
| destino_dir | VARCHAR(200) | No |  | Dirección de destino | Texto no vacío | — | Personal |
| destino_geo | GEOGRAPHY(Point,4326) | No |  | Coordenadas de destino | — | — | Ubicación |
| recogida_en | TIMESTAMPTZ | No |  | Hora de recogida vigente | Ajustable por P2.2 | — |  |
| estado | VARCHAR(20) | No |  | Estado del viaje (Anexo F) | Ver máquina de estados | PENDIENTE_CONFIRMACION |  |
| tarifa | INTEGER | Sí |  | Tarifa acordada (CLP) | ≥ 0; definida por el cliente. Con tarifa vigente es el espejo del total de COTIZACION_VIAJE (DC-95) | NULL |  |
| km_estimados | NUMERIC(6,1) | Sí |  | Km de la ruta que ingresa el despachador (DC-89) | ≥ 0 | NULL |  |
| minutos_estimados | SMALLINT | Sí |  | Minutos de la ruta que ingresa el despachador (DC-89) | 0 a 1440 | NULL |  |
| categoria_pedida_id | BIGINT | Sí | FK | Categoría de vehículo pedida (DC-90) | → CATEGORIA_VEHICULO.id de la misma empresa; NULL = «Todos» | NULL |  |
| motivo_cancelacion | VARCHAR(200) | Sí |  | Motivo de cancelación | Obligatorio si CANCELADO | NULL |  |
| origen_cancelacion | VARCHAR(14) | Sí |  | Quién canceló | PASAJERO \| DESPACHADOR \| SUPERVISOR \| SISTEMA | NULL |  |
| creado_en | TIMESTAMPTZ | No |  | Fecha de ingreso | UTC | now() |  |

## VUELO

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| viaje_id | BIGINT | No | FK, UK | Viaje asociado | → VIAJE.id (1:0..1) | — |  |
| numero | VARCHAR(8) | No |  | Código IATA del vuelo | Formato LA123 / H2 456 | — |  |
| fecha | DATE | No |  | Fecha programada | — | — |  |
| hora_programada | TIMESTAMPTZ | No |  | Hora programada de llegada | UTC | — |  |
| hora_estimada | TIMESTAMPTZ | Sí |  | Última ETA informada | UTC | NULL |  |
| estado_vuelo | VARCHAR(12) | No |  | Estado informado | PROGRAMADO \| DEMORADO \| ATERRIZADO \| CANCELADO \| DESVIADO | PROGRAMADO |  |
| ultima_consulta_en | TIMESTAMPTZ | Sí |  | Última consulta a la API | UTC | NULL |  |
| origen_icao | VARCHAR(4) | Sí |  | Código ICAO del origen (DC-22) | Prefijo SC = nacional; define el margen de RN-17 | NULL |  |
| eta_referencia | TIMESTAMPTZ | Sí |  | ETA contra la que se mide el cambio (DC-22) | UTC | NULL |  |
| recogida_propuesta | TIMESTAMPTZ | Sí |  | Nueva hora por confirmar (DC-22, RN-02) | UTC | NULL |  |
| propuesta_en | TIMESTAMPTZ | Sí |  | Momento de la propuesta (DC-22) | UTC | NULL |  |

## ASIGNACION

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| viaje_id | BIGINT | No | FK | Viaje | → VIAJE.id | — |  |
| conductor_id | BIGINT | No | FK | Conductor notificado | → CONDUCTOR.id | — |  |
| despachador_id | BIGINT | No | FK | Usuario que confirmó | → USUARIO.id (RN-02) | — |  |
| origen_sugerencia | VARCHAR(10) | No |  | Fuente del candidato | FILA \| DISTANCIA \| MANUAL | — |  |
| enviada_en | TIMESTAMPTZ | No |  | Envío de la notificación | UTC | now() |  |
| respondida_en | TIMESTAMPTZ | Sí |  | Respuesta del conductor | ≤ enviada_en + 60 s | NULL |  |
| resultado | VARCHAR(10) | Sí |  | Resultado | ACEPTADA \| RECHAZADA \| EXPIRADA | NULL |  |

## HISTORIAL_ESTADO

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| viaje_id | BIGINT | No | FK | Viaje | → VIAJE.id | — |  |
| estado_anterior | VARCHAR(20) | Sí |  | Estado previo | Dominio de VIAJE.estado | NULL |  |
| estado_nuevo | VARCHAR(20) | No |  | Estado resultante | Transición válida (Anexo F) | — |  |
| actor | VARCHAR(14) | No |  | Tipo de actor | CONDUCTOR \| DESPACHADOR \| PASAJERO \| SISTEMA | — |  |
| usuario_id | BIGINT | Sí | FK | Usuario responsable | → USUARIO.id | NULL |  |
| manual | BOOLEAN | No |  | Llegada indicada por el conductor, sin geocerca (DC-20) | — | false |  |
| distancia_m | INTEGER | Sí |  | Metros al origen en una llegada manual (DC-20) | ≥ 0 | NULL |  |
| contingencia | BOOLEAN | No |  | Transición ingresada después de una caída, con su hora real (DC-33) | — | false |  |
| creado_en | TIMESTAMPTZ | No |  | Momento de la transición | UTC | now() |  |

## PAGO_VIAJE

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| viaje_id | BIGINT | No | FK, UK | Viaje cobrado | → VIAJE.id (1:0..1) | — |  |
| metodo | VARCHAR(14) | No |  | Método de pago | EFECTIVO \| TARJETA \| TRANSFERENCIA \| CONVENIO | — |  |
| monto | INTEGER | No |  | Monto cobrado (CLP) | 0–500.000 | — |  |
| registrado_en | TIMESTAMPTZ | No |  | Momento del registro | UTC | now() |  |
| corregido_por | BIGINT | Sí | FK | Administrador que corrigió | → USUARIO.id; genera AUDITORIA | NULL |  |

## CALIFICACION

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| viaje_id | BIGINT | No | FK, UK | Viaje calificado | → VIAJE.id | — |  |
| puntaje | SMALLINT | No |  | Nota del servicio | 1–5 | — |  |
| creado_en | TIMESTAMPTZ | No |  | Fecha | UTC | now() |  |

## GEOCERCA

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa | → EMPRESA.id | — |  |
| nombre | VARCHAR(60) | No |  | Nombre de la zona | Texto no vacío | — |  |
| poligono | GEOGRAPHY(Polygon,4326) | No |  | Límite geográfico | Polígono válido (ST_IsValid) | — |  |

## FILA_AEROPUERTO

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| geocerca_id | BIGINT | No | FK | Zona de la fila | → GEOCERCA.id | — |  |
| conductor_id | BIGINT | No | FK | Conductor en la fila | → CONDUCTOR.id; una entrada abierta por conductor | — |  |
| ingreso_en | TIMESTAMPTZ | No |  | Ingreso a la geocerca | Define el orden FIFO (RN-16) | now() |  |
| salida_en | TIMESTAMPTZ | Sí |  | Salida de la fila | NULL mientras está en la fila | NULL |  |
| motivo_salida | VARCHAR(14) | Sí |  | Motivo de salida | ASIGNADO \| FUERA_ZONA \| NO_DISPONIBLE | NULL |  |

## POSICION_GPS

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Secuencia | — |  |
| conductor_id | BIGINT | No | FK | Conductor emisor | → CONDUCTOR.id | — |  |
| viaje_id | BIGINT | Sí | FK | Viaje en curso, si existe | → VIAJE.id | NULL |  |
| punto | GEOGRAPHY(Point,4326) | No |  | Posición | Índice GiST | — | Ubicación |
| precision_m | SMALLINT | Sí |  | Precisión informada (m) | 0–500; > 100 se marca no confiable | NULL |  |
| registrada_en | TIMESTAMPTZ | No |  | Momento de captura | Retención 30 días | — |  |

## MENSAJE_WHATSAPP

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| pasajero_id | BIGINT | No | FK | Interlocutor | → PASAJERO.id | — |  |
| viaje_id | BIGINT | Sí | FK | Viaje relacionado | → VIAJE.id | NULL |  |
| direccion | VARCHAR(8) | No |  | Sentido | ENTRANTE \| SALIENTE | — |  |
| tipo | VARCHAR(10) | No |  | Tipo de mensaje | PLANTILLA \| SESION | — |  |
| cuerpo | TEXT | No |  | Contenido | ≤ 1.024 caracteres | — | Personal |
| proveedor_sid | VARCHAR(40) | Sí | UK | Identificador en Twilio | Idempotencia de webhooks | NULL |  |
| estado_entrega | VARCHAR(12) | No |  | Estado de entrega | QUEUED \| SENT \| DELIVERED \| READ \| FAILED | QUEUED |  |
| usuario_id | BIGINT | Sí | FK | Despachador que respondió | → USUARIO.id | NULL |  |
| creado_en | TIMESTAMPTZ | No |  | Fecha | UTC | now() |  |

## AUDITORIA

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa | → EMPRESA.id | — |  |
| usuario_id | BIGINT | No | FK | Usuario que actuó | → USUARIO.id | — |  |
| entidad | VARCHAR(30) | No |  | Entidad afectada | CONVENIO \| VIAJE \| PAGO_VIAJE \| USUARIO | — |  |
| entidad_id | BIGINT | No |  | Registro afectado | — | — |  |
| accion | VARCHAR(30) | No |  | Acción realizada | Ej.: CAMBIO_CLAVE, CIERRE_FORZADO | — |  |
| motivo | VARCHAR(200) | Sí |  | Motivo declarado | Obligatorio en cierres forzados (RN-11) | NULL |  |
| datos_previos | JSONB | Sí |  | Valores anteriores | Sin contraseñas ni hashes | NULL |  |
| creado_en | TIMESTAMPTZ | No |  | Fecha | UTC | now() |  |

## ALERTA_VUELO

Agregada por DC-23 (HU-28).

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa | → EMPRESA.id | — |  |
| viaje_id | BIGINT | No | FK | Reserva afectada | → VIAJE.id | — |  |
| numero_vuelo | VARCHAR(8) | No |  | Vuelo al momento de la alerta | — | — |  |
| tipo | VARCHAR(16) | No |  | Motivo | ETA_CAMBIADA \| VUELO_CANCELADO \| VUELO_DESVIADO \| SIN_DATOS | — |  |
| detalle | VARCHAR(200) | No |  | Texto mostrado | — | — |  |
| eta | TIMESTAMPTZ | Sí |  | ETA informada | UTC | NULL |  |
| creada_en | TIMESTAMPTZ | No |  | Fecha | UTC | now() |  |
| atendida_en | TIMESTAMPTZ | Sí |  | Cuándo se atendió | NULL mientras está pendiente | NULL |  |
| atendida_por | BIGINT | Sí | FK | Quién la atendió | → USUARIO.id; NULL si la resolvió el sistema | NULL |  |

## TURNO

Agregada por DC-32 (HU-31).

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| conductor_id | BIGINT | No | FK | Conductor | → CONDUCTOR.id; a lo más un turno abierto (índice único parcial) | — |  |
| vehiculo_id | BIGINT | Sí | FK | Vehículo del turno | → VEHICULO.id; NULL solo en turnos migrados de DC-26 | — |  |
| hora_inicio | TIMESTAMPTZ | No |  | Inicio | UTC | — |  |
| hora_termino | TIMESTAMPTZ | Sí |  | Término | ≥ hora_inicio; NULL mientras está abierto | NULL |  |
| motivo_termino | VARCHAR(21) | Sí |  | Quién lo terminó | CONDUCTOR \| CUENTA_DESHABILITADA \| CIERRE_ADMINISTRATIVO; obligatorio con hora_termino | NULL |  |

## CIERRE_CAJA

Agregada por DC-32 (HU-31).

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| turno_id | BIGINT | No | FK, UK | Turno cuadrado | → TURNO.id (1:0..1); solo turnos terminados | — |  |
| monto_registrado | INTEGER | No |  | Efectivo de PAGO_VIAJE de los viajes del turno (CLP) | Fijado al cerrar | — |  |
| monto_rendido | INTEGER | No |  | Efectivo entregado por el conductor (CLP) | ≥ 0 | — |  |
| diferencia | INTEGER | No |  | rendido − (registrado − reembolso_peajes) | Calculada (CHECK); CC-28 descuenta el reembolso | — |  |
| debia_cobrar | INTEGER | Sí |  | Lo que debía cobrarse según la tarifa (HU-87) | NULL sin viajes con tarifa | NULL |  |
| diferencia_tarifa | INTEGER | Sí |  | Cobrado − debía cobrar (HU-87) | NULL sin viajes con tarifa | NULL |  |
| reembolso_peajes | INTEGER | No |  | Peajes de la empresa descontados de lo que rinde el conductor (HU-87) | ≥ 0 | 0 |  |
| observacion | VARCHAR(200) | Sí |  | Explicación | Obligatoria si diferencia ≠ 0 | NULL |  |
| responsable_id | BIGINT | No | FK | Administrador que cerró | → USUARIO.id; genera AUDITORIA | — |  |
| fecha_cierre | TIMESTAMPTZ | No |  | Momento del cierre | UTC | now() |  |

## CUENTA_PASAJERO

Agregada por DC-36 (HU-35).

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| usuario_id | BIGINT | No | FK, UK | Cuenta de acceso | → USUARIO.id (rol PASAJERO) | — |  |
| empresa_id | BIGINT | No | FK | Empresa de la cuenta | → EMPRESA.id | — |  |
| nombre | VARCHAR(80) | No |  | Nombre declarado | Texto no vacío | — | Personal |
| telefono | VARCHAR(16) | No |  | WhatsApp declarado | E.164; único por empresa entre las confirmadas | — | Personal |
| pasajero_id | BIGINT | Sí | FK | Pasajero ligado al confirmar | → PASAJERO.id; obligatorio si confirmada | NULL |  |
| confirmada_en | TIMESTAMPTZ | Sí |  | Confirmación por WhatsApp | UTC | NULL |  |
| creada_en | TIMESTAMPTZ | No |  | Fecha de registro | UTC | now() |  |

## CATEGORIA_VEHICULO

Agregada por DC-90 (CC-28, HU-81). VEHICULO agrega `categoria_id` (BIGINT, nulo, → CATEGORIA_VEHICULO.id).

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa | → EMPRESA.id | — |  |
| nombre | VARCHAR(40) | No |  | Sedán, van, ejecutivo… | No vacío; único por empresa | — |  |
| activa | BOOLEAN | No |  | Se ofrece al elegir | — | true |  |

## VERSION_TARIFA

Agregada por DC-97 (CC-28, HU-81).

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa | → EMPRESA.id | — |  |
| numero | INTEGER | No |  | Número de la versión | Único por empresa | — |  |
| estado | VARCHAR(10) | No |  | Estado | BORRADOR \| PROGRAMADA \| VIGENTE \| ARCHIVADA; a lo más un borrador, una programada y una vigente por empresa | BORRADOR |  |
| vigente_desde | TIMESTAMPTZ | Sí |  | Desde cuándo rige | UTC | NULL |  |
| usar_precios_fijos | BOOLEAN | No |  | Si se usan los precios fijos | — | true |  |
| nota | VARCHAR(200) | No |  | Nota interna | — | '' |  |
| creada_por_id | BIGINT | Sí | FK | Quién creó el borrador | → USUARIO.id | NULL |  |
| creada_en | TIMESTAMPTZ | No |  | Creación | UTC | now() |  |
| publicada_por_id | BIGINT | Sí | FK | Quién la publicó | → USUARIO.id | NULL |  |
| publicada_en | TIMESTAMPTZ | Sí |  | Publicación | UTC | NULL |  |

## COMUNA

Agregada por DC-88 (CC-28, HU-81). Catálogo compartido entre empresas. Fuente: Biblioteca del Congreso Nacional de Chile, capa «División comunal» (DC-102); solo la Región Metropolitana.

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| codigo | VARCHAR(5) | No | UK | Código Único Territorial (CUT) | 5 dígitos | — |  |
| nombre | VARCHAR(60) | No |  | Nombre | — | — |  |
| region | VARCHAR(60) | No |  | Región | — | — |  |
| geometria | MULTIPOLYGON (4326) | Sí |  | Límite comunal | Punto dentro del polígono | NULL |  |

## ZONA

Agregada por DC-97 (CC-28, HU-81). Relación N:M con COMUNA (tabla `zona_comunas`).

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| version_id | BIGINT | No | FK | Versión de la tarifa | → VERSION_TARIFA.id; se borra con ella | — |  |
| nombre | VARCHAR(60) | No |  | Nombre | No vacío; único por versión | — |  |
| tipo | VARCHAR(8) | No |  | Cómo se define | COMUNAS \| AREA | — |  |
| geocerca_id | BIGINT | Sí | FK | Área de la zona | → GEOCERCA.id; obligatoria solo con AREA (DC-99) | NULL |  |

## PRECIO_FIJO

Agregada por DC-97 (CC-28, HU-81). Relación N:M con RECARGO.

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| version_id | BIGINT | No | FK | Versión de la tarifa | → VERSION_TARIFA.id; se borra con ella | — |  |
| origen_comuna_id / origen_zona_id | BIGINT | Sí | FK | Origen | → COMUNA.id o → ZONA.id: exactamente uno | NULL |  |
| destino_comuna_id / destino_zona_id | BIGINT | Sí | FK | Destino | → COMUNA.id o → ZONA.id: exactamente uno | NULL |  |
| precio | INTEGER | No |  | Precio (CLP) | 0 a 10.000.000 | — |  |
| ambos_sentidos | BOOLEAN | No |  | Vale también de vuelta | — | true |  |
| categoria_id | BIGINT | Sí | FK | Categoría de vehículo | → CATEGORIA_VEHICULO.id; NULL = «Todos»; ruta única por versión y categoría | NULL |  |

## REGLA

Agregada por DC-87 y DC-97 (CC-28, HU-81). Relación N:M con RECARGO.

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| version_id | BIGINT | No | FK | Versión de la tarifa | → VERSION_TARIFA.id; se borra con ella | — |  |
| orden | SMALLINT | No |  | Orden de evaluación | — | 0 |  |
| nombre / nombre_publico | VARCHAR(80) | No |  | Nombre interno y el que ve el pasajero | nombre no vacío | — / '' |  |
| activa | BOOLEAN | No |  | Se evalúa | La general siempre activa | true |  |
| pasa_sobre_precios_fijos | BOOLEAN | No |  | Gana a los precios fijos | — | false |  |
| es_general | BOOLEAN | No |  | Regla general | Una por versión; sin condiciones; siempre al final | false |  |
| vigente_desde / vigente_hasta | DATE | Sí |  | Vigencia | desde ≤ hasta | NULL |  |
| condiciones | JSONB | No |  | Dato, operador y valor (todas deben cumplirse) | Esquema validado (condiciones.py) | [] |  |
| formula | VARCHAR(10) | No |  | Fórmula | FIJO \| TABLA \| KM \| TIEMPO \| KM_TIEMPO \| TRAMOS \| POR_HORA \| HEREDADA | — |  |
| parametros | JSONB | No |  | Valores de la fórmula | Montos enteros (CLP), porcentajes enteros | {} |  |
| minimo / maximo | INTEGER | Sí |  | Límites del precio base (CLP) | mínimo ≤ máximo | NULL |  |
| redondeo | INTEGER | Sí |  | Paso de redondeo hacia arriba | NULL = el de la política de cobro | NULL |  |
| descuento_tipo / descuento_valor | VARCHAR(10) / INTEGER | Sí |  | Descuento | PORCENTAJE \| MONTO; los dos o ninguno | NULL |  |

## RECARGO

Agregada por DC-97 (CC-28, HU-81).

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| version_id | BIGINT | No | FK | Versión de la tarifa | → VERSION_TARIFA.id; se borra con ella | — |  |
| nombre | VARCHAR(60) | No |  | Nombre | Único por versión | — |  |
| tipo | VARCHAR(10) | No |  | Tipo | FIJO \| PORCENTAJE \| POR_UNIDAD \| POR_MINUTO \| POR_KM \| COSTO_REAL | — |  |
| valor | INTEGER | No |  | Monto (CLP) o porcentaje entero | Porcentaje ≤ 1000 | 0 |  |
| unidad / cantidad_incluida | VARCHAR(10) / SMALLINT | Sí / No |  | Qué se cuenta y cuánto viene incluido | MALETAS \| PASAJEROS; obligatoria con POR_UNIDAD | NULL / 0 |  |
| aplica | VARCHAR(10) | No |  | Quién lo aplica | AUTOMATICO \| DESPACHO \| PASAJERO \| CONDUCTOR | — |  |
| condiciones | JSONB | No |  | Cuándo aplica (solo automáticos) | Mismo esquema que REGLA | [] |  |
| tope | INTEGER | Sí |  | Máximo por viaje (CLP) | — | NULL |  |
| visible_pasajero / requiere_comprobante / activo | BOOLEAN | No |  | Opciones | — | true / false / true |  |
| orden | SMALLINT | No |  | Orden | — | 0 |  |

## POLITICA_PEAJES, PORTICO, TRAMO_PEAJE, FRANJA_PEAJE

Agregadas por DC-91 (CC-28, HU-81). Una POLITICA_PEAJES por versión.

| Tabla | Columnas | Restricciones |
|---|---|---|
| POLITICA_PEAJES | version_id (UK), modo (INCLUIDOS \| ESTIMADOS \| COSTO_REAL \| FIJO), monto_fijo, condiciones, paga (PASAJERO \| EMPRESA), reembolso (DESCUENTO_EN_CAJA \| PAGO_APARTE), tope_sin_aprobacion, requiere_comprobante | monto_fijo obligatorio con FIJO |
| PORTICO | version_id, nombre, valor_normal, valor_punta, valor_saturacion (CLP) | nombre único por versión |
| TRAMO_PEAJE | version_id, zona_a_id, zona_b_id (→ ZONA.id), pórticos (N:M con PORTICO) | un tramo por par de zonas, en cualquier sentido |
| FRANJA_PEAJE | version_id, dias (0 = lunes … 6 = domingo), desde, hasta (TIME), tipo (PUNTA \| SATURACION) | desde < hasta; fuera de toda franja rige el valor normal |

## POLITICA_COBRO

Agregada por DC-89 y DC-97 (CC-28, HU-81). Una por versión.

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| version_id | BIGINT | No | FK, UK | Versión | → VERSION_TARIFA.id | — |  |
| fuente_km | VARCHAR(11) | No |  | De dónde salen los km y minutos | GPS (fija al finalizar) \| DESPACHADOR (fija al confirmar) | DESPACHADOR |  |
| ajuste_conductor | VARCHAR(10) | No |  | Qué puede hacer el conductor con el monto | NINGUNO \| CON_MOTIVO \| LIBRE | CON_MOTIVO |  |
| tope_ajuste | INTEGER | No |  | Ajuste sin aprobación (CLP) | — | 5000 |  |
| redondeo | INTEGER | No |  | Paso de redondeo hacia arriba | 0 = sin redondeo | 0 |  |
| despachador_puede_publicar | BOOLEAN | No |  | El despachador con el módulo publica | Solo lo cambia el administrador; vale desde la versión vigente | false |  |
| motivos_ajuste | JSONB | No |  | Motivos disponibles | Lista sin repetidos | 4 motivos |  |
| espera_aprobacion_min | SMALLINT | No |  | Espera antes de finalizar sin aprobación (DC-98) | 1 a 120 | 5 |  |
| mostrar_precio_pasajero | BOOLEAN | No |  | El pasajero ve lo que se le cobrará (DC-103) | Vale el de la versión vigente, en todos los canales | false |  |

## FERIADO_EMPRESA

Agregada por DC-92 (CC-28, HU-81). Los feriados nacionales vienen de la librería `holidays`.

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| empresa_id | BIGINT | No | FK | Empresa | → EMPRESA.id | — |  |
| fecha | DATE | No |  | Día | Única por empresa | — |  |
| nombre | VARCHAR(60) | No |  | Motivo | No vacío | — |  |

## COTIZACION_VIAJE

Agregada por DC-89, DC-95 y DC-97 (CC-28, HU-83). La foto del precio de un viaje: una vez fija no se recalcula aunque cambie la tarifa (RN-22). Copia la política de cobro vigente al fijarse, que es la que valida el pago al finalizar.

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| viaje_id | BIGINT | No | FK, UK | Viaje | → VIAJE.id; se borra con él | — |  |
| version_id | BIGINT | Sí | FK | Versión de la tarifa usada | → VERSION_TARIFA.id; NULL en un precio manual sin tarifa | NULL |  |
| estado | VARCHAR(12) | No |  | Estado del precio | ESTIMADA \| FIJA \| POR_CALCULAR | — |  |
| por_calcular | VARCHAR(200) | Sí |  | Qué falta para calcularlo | Por ejemplo, los km | NULL |  |
| origen | VARCHAR(11) | Sí |  | De dónde sale el precio | PRECIO_FIJO \| REGLA \| GENERAL \| MANUAL | NULL |  |
| referencia_id | BIGINT | Sí |  | Precio fijo o regla usada | Copia del id (no es FK) | NULL |  |
| nombre, nombre_publico | VARCHAR(160) | No |  | Nombre interno y el que ve el pasajero | Copias | '' |  |
| tarifa_publica | VARCHAR(200) | No |  | La tarifa en palabras mientras el monto depende de los km del GPS (DC-103) | Vacía si el precio está fijo | '' |  |
| origen_comuna, destino_comuna | VARCHAR(5) | Sí |  | Comunas (código CUT) | — | NULL |  |
| metros, minutos | INTEGER | Sí |  | Distancia y duración usadas | ≥ 0 | NULL |  |
| fuente_km | VARCHAR(11) | Sí |  | De dónde salieron los km | GPS \| DESPACHADOR | NULL |  |
| base, recargos, descuento, redondeo, subtotal, peajes | INTEGER | No |  | Desglose (CLP) | — | 0 |  |
| total_calculado | INTEGER | No |  | Lo que debe cobrar el conductor (CLP) | ≥ 0 | 0 |  |
| peajes_los_paga | VARCHAR(8) | No |  | Quién paga los peajes | PASAJERO \| EMPRESA | PASAJERO |  |
| ajuste_conductor, tope_ajuste, espera_aprobacion_min, motivos_ajuste | — | No |  | Copia de POLITICA_COBRO al fijar | — | — |  |
| calculada_en | TIMESTAMPTZ | No |  | Último cálculo | UTC | — |  |
| fijada_en | TIMESTAMPTZ | Sí |  | Cuándo quedó fija | Obligatoria si y solo si FIJA | NULL |  |

## LINEA_COBRO

Agregada por DC-97, DC-98 y DC-100 (CC-28, HU-83). Una línea del desglose; el concepto se copia. Las líneas de un precio fijo no se editan: un ajuste o una corrección es una línea nueva y solo cambia el estado de un ajuste pendiente (RN-23).

| Columna | Tipo | Nulo | Clave | Descripción | Dominio / restricción | Defecto | Clasificación |
|---|---|---|---|---|---|---|---|
| id | BIGINT | No | PK | Identificador | Autoincremental | — |  |
| cotizacion_id | BIGINT | No | FK | Cotización | → COTIZACION_VIAJE.id; se borra con ella | — |  |
| tipo | VARCHAR(9) | No |  | Tipo de línea | BASE \| RECARGO \| DESCUENTO \| REDONDEO \| PEAJE \| AJUSTE | — |  |
| concepto | VARCHAR(160) | No |  | Texto de la línea | Copia | — |  |
| cantidad | INTEGER | No |  | Unidades | — | 1 |  |
| monto | INTEGER | No |  | Monto con signo (CLP) | — | — |  |
| aplicado_por | VARCHAR(9) | No |  | Quién la agregó | SISTEMA \| DESPACHO \| PASAJERO \| CONDUCTOR | SISTEMA |  |
| visible_pasajero | BOOLEAN | No |  | Se muestra al pasajero y al conductor | — | true |  |
| motivo | VARCHAR(200) | Sí |  | Motivo del ajuste | Obligatorio si AJUSTE | NULL |  |
| comprobante | VARCHAR(200) | Sí |  | Ruta de la foto del comprobante (DC-100) | JPG, PNG o WebP hasta 5 MB | NULL |  |
| estado | VARCHAR(20) | No |  | Estado | APLICADO \| PENDIENTE_APROBACION \| RECHAZADO; un pendiente bloquea el cierre de caja (DC-98) | APLICADO |  |
| resuelto_por_id | BIGINT | Sí | FK | Quién aprobó o rechazó | → USUARIO.id | NULL |  |
| resuelto_en | TIMESTAMPTZ | Sí |  | Cuándo | UTC | NULL |  |
| motivo_resolucion | VARCHAR(200) | Sí |  | Motivo del rechazo | Obligatorio al rechazar | NULL |  |
| creado_en | TIMESTAMPTZ | No |  | Creación | UTC | now() |  |

## Relaciones

| Origen | Destino | Cardinalidad |
|---|---|---|
| EMPRESA | USUARIO | 1:N |
| EMPRESA | VEHICULO | 1:N |
| EMPRESA | CONVENIO | 1:N |
| EMPRESA | PASAJERO | 1:N |
| EMPRESA | GEOCERCA | 1:N |
| USUARIO | CONDUCTOR | 1:0..1 |
| CONDUCTOR | CONDUCTOR_VEHICULO | 1:N |
| VEHICULO | CONDUCTOR_VEHICULO | 1:N |
| PASAJERO | VIAJE | 1:N |
| CONVENIO | VIAJE | 0..1:N |
| CONDUCTOR | VIAJE | 0..1:N |
| VIAJE | VUELO | 1:0..1 |
| VIAJE | ASIGNACION | 1:N |
| CONDUCTOR | ASIGNACION | 1:N |
| VIAJE | HISTORIAL_ESTADO | 1:N |
| VIAJE | PAGO_VIAJE | 1:0..1 |
| VIAJE | CALIFICACION | 1:0..1 |
| VIAJE | COTIZACION_VIAJE | 1:0..1 |
| COTIZACION_VIAJE | LINEA_COBRO | 1:N |
| GEOCERCA | FILA_AEROPUERTO | 1:N |
| CONDUCTOR | FILA_AEROPUERTO | 1:N |
| CONDUCTOR | POSICION_GPS | 1:N |
| CONDUCTOR | TURNO | 1:N |
| TURNO | VIAJE | 0..1:N |
| TURNO | CIERRE_CAJA | 1:0..1 |
| PASAJERO | MENSAJE_WHATSAPP | 1:N |
| VIAJE | MENSAJE_WHATSAPP | 0..1:N |
| USUARIO | AUDITORIA | 1:N |
