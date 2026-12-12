# 03 · Reservas (`RESERVATIONS`)

**Estado:** Borrador v0.9 (13/12/2026: RES-21, la Sala con el aspecto de la web y tamaño del plano; 12/12/2026: RES-21, nombre corto de la mesa en el plano; 7/12/2026: RES-21, plano sobre una foto del local; RES-20 y el enlace de reservas para Google construidos; 4/12/2026: RES-19 y RES-20, avisos RES-03 a RES-06 y RES-19 construidos) · **Fase:** F3 · **Depende de:** `00-plataforma.md`

## 1. Objetivo

Que un comensal reserve en menos de un minuto desde la web, Instagram o Google, y que el restaurante no vuelva a tener dobles reservas ni confirmaciones perdidas. Es el módulo más delicado: un fallo aquí hace perder al cliente, así que la corrección va por delante de las funcionalidades.

## 2. Alcance MVP

**Incluye:** turnos y capacidad por franja, página pública y widget incrustable, confirmación inmediata o manual, email de confirmación, recordatorio 24 h antes, cancelación por enlace, vista del día para sala, alta manual de reservas telefónicas y walk-ins, lista de espera simple, fichas básicas de cliente, días cerrados, botón "Reservar por WhatsApp" con enlace (RES-18), **email para pedir la reseña en Google al día siguiente (RES-19)** y **confirmación y recordatorio por WhatsApp (RES-20)**, los dos añadidos el 4/12/2026.

**Incluye también:** plano de sala visual con el estado de cada mesa (RES-15), editor del plano (RES-16), mesas juntas para grupos (RES-17) y, como primera versión del plano, **el plano sobre una foto del local (RES-21)**, añadido el 7/12/2026.

**Fuera de alcance MVP:** asignación automática de mesas (la asignación, también de mesas juntas, es manual), tarjeta en garantía y cobro de no-shows, Reserve with Google (el botón de reservar de la ficha de Google con el enlace propio del local sí entra: RES-18), reservar dentro de WhatsApp (bot o formulario de WhatsApp), avisos por WhatsApp al local (RES-04 sigue por email), reservas de eventos o menús especiales con prepago, websockets, app móvil, encuestas post-visita propias (RES-19 solo lleva a Google).

## 3. Modelo de capacidad (MVP)

Disponibilidad **por plazas (cubiertos)**, no por mesas:

- Un **turno** (`Shift`) define días de la semana, hora de inicio de la primera reserva y hora de la última (`lastSeating`), intervalo de huecos (15 o 30 min) y dos límites:
  - `maxCoversPerSlot`: cubiertos máximos que pueden **empezar** en un mismo hueco (controla la entrada en cocina).
  - `maxConcurrentCovers`: cubiertos máximos sentados a la vez (aforo).
- Cada reserva ocupa desde su hora durante `durationMinutes` (por defecto según tamaño del grupo, ver `ReservationSettings`).
- Un hueco está disponible para un grupo de `n` personas si, al sumar `n`:
  1. los cubiertos que empiezan en ese hueco no superan `maxCoversPerSlot`, y
  2. en **todos** los intervalos que cubre la reserva, los cubiertos sentados no superan `maxConcurrentCovers`.
- Cuentan para capacidad las reservas en estado `PENDING`, `CONFIRMED` y `SEATED`.
- La asignación de mesa es **manual y opcional** por el personal, desde la lista o desde el plano (RES-15). Una reserva puede ocupar **una o varias mesas juntas** (RES-17). No afecta a la disponibilidad en el MVP.

## 4. Modelo de datos

```prisma
model ReservationSettings {
  tenantId          String  @id
  venueId           String
  autoConfirm       Boolean @default(true)     // false → entran como PENDING
  minAdvanceMinutes Int     @default(60)       // antelación mínima
  maxAdvanceDays    Int     @default(60)
  maxOnlinePartySize Int    @default(8)        // grupos mayores: "llámanos"
  durationByPartySize Json                     // [{ upTo: 2, minutes: 90 }, { upTo: 6, minutes: 120 }, { upTo: 99, minutes: 150 }]
  cancellationCutoffMinutes Int @default(120)  // hasta cuándo puede cancelar el comensal
  reminderEnabled   Boolean @default(true)
  whatsappEnabled   Boolean @default(false)   // RES-20: ofrecer confirmación y recordatorio por WhatsApp al comensal
  reviewRequestEnabled Boolean @default(false) // RES-19: email de reseña al día siguiente; solo con Venue.googleReviewUrl
  whatsappMessage   String?                    // texto prerrellenado del enlace de RES-18 (≤ 200); vacío = texto por defecto
  policyText        String?                    // "Mantenemos la mesa 15 minutos"
}

model Shift {
  id                 String @id @default(cuid())
  tenantId           String
  venueId            String
  name               String                    // "Comidas", "Cenas"
  daysOfWeek         Int[]                     // 1 = lunes … 7 = domingo
  firstSeating       String                    // "13:00" hora local
  lastSeating        String                    // "15:30"
  slotIntervalMinutes Int @default(15)         // 15 | 30
  maxCoversPerSlot   Int
  maxConcurrentCovers Int
  validFrom          String?                   // "2027-06-01", fecha del local, incluida
  validTo            String?
  active             Boolean @default(true)    // false = en pausa: no ofrece huecos
  position           Int     @default(0)
  deletedAt          DateTime?                 // quitar un turno es borrado lógico; sus reservas se quedan
  @@index([tenantId, venueId])
}

model ClosedDate {                           // ya existe desde PLT-04 (cierres del local entero); F3 añade shiftId
  id        String @id @default(cuid())
  tenantId  String
  venueId   String
  date      String                             // "2026-12-25" en hora local
  shiftId   String?                            // null = todo el día
  reason    String?
  deletedAt DateTime?                          // borrado lógico: por eso no hay índice único
}

model RateLimitHit {                           // RES-14: contador por ventana fija; la IP solo como HMAC
  tenantId    String
  bucket      String                           // "availability" | "reservation"
  keyHash     String
  windowStart DateTime
  count       Int
  @@id([tenantId, bucket, keyHash, windowStart])
}

model Customer {
  id          String @id @default(cuid())
  tenantId    String
  name        String
  phone       String?                          // E.164
  email       String?
  notes       String?                          // notas internas del personal
  dietaryNotes String?                         // alergias declaradas: solo con consentimiento explícito
  dietaryConsentAt DateTime?
  marketingConsentAt DateTime?
  reviewEmailOptOutAt DateTime?               // RES-19: no quiere más emails de reseña de este local
  lastReviewRequestAt DateTime?               // RES-19: como mucho uno cada 90 días
  visitCount  Int @default(0)
  noShowCount Int @default(0)
  createdAt   DateTime @default(now())
  anonymizedAt DateTime?
  @@unique([tenantId, phone])
  @@index([tenantId, email])
}

model Reservation {
  id          String @id @default(cuid())
  tenantId    String
  venueId     String
  code        String                           // 6 caracteres legibles, único por tenant: "K7M2QX"
  customerId  String
  startsAt    DateTime                         // UTC
  durationMinutes Int
  partySize   Int
  status      ReservationStatus                // ver §5
  source      ReservationSource                // WEB | WIDGET | PHONE | WHATSAPP | WALK_IN | STAFF
  customerComment String?                      // lo que escribe el comensal (≤ 500)
  staffNotes  String?
  shiftId     String
  cancelTokenHash String @unique
  confirmedAt DateTime?
  cancelledAt DateTime?
  whatsappOptInAt DateTime?                    // RES-20: el comensal marcó "Avisarme por WhatsApp"
  reviewRequestedAt DateTime?                  // RES-19: email de reseña enviado (uno por reserva)
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  @@unique([tenantId, code])
  @@index([tenantId, venueId, startsAt])
  @@index([tenantId, status])
}

model ReservationTable {                 // mesas asignadas; varias filas = mesas juntas (RES-17)
  tenantId      String
  reservationId String
  tableId       String
  @@id([reservationId, tableId])
  @@index([tenantId, tableId])
}

model ReservationEvent {                       // historial de cambios para auditoría y soporte
  id            String @id @default(cuid())
  tenantId      String
  reservationId String
  type          String                         // "created", "status_changed", "edited"...
  actorUserId   String?                        // null = comensal o sistema
  data          Json?
  createdAt     DateTime @default(now())
  @@index([tenantId, reservationId])
}
```

## 5. Estados

| Estado | Significado | Cuenta en capacidad |
|---|---|---|
| `PENDING` | Pendiente de aprobación (si `autoConfirm = false`) | Sí |
| `CONFIRMED` | Confirmada | Sí |
| `SEATED` | El grupo ha llegado | Sí |
| `COMPLETED` | Mesa liberada | No |
| `NO_SHOW` | No se presentó | No |
| `CANCELLED_BY_CUSTOMER` | Cancelada por el comensal | No |
| `CANCELLED_BY_VENUE` | Cancelada o rechazada por el local | No |
| `WAITLIST` | En lista de espera | No |

Transiciones permitidas: `PENDING → CONFIRMED | CANCELLED_BY_VENUE`; `CONFIRMED → SEATED | NO_SHOW | CANCELLED_*`; `SEATED → COMPLETED`; `WAITLIST → CONFIRMED | CANCELLED_*`. Cualquier otra transición se rechaza con `INVALID_TRANSITION`. Cada cambio crea un `ReservationEvent`.

## 6. Historias de usuario

### RES-01 · Consultar disponibilidad
Como comensal quiero ver qué horas quedan libres para mi grupo.
- Entrada: fecha y número de personas. Salida: huecos disponibles agrupados por turno.
- Respeta `minAdvanceMinutes`, `maxAdvanceDays`, `ClosedDate`, `Shift.validFrom/validTo` y la zona horaria del local (incluido el cambio de hora de octubre y marzo).
- Grupos mayores que `maxOnlinePartySize` → mensaje "Para grupos de más de N personas, llámanos" con el teléfono del local, y el enlace de WhatsApp si el local lo tiene (RES-18).
- La disponibilidad es una lectura sin caché (o con caché ≤ 10 s); nunca se sirve una página estática con huecos.

### RES-02 · Reservar
Como comensal quiero reservar en menos de un minuto.
- Datos: nombre, teléfono (obligatorio, validado a E.164 con prefijo +34 por defecto), email (obligatorio para recibir confirmación), comentario opcional, casilla de privacidad obligatoria. *7/12/2026 (PLT-10):* junto a la casilla, la información básica (quién trata los datos, para qué, cómo ejercer los derechos) y el enlace a la política de privacidad del local, `/r/<slug>/privacidad`. Textos pendientes del abogado.
- Al confirmar se vuelve a comprobar la disponibilidad **dentro de la transacción** (RES-12). Si el hueco se llenó entre medias: mensaje "Esa hora acaba de completarse" + huecos alternativos cercanos.
- Se crea o reutiliza el `Customer` por `(tenantId, phone)`.
- Resultado: pantalla con código de reserva, resumen y "Añadir al calendario" (archivo `.ics`).
- Estado inicial: `CONFIRMED` si `autoConfirm`, si no `PENDING`.

### RES-03 · Email de confirmación
- `OutboxEvent` `reservation.created` en la misma transacción; se envía justo después del commit (`00-plataforma.md` PLT-08, "Envíos sin cron cada minuto").
- Email con: local, fecha y hora local, personas, código, política del local, dirección con enlace a mapa, enlace para cancelar.
- Si es `PENDING`: email "Hemos recibido tu solicitud" y otro al confirmarla o rechazarla.
- Si el local cancela una reserva desde el panel, el comensal recibe "Tu reserva se ha cancelado" (4/12/2026, **a confirmar por Manuel**).
- El evento solo guarda el id de la reserva: los datos se leen al enviarse, y si la reserva ya no está activa el aviso queda `FAILED` sin salir. Las reservas que apunta el personal reciben el email si tienen email.
- La confirmación no va por WhatsApp: solo el recordatorio del día anterior (RES-20, decidido el 4/12/2026).

### RES-04 · Aviso al restaurante
- Cada reserva online genera aviso al local (email; WhatsApp en fase 2) con los datos y enlace al panel.
- Destino: `Venue.email`; si el local no lo tiene, los OWNER del panel. Solo reservas online (`WEB`, `WIDGET`): las que apunta el personal no avisan al local. También avisa cuando el comensal cancela con su enlace (RES-06).
- Las `PENDING` aparecen destacadas en el panel hasta que se aprueban o rechazan.

### RES-05 · Recordatorio
- Se envía un recordatorio con enlace para cancelar. **Propuesta del 22/11/2026, pendiente de confirmar** (ver preguntas abiertas): a una hora fija del día anterior, para todas las reservas `CONFIRMED` del día siguiente, en lugar de 24 h exactas antes.
- Lo dispara el cron diario (`/api/cron/daily`, `00-plataforma.md` PLT-08), que crea un `OutboxEvent` `reservation.reminder` por reserva y los envía; nunca se envían dos recordatorios para la misma reserva. Si la reserva se ha cancelado entre medias, el evento queda `FAILED` sin enviarse.
- No se envía si la reserva se hizo con menos de 24 h de antelación.

### RES-06 · Cancelar desde el enlace
- El enlace (`app.<PLATFORM_DOMAIN>/r/<slug>/cancelar/<token>`) lleva un token que no se puede adivinar: un HMAC del local y el código de la reserva con un secreto del servidor (`RESERVATION_LINK_SECRET` o, si no hay, `BETTER_AUTH_SECRET`). Se guarda solo su hash; así el recordatorio (RES-05) puede volver a poner el enlace sin guardar el token. Abre una página con el resumen y el botón "Cancelar reserva".
- Hasta `cancellationCutoffMinutes` antes: cancela, libera la capacidad y avisa al local. Después: muestra "Llama al restaurante" con el teléfono.
- Un token ya usado o inválido muestra un mensaje claro sin revelar datos.

### RES-07 · Widget incrustable
- Snippet: `<script src="https://app.<PLATFORM_DOMAIN>/embed.js" data-restaurant="<slug>" async></script>` que inserta un iframe a `app.<PLATFORM_DOMAIN>/r/<slug>?embed=1`.
- El iframe ajusta su altura al contenido (`postMessage`) y hereda el color de marca.
- Funciona en la web de la plataforma (`SITE`) y en webs externas del cliente.
- *Hecho el 7/12/2026:* `embed.js` inserta el iframe justo detrás de cada `<script data-restaurant>` (varios por página) y solo acepta la altura que manda su propio iframe desde `app.<PLATFORM_DOMAIN>`. El color de marca va en el snippet (`data-color="#rrggbb"`, opcional) porque la plataforma aún no guarda colores por local (`01-webs.md` §9): pinta el botón principal con tinta o blanco según el contraste, y el contorno de foco solo si se distingue del fondo. Sin JavaScript, el snippet lleva un enlace normal (`<noscript>`). Las reservas entran con `source = WIDGET`. El código está en Ajustes → Reservas → "Reservas dentro de tu web". Solo `/r/*` (y la carta) se dejan embeber: el panel, el superadmin y la entrada mandan `frame-ancestors 'none'`.

### RES-08 · Vista del día (sala)
Como STAFF quiero ver todas las reservas del día y gestionarlas durante el servicio.
- `/panel/reservas`: selector de fecha, lista agrupada por turno y hora, con nombre, personas, estado, comentario y notas.
- Totales por turno: reservas, cubiertos, cubiertos sentados.
- Acciones de un toque: Sentar, Completar, No presentado, Cancelar; asignar mesa opcional.
- Refresco automático cada 20 s y al volver a la pestaña; indicador "Actualizado hace X s". *Hecho el 4/12/2026 con `router.refresh()` de Next, sin TanStack Query: no se refresca mientras se escribe en un formulario.*
- Usable en tablet y móvil.

### RES-09 · Reserva manual y walk-in
- El personal crea reservas telefónicas (`source = PHONE`) o cerradas por chat de WhatsApp (`source = WHATSAPP`, ver RES-18) con los mismos datos; email opcional. El origen se elige en el formulario y por defecto es Teléfono.
- Por defecto se aplican las mismas reglas de capacidad; el OWNER puede forzar una reserva por encima de la capacidad con confirmación explícita ("Forzar") que queda registrada en `ReservationEvent`.
- Walk-in: alta rápida con personas y nombre opcional, directamente `SEATED`. *Hecho el 4/12/2026: a la hora actual, en el turno abierto o el más cercano de ese día; no mira la capacidad (el grupo ya está dentro). Las reservas del personal entran `CONFIRMED` aunque el local confirme a mano y sin el tope de grupo online ni la antelación mínima.*

### RES-10 · Lista de espera
- Si no hay huecos, el comensal puede apuntarse a la lista de espera para un turno (estado `WAITLIST`).
- El personal ve la lista y la convierte en reserva confirmada (envía confirmación) o la descarta.
- Sin avisos automáticos de hueco liberado en el MVP.
- *Hecho el 4/12/2026:* se ofrece bajo cada turno que tenga alguna hora completa (propuesta, **a confirmar por Manuel**; la alternativa es solo cuando no queda ninguna). El comensal elige la hora que prefiere; una vez por teléfono, turno y día. Confirmar desde la sala permite otra hora del mismo turno, pasa por el cerrojo de RES-12 y el OWNER puede forzar como en RES-09. Descartar = `CANCELLED_BY_VENUE`, sin aviso.

### RES-11 · Configurar turnos y reglas
- El OWNER crea turnos, capacidades, duración por tamaño de grupo, antelaciones, días cerrados y textos de política.
- Cambiar la capacidad nunca cancela reservas existentes; si quedan reservas por encima del nuevo límite, se muestra un aviso con cuáles.
- Vista previa de huecos resultantes para un día elegido antes de guardar.

### RES-12 · Sin overbooking (concurrencia)
- La creación de una reserva (online, widget o manual sin "Forzar") ejecuta, en una única transacción:
  1. `pg_advisory_xact_lock` con una clave derivada de `(venueId, fecha local)`;
  2. recálculo de ocupación del día;
  3. inserción si cabe, o resultado `{ ok: false, code: "SLOT_FULL" }`.
- Lo mismo al editar fecha, hora o personas de una reserva y al pasar de `WAITLIST` a `CONFIRMED`.
- **Test obligatorio:** 20 peticiones simultáneas por el último hueco con capacidad para 2 grupos → exactamente 2 creadas, 18 `SLOT_FULL`.

### RES-13 · Fichas de cliente
- Lista de clientes con búsqueda por nombre, teléfono o email; ficha con historial de reservas, visitas, no-shows y notas internas.
- `dietaryNotes` (alergias o intolerancias declaradas) **solo** se guarda si el comensal marca una casilla de consentimiento explícito específica; sin ella, el campo no se muestra ni se guarda. Se trata como dato de salud: no aparece en listados, solo en la ficha y en la reserva del día.
- Anonimizar un cliente (RGPD) sustituye nombre, teléfono, email y notas por valores vacíos y conserva las reservas para estadísticas. *Hecho el 4/12/2026: solo el OWNER; también vacía alergias, consentimientos y los comentarios de sus reservas (texto libre del comensal). La lista solo enseña clientes con teléfono o email: los walk-ins sin datos no salen. Visitas = reservas sentadas; no presentados = `NO_SHOW`.*

### RES-14 · Protección del formulario público
- Rate limit: 10 consultas de disponibilidad/minuto y 5 reservas/hora por IP y tenant.
- Campo trampa oculto; Cloudflare Turnstile activable por tenant si hay abuso. *Hecho el 4/12/2026: límites, campo trampa y tope por teléfono. Turnstile queda para cuando haya abuso: necesita claves de Cloudflare y un script de terceros en la página.*
- Un mismo teléfono no puede tener más de 2 reservas activas para el mismo día en el mismo local (mensaje claro).

### RES-15 · Plano de sala en tiempo de servicio
Como STAFF quiero ver el local dibujado con cada mesa y su estado para saber de un vistazo qué está libre, qué llega y qué está ocupado.
- `/panel/reservas/sala`: plano del local (una pestaña por zona si hay varias) con todas las mesas activas en su posición.
- Estado de cada mesa a la hora seleccionada (por defecto, ahora), calculado con las reservas que tienen mesa asignada (`ReservationTable`):
  - **Ocupada:** una reserva `SEATED`, o `CONFIRMED` cuyo intervalo `[startsAt, startsAt + durationMinutes)` contiene la hora.
  - **Llega pronto:** la próxima reserva `PENDING`/`CONFIRMED` empieza en los próximos 60 minutos.
  - **Libre:** ninguna de las anteriores.
- Selector de hora del día (franjas del turno) para ver cómo estará la sala más tarde.
- Tocar una mesa abre su ficha: reserva actual y siguiente (nombre, hora, personas, notas internas) y acciones de un toque: Sentar, Completar, No presentado, Sentar sin reserva (crea walk-in, RES-09).
- **Asignar mesa:** las reservas del día sin mesa aparecen en una lista lateral; se asignan arrastrándolas a una mesa o tocando reserva y luego mesa (para varias mesas, ver RES-17). Asignar mesas cuya suma de `maxSeats` es menor que `partySize`, o alguna con una reserva que se solapa, pide confirmación (no se bloquea, la sala manda).
- Totales: mesas en uso, personas sentadas y reservas que llegan en la próxima hora.
- Refresco como RES-08 (cada 20 s y al volver a la pestaña).
- Usable en tablet horizontal (uso principal) y en móvil con desplazamiento del plano; mesas de al menos 44 × 44 px en pantalla.
- Accesible: cada mesa es un control con nombre ("Mesa 5, 4 plazas, ocupada, Marta G. 13:00"); la vista de lista de RES-08 sigue disponible como alternativa.
- Mesas sin posición en el plano aparecen en una bandeja "Sin colocar" y siguen funcionando en la lista.

### RES-16 · Editor del plano
Como OWNER quiero dibujar mi local una vez con mis mesas reales.
- `/panel/ajustes/plano`: lienzo con cuadrícula (paso de 10 px, imán activado) por zona.
- Mesas: arrastrar, girar (pasos de 15°), cambiar forma (redonda, cuadrada, rectangular) y tamaño; duplicar; borrar del plano (no borra la mesa, la manda a "Sin colocar").
- Elementos fijos sin reservas: barra, cocina, pared, puerta, columna y texto libre, para que el plano se reconozca.
- Deshacer/rehacer al menos 20 pasos; "Guardar" valida y guarda todo el plano en una transacción; avisar si se sale con cambios sin guardar.
- El plano se guarda en coordenadas lógicas (lienzo de 1000 × 1000 por zona), independientes de la pantalla.
- **Plano sobre una foto del local:** ver RES-21 (confirmado para el MVP el 7/12/2026). Es la primera versión del plano que se construye; el lienzo con cuadrícula, elementos fijos y plantillas de este apartado llega después.
- Plantillas de arranque: "Bar con barra y mesas altas", "Restaurante en sala", "Terraza" (opcional en MVP).
- Solo OWNER; el STAFF ve el plano pero no lo edita.

### RES-21 · Plano sobre una foto del local
Añadida el 7/12/2026 (antes era una propuesta dentro de RES-16, confirmada en el MVP). Como OWNER quiero subir una foto de mi sala y poner mis mesas encima, donde están de verdad; como STAFF quiero ver en esa foto qué mesas están libres u ocupadas en cada turno, sin aprender a leer un dibujo.

**Zonas y foto (Ajustes → Plano, `/panel/ajustes/plano`, solo OWNER):**
- El local tiene una o varias zonas (`FloorZone`: "Sala", "Terraza"). La primera vez se ofrece crear "Sala". Una zona se puede renombrar y borrar; borrarla manda sus mesas a "Sin colocar" (no borra ninguna mesa).
- Cada zona puede llevar una foto: JPEG, PNG o WebP, hasta 4 MB (el navegador la reduce antes de subirla y pasa a JPEG las fotos HEIC del iPhone). Se guarda reducida a 2000 px de lado mayor, en WebP sin metadatos (ni ubicación ni modelo del móvil) y girada según su orientación, en el almacén de imágenes (`FloorZone.photoKey`, `photoWidth`, `photoHeight`; nunca la URL). Cambiar la foto no mueve las mesas y borra la anterior del almacén; "Quitar foto" deja el plano sobre un fondo liso.
- La foto se encaja en el lienzo lógico de 1000 × 1000 sin deformarse: el lado mayor mide 1000 y el lienzo de la zona toma la proporción de la foto. Sin foto, el lienzo es de 1000 × 625 con cuadrícula suave.

**Colocar las mesas (mismo apartado):**
- Las mesas activas (Ajustes → Mesas) sin zona salen en "Sin colocar". Se colocan tocando la mesa y después el sitio de la foto, o arrastrándola. Las ya colocadas se mueven arrastrándolas o, con la mesa elegida, con las flechas del teclado (10 unidades; 50 con Mayúsculas).
- Con una mesa elegida: forma (redonda, cuadrada, rectangular), tamaño (más pequeña / más grande, de 30 a 300 unidades por lado), girar 15° y "Quitar del plano" (vuelve a "Sin colocar"). Cada mesa muestra su nombre y sus plazas.
- **Nombre en el plano (12/12/2026):** cada mesa puede tener un nombre corto opcional para el plano (`Table.floorLabel`, hasta 8 caracteres, en Ajustes → Mesas: "T2", "B1"). El plano y el editor pintan ese nombre si lo hay; si no, el nombre normal. El nombre corto solo cambia el dibujo: el QR, las reservas, la ficha y la lista siguen con el nombre normal (la lista de la sala muestra los dos).
- **El nombre nunca se sale de su mesa:** se escribe en horizontal dentro del ancho que deja la mesa con su forma y su giro; si no cabe, la letra baja hasta un mínimo legible (13 unidades del lienzo) y, si aun así no cabe, se corta con "…". El nombre completo sale al pasar el ratón (título del SVG), en la ficha y en el nombre accesible de la mesa. En el editor, una mesa elegida con el nombre cortado lo avisa y enlaza a editarla para ponerle un nombre corto.
- Deshacer y rehacer (al menos 20 pasos, también con Ctrl+Z / Ctrl+Mayús+Z). Nada se guarda hasta "Guardar plano", que guarda todas las mesas de la zona en una transacción y valida en el servidor: mesas del local y activas, coordenadas dentro del lienzo, giro en múltiplos de 15°. Avisa si se sale con cambios sin guardar.
- Sin JavaScript, la página explica que colocar mesas lo necesita; la lista de mesas por zona y la subida de la foto funcionan igual. Si las fotos están desactivadas en el entorno (una preview sin almacén), el campo de foto no sale y el plano se dibuja sobre fondo liso.
- Accesible: cada mesa es un botón con nombre ("Mesa 5, 4 plazas. Usa las flechas para moverla") y los movimientos se anuncian en una región `aria-live` sin coordenadas.

**Ver la ocupación (Sala, `/panel/sala`, OWNER y STAFF con el módulo):**
- Día (hoy por defecto), turno (el que está en marcha o el siguiente del día) y hora dentro del turno (ahora si cae en él; si no, la primera hora del turno), las horas como botones en fila. Una pestaña por zona.
- **Tamaño del plano (13/12/2026):** al abrir, el plano cabe en el alto que queda en la ventana ("Ajustar"), también en un ordenador al 100 %. "−" y "+" lo cambian en pasos del 20 %, del 60 % al 200 %, y si no cabe se desplaza dentro de su caja. Se recuerda en cada dispositivo. Ninguna mesa se ve por debajo de 44 px: en un móvil estrecho el plano se desplaza a lo ancho en vez de encogerse, y "−" se desactiva. Lo mismo en Ajustes → Plano.
- **Aspecto (13/12/2026):** el plano se dibuja como la demo de reservas de la web comercial: suelo claro con muro oscuro, el nombre de la zona arriba a la izquierda y sillas alrededor de cada mesa según sus plazas. La foto del local no sale por defecto: "Ver la foto del local" la pone de fondo, atenuada (`?foto=1`). En Ajustes → Plano la foto sigue de fondo, porque sirve para calcar.
- Cada mesa colocada se pinta con su estado a esa hora, con las reservas que la tienen asignada (`ReservationTable`), con los colores de la web (libre en blanco, llega pronto en azafrán claro, ocupada en verde botella, reservada con borde discontinuo):
  - **Ocupada:** una reserva `SEATED`, o `CONFIRMED`/`PENDING` cuyo intervalo `[startsAt, startsAt + durationMinutes)` contiene la hora (como RES-15).
  - **Llega pronto:** la próxima reserva `PENDING`/`CONFIRMED` empieza en los próximos 60 minutos.
  - **Reservada en el turno:** tiene una reserva más tarde en ese turno (se ve la hora).
  - **Libre:** ninguna de las anteriores.
  El estado se ve por color **y** por texto (hora o "Libre"), no solo por color.
- Tocar una mesa abre su ficha (a la derecha del plano en tablet y ordenador, debajo en móvil): reservas de esa mesa en el turno (hora, nombre, personas, notas internas) con las acciones de RES-08 (Sentar, Completar, No presentado…).
- "Sin mesa": las reservas del turno sin mesa asignada, con un selector para asignarles una (como en RES-08; mesas juntas, RES-17, después).
- Totales del turno a esa hora: mesas en uso, personas sentadas y reservas que llegan en la próxima hora.
- Se refresca como RES-08 (cada 20 s y al volver a la pestaña). Funciona sin JavaScript: día, turno, hora y mesa van en la dirección (`?dia=&turno=&hora=&mesa=`).
- Debajo del plano, la misma información como lista de mesas (alternativa accesible y lo que mejor se lee en un móvil estrecho, M15). Las mesas sin colocar solo salen en la lista.
- Sin zonas o sin mesas colocadas, la página lo explica y enlaza a Ajustes → Plano (al OWNER).

**Fuera de RES-21 (siguen en RES-15/16/17):** arrastrar una reserva a una mesa, mesas juntas, elementos fijos (barra, cocina), plantillas y cuadrícula con imán.

**Decisión técnica (7/12/2026):** el editor de RES-21 es SVG con React y eventos de puntero, sin Konva: mover, girar en pasos de 15° y cambiar el tamaño con botones no necesita su `Transformer`, y así no entra ninguna dependencia. Konva se reconsidera con el editor completo de RES-16. El almacén de imágenes es el módulo común `modules/media` (Cloudflare R2, el mismo que las fotos de los platos, MENU-03).

### RES-17 · Mesas juntas
Como STAFF quiero juntar mesas para un grupo y que queden reservadas juntas.
- Una reserva puede tener asignadas varias mesas. **Las mesas juntas se reservan juntas:** comparten la misma reserva, el mismo estado y las mismas acciones.
- Asignar: en el plano, "Juntar mesas" permite tocar varias mesas y asignarlas a una reserva; también se pueden añadir o quitar mesas de una reserva desde su ficha.
- Capacidad: la del grupo es la suma de `maxSeats` de sus mesas; si es menor que `partySize`, se pide confirmación (como en RES-15).
- Solapes: si cualquiera de las mesas tiene otra reserva que se solapa en el tiempo, se avisa y se pide confirmación; nunca se reparte una reserva en mesas que el personal no ha elegido.
- Estado: todas las mesas del grupo muestran el estado de la reserva (llega pronto, ocupada, libre) y, en el plano, se dibujan unidas para que se vea que van juntas.
- Acciones: Sentar, Completar, No presentado o Liberar en cualquiera de las mesas se aplica a la reserva y, por tanto, a todas sus mesas a la vez.
- Fuera de la reserva las mesas vuelven a ser independientes: juntar mesas no cambia el plano guardado en RES-16.
- Totales: las personas de una reserva con mesas juntas se cuentan una sola vez; las mesas en uso cuentan cada mesa.

### RES-18 · Reservar por WhatsApp (enlace)
Como comensal que prefiere WhatsApp quiero escribir al local con un toque; como local quiero que esas conversaciones acaben en una reserva del sistema.
- Solo aparece si `Venue.whatsappPhone` tiene valor (E.164 validado). Sin número no se muestra nada.
- El botón abre `https://wa.me/<número sin +>?text=<mensaje>` con el mensaje codificado en URL. Mensaje por defecto: "Hola, quiero reservar mesa en {nombre del local}."; el OWNER lo cambia en `ReservationSettings.whatsappMessage` (≤ 200 caracteres).
- Dónde aparece:
  - Página pública de reservas y widget (RES-07): enlace secundario bajo el formulario, "¿Prefieres WhatsApp?". El formulario sigue siendo la vía principal.
  - Mensaje de grupos grandes (RES-01), junto al teléfono.
  - Web del local (`SITE`): componentes `<ReserveButton />` y `<WhatsAppButton />` de la plantilla de las webs (WEB-12), con los datos de la API pública (WEB-13).
- En Ajustes → Reservas, tarjeta "Tu enlace de reservas" (7/12/2026; antes se pensó en `/panel/reservas`): la URL pública de reservas del local con "Copiar enlace" y un texto sugerido para pegar en la respuesta automática de WhatsApp Business: "Gracias por escribir a {local}. Puedes reservar en un minuto aquí: {enlace}. Si lo prefieres, dinos día, hora y cuántos sois."
- Las reservas que se cierran en el chat las apunta el personal con origen WhatsApp (RES-09). Pasan por las mismas reglas de capacidad (RES-12).
- La conversación ocurre en el WhatsApp del local: no se usa la API de Meta, no hay coste por mensaje y la plataforma no recibe el contenido del chat.
- Analítica: el clic cuenta como `whatsapp_click` (WEB-10).
- **Botón de reservar en la ficha de Google (4/12/2026):** en el alta, Manuel pega la URL pública de reservas del local en el enlace de reservas del Perfil de Empresa de Google. Es un paso del alta, sin código ni integración; Reserve with Google sigue fuera del MVP.
  - **Construido el 7/12/2026:** la tarjeta "Tu enlace de reservas" de Ajustes → Reservas trae los pasos para ponerlo en la ficha (business.google.com o la propia ficha en Google → Reservas → Añadir enlace → guardar; si sale el de otra empresa de reservas, "Establecer enlace preferido"), para que el local lo haga solo o con Manuel en el alta. Los enlaces de la ficha no se pueden poner por la API del Perfil de Empresa: es un paso a mano.
  - Reserve with Google (Actions Center, "Reservations Business Link" o integración completa) exige que Google acepte a Cubierto como proveedor de reservas tras un formulario de interés; se valora cuando haya volumen. Con eso, el enlace saldría solo en la ficha de cada local sin pasos a mano.

### RES-19 · Pedir la reseña en Google al día siguiente
Añadida el 4/12/2026. Como local quiero más reseñas en Google sin pedirlas una a una; como comensal quiero un solo email, fácil de ignorar o de dar de baja.
- Se activa en Ajustes de reservas (`reviewRequestEnabled`) y solo si el local tiene `Venue.googleReviewUrl` (Ajustes → El local; URL `https` de Google, validada). Sin enlace, el interruptor explica dónde conseguirlo.
- El cron diario (`/api/cron/daily`, PLT-08) crea un `OutboxEvent` `reservation.review_request` por cada reserva `COMPLETED` o `SEATED` del día anterior con email, y los envía. Nunca a `NO_SHOW` ni canceladas.
- Uno por reserva (`reviewRequestedAt`) y como mucho uno cada 90 días por cliente (`Customer.lastReviewRequestAt`), para no cansar a los habituales. Las dos fechas se marcan al crear el evento, en la misma transacción, así un cron repetido no manda otro.
- Email corto: "Gracias por venir a {local}", botón "Dejar mi opinión en Google" y enlace "No quiero recibir más emails como este" (`reviewEmailOptOutAt`, sin pedir login). El enlace (`/r/<slug>/baja-resenas/<token>`, firmado por local y cliente) abre una página con un botón que da de baja: abrir el enlace no basta, porque los antivirus del correo abren los enlaces solos.
- **Sin filtrar opiniones:** el mismo email a todos, sin preguntar antes si le gustó para mandar a Google solo a los contentos (lo prohíben las normas de Google sobre reseñas).
- **Base legal propuesta (4/12/2026):** art. 21.2 de la LSSI (relación previa por la reserva) e interés legítimo, con aviso en el formulario de reserva, casilla "No quiero recibir el email para dejar mi opinión" (`Customer.reviewEmailOptOutAt`) y baja en cada email. Textos de ejemplo en el borrador legal (https://claude.ai/artifact/MsbK4V4WkJwwk2GzZuaFZM). **Antes de activarlo en producción**, el abogado valida los textos (§9).
- Así lo hace Qamarero: email o SMS tras la visita, directo a Google y sin filtrar por valoración, incluido en sus planes.
- Coste: el envío de Resend, ya contratado.

### RES-20 · Confirmación y recordatorio por WhatsApp
Añadida el 4/12/2026 (antes era fase 2). Como comensal quiero el recordatorio donde lo leo; como local quiero menos mesas vacías.
- **Qué se envía (decidido el 4/12/2026):** solo el **recordatorio** del día anterior va por WhatsApp; la confirmación sale por email y en la pantalla de la reserva (RES-02, RES-03). Así cada reserva gasta un mensaje y no dos.
- **Quién envía:** un único número de WhatsApp de Cubierto, verificado en Meta (WhatsApp Business Platform, Cloud API), con una plantilla de categoría *utility* aprobada: `reserva_recordatorio`, que siempre nombra al local, la fecha, la hora, las personas y el enlace para cancelar (RES-06). Los locales no conectan su número (eso es la fase 3 de §9).
- **Consentimiento:** si el local tiene `whatsappEnabled`, el formulario público muestra una casilla **sin marcar**: "Recordármelo también por WhatsApp" (Meta exige que el comensal lo pida). Marcada, se guarda `whatsappOptInAt`. El email de RES-03 y RES-05 sale siempre; WhatsApp va además, no en su lugar.
- **Cómo sale:** el cron diario, al crear los recordatorios (RES-05), crea además un `OutboxEvent` `whatsapp.template`; el envío llama a n8n (`N8N_WEBHOOK_URL`, firmado con HMAC) y n8n llama a la API de Meta. El estado (enviado, entregado, fallido) vuelve por `/api/webhooks/n8n`, registrado en `ProcessedWebhook`. Si WhatsApp falla, no se reintenta por email: el email ya salió.
- **Construido el 7/12/2026** (contrato con n8n en `anexos/n8n-whatsapp.md`): interruptor "Ofrecer el recordatorio también por WhatsApp" en Ajustes → Reservas → Avisos con el contador "N de 300" del mes; va con el recordatorio por email (si se apaga ese, tampoco sale el WhatsApp). La casilla sale en el paso 2 del formulario público y en la lista de espera solo si el local lo ofrece, el canal está listo y queda cupo; si llega marcada a un local que no lo ofrece, no se guarda. El cron crea un evento por reserva con id fijo (`wa_reminder_<id>`), sin el teléfono en el evento, y nunca pasa del cupo (primero las reservas hechas antes). El cupo cuenta los eventos `whatsapp.template` pendientes o enviados del mes del local. Al enviar, se comprueba otra vez que la reserva sigue confirmada, por venir y con permiso. El estado vuelve firmado a `/api/webhooks/n8n` y queda en el historial de la reserva (`ReservationEvent` `whatsapp_<estado>`); un fallo avisa a Sentry con el código de Meta. **Mientras n8n no esté configurado en producción, el interruptor sale desactivado con "Aún no disponible" y no se crea ningún mensaje.**
- **Respuestas al número de Cubierto:** respuesta automática de n8n: "Este número solo envía avisos. Para cambiar tu reserva usa el enlace del mensaje o llama al local." Sin guardar el contenido.
- **Límite y coste:** cada mensaje de plantilla *utility* cuesta en España unos 2 céntimos (tarifa de Meta, **a confirmar** antes de activar). Se cuentan por local y mes; el panel enseña "N avisos por WhatsApp este mes". **Cupo decidido el 4/12/2026: 300 recordatorios al mes incluidos en el módulo de reservas**, sin coste por mensaje para el local (unos 6 € de coste como máximo para Cubierto sobre 44 €). Frente a CoverManager, que cobra 0,15 € por SMS aparte, y Qamarero, que fija los SMS en su propuesta comercial, se vende como "recordatorio por WhatsApp incluido". Al llegar al cupo, deja de ofrecerse la casilla hasta el mes siguiente y el email sigue.
- **Datos:** el teléfono del comensal se envía a Meta como encargado del tratamiento; se añade a la política de privacidad del local y al registro de encargados, con revisión legal antes del piloto.
- **Requisitos previos (Manuel):** VPS con n8n, verificación de Cubierto como empresa en Meta, un número nuevo dedicado a los avisos y la aprobación de la plantilla `reserva_recordatorio` (solo una desde que la confirmación no va por WhatsApp).
- Accesibilidad: el nombre del enlace es "Reservar por WhatsApp (abre WhatsApp)".

**Decisión técnica:** el editor (RES-16) usa **Konva** con `react-konva` (arrastrar, girar y redimensionar con su `Transformer`, eventos táctiles incluidos), cargado solo en esa ruta con `next/dynamic` y `ssr: false`. La vista de servicio (RES-15) se dibuja en **SVG con React**, sin Konva: es solo lectura más toques, pesa menos, se ve nítida a cualquier tamaño y cada mesa es un elemento accesible. Antes de instalar, comprobar que la versión de `react-konva` admite la versión de React del proyecto (react-konva 19.x pide React ≥ 19.3).

## 7. Requisitos no funcionales específicos

- Cálculo de disponibilidad de un día < 200 ms con 200 reservas en BD para ese local.
- Todas las fechas se guardan en UTC y se convierten con `Venue.timezone`; tests que cubran los dos cambios de hora anuales.
- Ningún email ni WhatsApp se envía dentro de la transacción de reserva (solo outbox).
- Los datos de comensales son del restaurante; la plataforma los trata como encargada del tratamiento.

## 8. Tests clave

- RES-15: con una reserva `CONFIRMED` de 14:00 a 16:00 en la mesa 7, a las 13:30 sale "llega pronto", a las 15:00 "ocupada" y a las 16:00 "libre"; el STAFF del tenant B no ve el plano ni las mesas del tenant A.
- RES-17: una reserva de 8 personas en las mesas 9 y 10 (4 plazas cada una) pone ambas en "ocupada" a su hora; liberar la 10 libera también la 9; otra reserva que se solapa en la 9 pide confirmación; los totales cuentan 8 personas, no 16.
- RES-16: guardar un plano con dos mesas en la misma etiqueta falla sin guardar nada; una mesa borrada del plano sigue existiendo en "Sin colocar".
- RES-21: una foto de 4000 × 3000 se guarda a 2000 × 1500 sin metadatos y el lienzo de la zona mide 1000 × 750; guardar una mesa de otro local, inactiva, fuera del lienzo o girada 10° falla sin guardar nada; borrar una zona deja sus mesas en "Sin colocar"; con una reserva `CONFIRMED` de 21:00 (120 min) en la mesa 4, a las 20:30 sale "llega pronto", a las 21:30 "ocupada", a las 19:30 "reservada" (con su hora) y a las 23:00 "libre"; el STAFF del tenant B no ve las zonas, la foto ni las mesas del tenant A.

- RES-01: un turno de 13:00 a 15:30 con huecos de 15 min ofrece 11 horas; un `ClosedDate` lo elimina; el domingo 25 de octubre de 2026 (cambio de hora) calcula bien los huecos.
- RES-02/12: concurrencia (ver RES-12); hueco lleno entre consulta y reserva → `SLOT_FULL` con alternativas.
- RES-05: una reserva no recibe dos recordatorios aunque el cron se ejecute dos veces en la ventana.
- RES-18: sin `whatsappPhone` el enlace no se pinta; un nombre de local con acentos y "&" se codifica bien en `text`; una reserva manual con origen WhatsApp respeta la capacidad y aparece con ese origen en la lista.
- RES-19: una reserva `NO_SHOW` no recibe el email; un cliente con email de reseña hace 30 días no recibe otro; con `reviewEmailOptOutAt` no se envía; sin `googleReviewUrl` no se puede activar.
- RES-20: sin la casilla marcada no se crea ningún `whatsapp.template`; una reserva genera como mucho un mensaje de WhatsApp; con el cupo agotado la casilla no se pinta y el email sale igual; el estado que llega dos veces de n8n se procesa una sola vez.
- RES-06: cancelar después del límite → rechazado; token de otra reserva o de otro tenant → no revela datos.
- Aislamiento: el STAFF del tenant A no puede leer ni modificar reservas del tenant B ni conociendo su `id`.

## 9. Preguntas abiertas

- [ ] ¿Quién dibuja el plano en el alta: el cliente con el editor o tú durante la instalación? (Propuesta: tú, en la visita, y el cliente solo retoca.)
- [x] ~~¿Combinar mesas entra en esta fase?~~ Decidido el 13/11/2026: sí, las mesas juntas se reservan juntas (RES-17).
- [ ] ¿Guardamos combinaciones habituales en el editor (por ejemplo "9 + 10") para juntarlas de un toque, o se juntan siempre a mano?

- [ ] Recordatorio: ¿siempre 24 h antes o a una hora fija del día anterior? Propuesta (22/11/2026): a hora fija del día anterior, con el cron diario, para no depender de un cron cada pocos minutos (`00-plataforma.md` PLT-08). Si se quiere 24 h exactas: Vercel Schedules de una sola vez por reserva. **Construido así el 4/12/2026** (cron a las 8:00 UTC); cambiarlo es solo la hora del cron.
- [ ] ¿Avisar al comensal cuando el local cancela su reserva desde el panel? Construido el 4/12/2026 con un email "Tu reserva se ha cancelado"; pendiente de que Manuel lo confirme.
- [ ] ¿Confirmación manual (`autoConfirm = false`) por defecto en algún tipo de local?
- [x] ~~¿WhatsApp en el MVP?~~ Decidido el 16/11/2026: solo el enlace "Reservar por WhatsApp" (RES-18), sin API ni coste.
- [x] ~~Fase 2, avisos por WhatsApp: ¿API directa de Meta o proveedor?~~ Decidido el 4/12/2026: entran en el MVP (RES-20), con la Cloud API de Meta a través de n8n y un número de Cubierto.
- [x] ~~RES-20: cupo y qué mensajes~~ Decidido el 4/12/2026: solo el recordatorio, 300 al mes incluidos; por encima, solo email.
- [ ] RES-19: validar con el abogado el borrador legal (art. 21.2 LSSI e interés legítimo, casilla para oponerse y baja en cada email): https://claude.ai/artifact/MsbK4V4WkJwwk2GzZuaFZM
- [ ] Fase 3, reservar dentro de WhatsApp (formulario en el chat conectado a RES-12): requiere conectar el número de cada local a la API (coexistencia con la app de WhatsApp Business) y verificar la empresa en Meta. Decidir cuando lo pidan varios locales.
- [ ] ¿Se piden alergias en el formulario público o solo las anota el personal? (Implica consentimiento explícito y tratamiento de datos de salud.)
- [ ] Revisión legal del tratamiento de datos de comensales antes del piloto.
