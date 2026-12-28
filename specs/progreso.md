# Progreso de la plataforma

**Última actualización:** 15/12/2026 (PLT-09: entrar en el panel de un local desde el superadmin)

Qué está construido, fase a fase, qué hace cada pieza y qué decisiones se han tomado por el camino. Se actualiza en cada PR que añada o cambie funcionalidad (CLAUDE.md §9).

> Este archivo cuenta **lo que ya existe**. Lo que hay que construir y cómo debe comportarse está en las specs (`modulos/`); las decisiones con su fecha, en `00-necesidades.md` §7. Si algo de aquí contradice una spec, manda la spec y se corrige este archivo.

## Estado general

| Fase | Contenido | Estado |
|---|---|---|
| **F0** Fundaciones | Monorepo, base de datos, entrada, alta de locales, panel, datos del local, mesas, equipo, base de IA, CI y Sentry | ✅ Hecha (faltan pasos de configuración, abajo) |
| **F2** Carta QR | `MENU-*` y, al final, la página mínima del local (WEB-16) | ✅ Hecha (8/12/2026: página mínima del local, WEB-16) |
| **F3** Reservas | `RES-*`, empezando por RES-12 | 🟡 En curso: núcleo hecho (turnos, disponibilidad, reservar sin overbooking) |
| **Antes del piloto** | Stripe, RGPD, superadmin completo, panel instalable | 🟡 En curso: cobro mínimo con Stripe hecho |
| **F1** Webs | "Mi web" con visitas, plantilla, API pública | ⏳ Pendiente |
| **F5** | Aislamiento, copias, monitorización | ⏳ Pendiente |

Orden de construcción cambiado el 26/11/2026: después de F0 van la carta y las reservas; las webs de los locales se montan por fuera y quedan para el final (`01-contexto.md` §7).

---

## F0 · Fundaciones

### Hecho

#### 1. Monorepo y proyecto (21/11/2026)
- pnpm + Turborepo con `apps/platform` (Next.js 15.5, React 19.3, TypeScript estricto, Tailwind 4) y `packages/db`.
- Specs, diseño y `CLAUDE.md` en el repositorio. Skill `modern-web-guidance` para todo el frontend.
- Commits: `73fd5af`, `fa866f1`, `a943f7f`, `9ddfbc8`.

#### 2. Reglas de los slugs y resolución por dominio · PLT-01, 00-plataforma §5 (21/11/2026)
- Slugs de 3 a 40 caracteres `[a-z0-9-]`, sin guion al principio ni al final, y una lista de reservados que solo se amplía (`app`, `admin`, `api`, `www`, `panel`, `c`, `r`…). Sugerencia de slug desde el nombre ("Bar La Plaza Ñ" → `bar-la-plaza-n`).
- Función pura que decide qué servir según host y ruta: panel, superadmin, carta y reservas públicas, API pública, web mínima del local, redirección del panel o 404.
- Código: `modules/tenancy/domain/slug.ts`, `request-context.ts`. Commit `91e986d`.

#### 3. Base de datos y aislamiento entre locales · PLT §7 y §9 (PR #1, 21/11/2026)
- Prisma 7 con el adaptador `pg`, PostgreSQL en Neon (Fráncfort). Esquema completo del núcleo: `Tenant`, `User`, `Membership`, `Invitation`, `Venue`, `Table`, `FloorZone`, `TenantModule`, `Subscription`, `Domain`, `OutboxEvent`, `AuditLog`, `ProcessedWebhook`.
- **Dos barreras de aislamiento:** `getTenantDb(tenantId)` añade el `tenantId` a toda consulta y la ejecuta con el rol `cubierto_app` y `app.tenant_id` (RLS de PostgreSQL). `getSystemDb()` solo para tablas de plataforma, superadmin y procesos que recorren todos los locales.
- Tests de aislamiento (el local A no ve, cambia ni crea nada del B) y de cobertura de RLS (toda tabla con `tenantId` tiene política).
- Seed: dos locales de demo (Casa Brezo con los tres módulos, El Arco solo con carta) y un superadmin.
- Commits: `1f0fa32`, `67bc1f7`.

#### 4. Entrada al panel con enlace por email · PLT-02 (PR #2 y PR #3, 21–23/11/2026)
- Better Auth con el plugin `magic-link` (en lugar de Auth.js). Enlace de 15 minutos y un solo uso; del token solo se guarda el hash. Sin registro abierto: solo entran usuarios invitados o el superadmin.
- Pantalla "Entra en tu panel" y "Revisa tu correo" (vistas D5 y M10), accesible y usable sin JavaScript. La respuesta es la misma exista o no el email; como mucho un enlace por minuto al mismo email.
- **Envío directo, sin outbox ni cron:** hasta 3 intentos seguidos si el fallo es pasajero (red, 429, 5xx) con la misma clave de idempotencia; si no sale, se avisa y se puede pedir otro al momento. En local, el email sale por la consola.
- Commits: `5b4bc6f`, `cc5c1d4`, `946897e`, `508c6a5`.

#### 5. Outbox de notificaciones · PLT-08 (PR #3, 23/11/2026)
- Los efectos externos se guardan como `OutboxEvent` en la misma transacción que el cambio de datos y se envían justo después del commit (`dispatchOutboxEvent`, desde `after()`). Lo que falla queda para un barrido (`processDueOutboxEvents`) con reintentos de 1, 5, 15 y 60 minutos; tras 5 fallos, `FAILED`.
- Cada proceso reserva el evento antes de enviarlo: nunca se manda dos veces. Al enviarse, del evento se borra lo sensible (los enlaces).
- Cada tipo de evento registra cómo se entrega en `outbox-handlers.ts`. Hoy: `invitation.created`.
- `/api/cron/outbox` existe, protegido con `CRON_SECRET`, pero **no está programado**: ningún envío depende de un cron frecuente (ver Decisiones).

#### 6. Alta de un local e invitación · PLT-01, PLT-02, PLT-11 (PR #4, 23/11/2026)
- **Middleware:** `<slug>.cubierto.site/panel` redirige al panel (302, `noindex`); hosts y rutas que no son de la plataforma dan una 404 genérica que no dice si el local existe; las URL de Vercel de las previews se sirven como `app.`.
- **Superadmin (`/admin`):** lista de locales con sus módulos y el estado de la invitación del responsable, con "Reenviar invitación". Solo para usuarios con `isSuperadmin`; el resto ve una 404. Botón "Salir" en la cabecera.
- **Dar de alta un local (`/admin/locales/nuevo`):** nombre, slug (sugerido y validado), email del responsable, módulos iniciales y motivo. En una transacción: local, establecimiento vacío, módulos, invitación, evento de email y registro en auditoría.
- **Invitación:** caduca a los 7 días; abrirla no cambia nada (los antivirus del correo abren los enlaces) y se acepta con "Aceptar y entrar", que crea el usuario y su membresía y abre la sesión sin otro email. Caducada → "Enviarme otra invitación". Ya usada → "Entrar en el panel".
- Commits: `7febc13`, `d678d6a`.

#### 7. Panel del local y local activo · PLT-02 (PR #5, 25/11/2026)
- **Local activo en la sesión** (`Session.activeTenantId`), comprobado en cada petición contra las membresías del usuario: si le quitan el acceso o alguien cambia el valor, se ignora. Con un local se entra directo; con varios, se elige en `/panel/elegir-local` y se cambia desde el panel. El superadmin sin locales va a `/admin`.
- **Marco del panel** (vistas D6 y M11): en ordenador, barra lateral con el local, el menú, quién eres y "Salir"; en móvil, cabecera y barra inferior con Hoy, hasta tres apartados y "Más". Apartado actual marcado con `aria-current`; enlace "Saltar al contenido".
- **Menú según módulos y papel:** Reservas, Sala y Clientes con `RESERVATIONS`; Carta con `MENU`; Web y Mensajes con `SITE`; Ajustes solo para `OWNER`. Un apartado de un módulo que el local no tiene ofrece activarlo.
- Las pantallas de cada apartado están vacías por ahora ("en preparación").
- Commit: `13f2a06`.

#### 8. Datos, horario y cierres del local · PLT-04 (26/11/2026, PR pendiente)
- **Ajustes → El local** (`/panel/ajustes/local`), solo para el responsable.
- Datos: nombre, dirección, localidad, código postal, teléfono y WhatsApp (guardados en formato internacional, `+34` si no llevan prefijo) y email. Se ven al momento en la barra lateral.
- Horario: de 0 a 4 franjas por día, sin solapes; admite cierres de madrugada (20:00–02:00). Un día sin franjas sale como cerrado.
- Cierres: un día o un periodo de hasta 62 días, con motivo opcional; agrupados en la lista ("del 12 al 26 de enero"); nunca en el pasado; quitar es un borrado lógico.
- Tabla nueva `ClosedDate` con RLS; en F3 se añade el cierre de un solo turno.
- Commit: `8722a4c`.

#### 9. Mesas y QR · PLT-05 (26/11/2026, PR pendiente)
- **Ajustes → Mesas** (`/panel/ajustes/mesas`), solo para el responsable.
- Alta y edición: nombre o número (único en el local), zona opcional y plazas mínimas y máximas. Lista en orden natural, con las desactivadas al final.
- Las mesas no se borran: se desactivan y se reactivan.
- Cada mesa tiene un token de QR aleatorio (128 bits). "Regenerar QR" pide confirmación y avisa de que el QR impreso dejará de llevar a esa mesa (seguirá abriendo la carta). La lista enseña los primeros caracteres del token para ver que ha cambiado.
- Las imágenes de los QR y el PDF para imprimir llegan con la carta (MENU-08).

#### 10. Equipo · PLT-03 (27/11/2026, PR pendiente)
- **Ajustes → Equipo** (`/panel/ajustes/equipo`, vista D19), solo para el responsable.
- Lista del equipo con papel, qué puede hacer cada papel y último acceso; invitaciones pendientes con "Reenviar" y "Cancelar invitación".
- Invitar por email como responsable o personal; avisa si ya está en el equipo o si ya tiene una invitación pendiente.
- Cambiar papel ("Pasar a personal" / "Pasar a responsable") y quitar el acceso con confirmación. Nadie se cambia ni se quita a sí mismo, y siempre queda al menos un responsable, también si dos lo intentan a la vez.
- Quitar el acceso no borra nada: la persona deja de entrar al momento y una invitación nueva la recupera. Cancelar una invitación invalida su enlace.
- Todo queda en la auditoría.
- Migración `20261127000000_team` (`Membership.deletedAt`, `Invitation.revokedAt`).
- **Por qué se mantiene (27/11, decisión de Manuel):** no era algo con lo que contara al principio, pero ya está hecho y probado. Sirve para que el personal entre con su propio email sin usar el correo ni la sesión del dueño (que da acceso a ajustes y plan), para quitar el acceso a quien deja el local y para saber quién hizo cada cosa. No es imprescindible: un bar pequeño donde el dueño lo lleva todo puede no usarlo nunca. Si sobra, se puede ocultar la pestaña "Equipo" hasta que un cliente lo pida.

#### 11. Base del servicio de IA · AI-01 a AI-05 y AI-08 (27/11/2026, PR pendiente)
Pieza interna, sin pantallas para el local todavía. La usará primero la traducción de la carta (MENU-07, F2).
- **`packages/ai`**: el único sitio con SDKs de proveedores (Vercel AI SDK 7 y `@ai-sdk/anthropic`). `runTask()` pide la salida estructurada y la valida con Zod; si no vale, la repite una vez (`AI_INVALID_OUTPUT`). Ante 429 o 5xx reintenta una vez y, si hay respaldo configurado, prueba el respaldo una vez. Tiempo máximo de 30 s por llamada.
- **Modelo por nivel desde el entorno** (`AI_MODEL_FAST`, `_STANDARD`, `_ADVANCED`): Haiku 5.5, Sonnet 5.5 y Opus 5.5 por defecto. Sin `ANTHROPIC_API_KEY`, todo devuelve `AI_DISABLED` sin romper nada.
- **Proveedor simulado (`mock`)** en tests, CI y previews de Vercel, siempre; en local también con `AI_PROVIDER=mock`. Pasa por el mismo camino que el real, con coste 0.
- **Precios** (`packages/ai/src/pricing.ts`) en dólares por millón de tokens, pasados a euros con un cambio fijo de 0,90 (algo alto a propósito). Revisar si cambian las tarifas.
- **Tareas registradas** en `modules/ai/tasks/`: `menu.translate` v1 (traduce textos de la carta a en/fr/de/it/pt, conserva los nombres marcados y comprueba que devuelve las mismas claves) con 6 casos en `evals.json`, y `system.ping` para "Probar conexión".
- **`runAiTask`**: antes de llamar comprueba IA activada para el local, tarea no desactivada, presupuesto del mes (2 € por defecto, mes en hora de Madrid), tope global y 20 llamadas por minuto. Cada llamada, también las fallidas, queda en `AiUsage` con tokens, modelo, coste y latencia, sin el texto (AI-07).
- **Tope global** `AI_GLOBAL_BUDGET_EUR`: aviso por email al superadmin al 80 % y al 100 % (una vez al mes cada uno, por la outbox); al 100 % se cortan las tareas no esenciales.
- **Trabajos en segundo plano** (`enqueueAiJob`, `processAiJob`, `processDueAiJobs`): la misma clave no duplica el trabajo; 3 intentos con espera de 1 y 5 minutos ante fallos pasajeros; un trabajo que se quedó a medias se recupera al caducar su reserva. Barrido en `/api/cron/ai-jobs` (con `CRON_SECRET`, sin programar todavía).
- **Superadmin → IA** (`/admin/ia`): modelo y respaldo de cada nivel, "Probar conexión" por nivel y gasto del mes frente al tope.
- **`pnpm ai:eval <tarea>`** ejecuta los evals contra el modelo real, a mano y nunca en CI. Una regla de ESLint impide importar SDKs de IA fuera de `packages/ai`.
- Migración `20261128000000_ai` (`AiSettings`, `AiUsage`, `AiJob`, con RLS).
- **Falta para usarla con clientes:** cómo ve el local su consumo (AI-03, pregunta abierta), el panel completo del superadmin (AI-09) y revisar las condiciones de datos de Anthropic antes de activarla en producción (AI-07).

#### 12. CI, migraciones automáticas y Sentry (27/11/2026, PR pendiente)
- **CI** (`.github/workflows/ci.yml`): en cada PR y en cada push a `main`, instala, migra desde cero un PostgreSQL 17 desechable del propio job y pasa lint, tipos, tests (con el proveedor de IA simulado) y build. Sin secretos ni Neon: dos PRs no chocan y la rama `test` de Neon ya no hace falta en CI.
- **Migraciones automáticas en producción**: el build de producción de Vercel ejecuta `scripts/migrate-production.mjs` antes de `next build`. Si una migración falla, falla el build y no se publica código que dependa de ella. En previews, local y CI no migra nada. Necesita `DATABASE_URL_UNPOOLED` (conexión directa) en producción. `VERCEL_ENV` entra en la caché de turbo para que un build de preview no se reutilice como de producción.
- **Sentry** (`@sentry/nextjs`): errores del navegador (incluida la pantalla de error general, ahora en español), del servidor, de las Server Actions y del middleware, con el local activo como etiqueta `tenantId`. Avisa también cuando un envío del outbox falla del todo (PLT-08) y cuando un trabajo de IA falla por algo que no sea falta de presupuesto.
- **Sin datos personales en Sentry**: sin usuario, cookies, cabeceras, cuerpos de las peticiones, valores de la query ni prompts de IA, y el token de las invitaciones se borra de las URLs. Sin trazas de rendimiento ni grabación de sesiones. Sin DSN no se envía nada (local y tests).

### Falta configurar (Manuel)
- **Sentry**: crear la cuenta y el proyecto, y poner en Vercel `SENTRY_DSN` y `NEXT_PUBLIC_SENTRY_DSN` (opcional: `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` para ver el código original en los errores).
- **GitHub**: proteger `main` para que un PR no se pueda fusionar si la CI falla.
- **Stripe** (antes de cobrar): crear la cuenta (modo prueba ya sirve para las previews), poner `STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET` en Vercel, ejecutar `pnpm stripe:seed`, crear el endpoint del webhook (`/api/webhooks/stripe` con los eventos de BILL-08), activar tarjeta y SEPA en Payment methods y poner nombre, NIF y dirección de facturación en la cuenta. Con las condiciones del abogado publicadas, su URL en Stripe y `STRIPE_REQUIRE_TERMS=true`.
- **Vercel**: comprobar que producción tiene `DATABASE_URL_UNPOOLED`, y que las previews no usan la base de producción cuando exista la rama `dev`/por PR de Neon.

---

## F2 · Carta QR · en curso

Dirección pública decidida el 28/11/2026: `app.cubierto.site/c/<local>`.

### Hecho

#### 1. Editor de la carta · MENU-02, MENU-03, MENU-05, MENU-06 (28/11/2026, PR pendiente)
- **Carta** en el panel (`/panel/carta`, vista D11), solo para el responsable. El personal va a su pantalla de agotados (MENU-04).
- **Varias cartas por local** como pestañas ("Carta", "Menú del día", "Bebidas"…): crear, ajustes, publicar / dejar de publicar, duplicar (con secciones y platos, sin publicar), ordenar y eliminar con confirmación.
- **Menú del día**: precio cerrado y horario (hasta 3 franjas de días y horas en la hora del local).
- **Secciones** con nombre y nota ("Elige uno"): añadir, editar, ordenar y quitar (con sus platos).
- **Platos** en la ficha de la derecha: nombre, hasta 4 precios con etiqueta (copa / botella), nota de precio, descripción, los 14 alérgenos, trazas, etiquetas (vegetariano, vegano, picante, de la casa, nuevo) y "Agotado hoy". Precio escrito como en España ("9,5", "1.250,00") y guardado en céntimos. Sin alérgenos marcados hay que confirmarlo.
- **Agotado / Disponible** con un toque desde la lista, y "Subir / Bajar" en todo (teclado y lector de pantalla).
- Todo borrado es lógico. Al guardar se invalida la caché `tenant:<id>:menu` para la carta pública.
- Migración `20261128100000_menu` (`Menu`, `MenuSection`, `MenuItem`, `MenuSettings`, con RLS).
- De paso: el SDK de Sentry del navegador se descarga aparte y solo si hay DSN (la primera carga baja de ~180 a ~145 kB en el panel).

#### 2. Carta pública · MENU-01, MENU-05, MENU-06 (28/11/2026, PR pendiente)
- **`app.cubierto.site/c/<local>`** (vistas M3, M4 y D2): lo que se abre con el QR, sin sesión ni cookies. Solo cartas publicadas, de locales activos y con el módulo de carta; si no, la 404 de siempre.
- **Navegación por secciones** fija arriba en el móvil y a la izquierda en el ordenador; platos a dos columnas en pantallas anchas.
- **Buscador** (sin tildes ni mayúsculas) y **filtro "Sin…"** de los 14 alérgenos: oculta los platos que los llevan o pueden llevar trazas y dice cuántos ha ocultado. Funciona también sin JavaScript (formulario GET) y la dirección guarda los filtros.
- **Cada plato**: precio o precios con etiqueta, nota de precio, "Agotado hoy" tachado (no se oculta), descripción, alérgenos con su nombre, trazas y etiquetas. Pie con el aviso de alérgenos, el texto propio del local e "IVA incluido".
- **Horario (MENU-06)**: lo disponible ahora, arriba; el resto, plegado en "Otras cartas" con su horario. El menú del día sale como tarjeta con su precio y los suplementos.
- **Mesa del QR**: "Mesa 7" si el token es de una mesa activa del local; cualquier otro token, carta sin mesa y sin error.
- **Rápida**: la carta se guarda en caché hasta que el panel la cambia (`tenant:<id>:menu`).
- **Imagen al compartir** el enlace (WhatsApp, redes), con el nombre del local. La carta se puede indexar en buscadores.
- En el editor, botón **"Ver como cliente"**.

#### 3. Agotados en servicio · MENU-04 (29/11/2026, PR pendiente)
- **`/panel/carta/servicio`** para el personal y el responsable (el personal entra aquí al tocar "Carta"; el responsable, con el botón "Agotados en servicio" del editor). Pensada para el móvil durante el servicio.
- **Un interruptor por plato**, agrupado por carta y sección (las publicadas primero): un toque y se guarda, y se ve al momento. La carta pública lo muestra como "Agotado hoy" en cuanto se guarda (se invalida su caché).
- **Contador** de platos agotados, **buscador** por nombre y **"Reponer todo"** con confirmación, que vuelve a dejar disponible todo lo agotado y dice cuántos platos ha repuesto.
- Funciona sin JavaScript (cada plato con su botón "Guardar" y la búsqueda como formulario GET) y, al volver a la pantalla, pide los datos de nuevo por si otra persona ha marcado algo.
- Sin migración nueva.

#### 4. Códigos QR · MENU-08 (4/12/2026, PR pendiente)
- **Carta → Códigos QR** (`/panel/carta/qr`, vista D13), solo para el responsable: el QR general y uno por mesa activa, cada uno con su vista previa y descarga en PNG y SVG.
- **"Descargar PDF para imprimir"**: hojas A4 con cuatro tarjetas A6 (nombre del local, "Escanea para ver la carta", QR, mesa y dirección corta). **"Descargar todas las imágenes"**: ZIP con todos en PNG y SVG.
- En Ajustes → Mesas, el aviso "llegan con la carta" pasa a enlazar a los QR.
- Dependencias nuevas: `qrcode` (dibujo del QR y PNG), `@react-pdf/renderer` (PDF, también para la carta en papel de MENU-10) y `@fontsource/bricolage-grotesque` (Bricolage en archivos estáticos: react-pdf no lee la fuente variable). El ZIP se escribe a mano (sin compresión, con `zlib.crc32`).
- Sin migración nueva.

#### 5. Carta en papel · MENU-10 (4/12/2026, PR pendiente)
- En el editor de cada carta publicada, **"Imprimir carta" en A4 o A5**: PDF con secciones, platos, precios con IVA, alérgenos y trazas, el aviso de alérgenos, el QR general con "También en tu móvil" y la fecha de impresión al pie.
- Mismos datos que la carta del QR: un precio cambiado sale igual en el siguiente PDF.
- Tras cambiar precios, aviso "Has cambiado precios: imprime la carta en papel actualizada" con los enlaces para imprimir.
- Sin migración nueva ni dependencias nuevas (usa las de MENU-08).

#### 6. Crear la carta desde una foto o un PDF · MENU-11 (4/12/2026, PR pendiente)
- **"Crear desde foto o PDF"** en las pestañas de la carta y en la pantalla vacía de un local sin cartas (`/panel/carta/importar`), solo para el responsable.
- Hasta 8 fotos o un PDF de hasta 10 páginas (4 MB en total). Con JavaScript, las fotos se reducen en el móvil a 2.000 px antes de subirlas; sin él, se suben tal cual.
- **Las fotos no se guardan:** viven en la memoria de la función mientras se leen (`after()`) y se descartan. `MenuImport` guarda solo estado, progreso y cartas creadas; si la función muere, a los 10 minutos cuenta como fallida.
- **Tarea de IA `menu.import` v1** (Sonnet 5.5, 90 s por llamada): una llamada por foto o por cada 2 páginas del PDF, 3 a la vez. Primera tarea con archivos: `packages/ai` acepta imágenes y PDF en el prompt (`AiFile`) y un tiempo máximo por tarea. Fuera del presupuesto mensual del local (`tenantBudget: false`), dentro del tope global. 6 evals con cartas inventadas en `fixtures/`.
- **Juntar las partes:** una página sin títulos continúa la última carta y sección; la misma carta o sección en otra foto se junta (sin tildes ni mayúsculas). Los precios pasan por el validador del editor; lo ilegible ("S/M", "consultar") queda como nota.
- **Resultado:** cartas nuevas sin publicar y cada plato `needsReview`. Alérgenos **solo sugeridos** (`suggestedAllergens`): la ficha los enseña con "Marcar estos" y nunca se guardan solos. Guardar la ficha revisa el plato; una carta con platos sin revisar no se publica y el editor dice cuántos quedan y lleva al primero.
- Pantalla de progreso con `<progress>` que se recarga sola cada 3 s (también sin JavaScript); los fallos dicen qué hacer ("Volver a subir" o "Crearla a mano"). Como mucho 5 importaciones al día por local.
- Migración `20261204120000_menu_import` (`MenuItem.needsReview`, `MenuItem.suggestedAllergens`, `MenuImport` con RLS). Límite del cuerpo de las Server Actions a 4,5 MB.
- **Falta para usarla con clientes:** `ANTHROPIC_API_KEY` en producción, pasar `pnpm ai:eval menu.import` contra el modelo real y revisar las condiciones de datos de Anthropic (AI-07).

#### 7. Fotos de los platos · MENU-03 (7/12/2026, ola 3, PR pendiente)
- **Pieza común de fotos** (`modules/media`, también para la foto del plano de RES-16): sharp abre la foto, la gira según la cámara, la recorta si hace falta, la reduce y la guarda en WebP **sin metadatos** (ni EXIF ni ubicación) en Cloudflare R2, firmada con `aws4fetch`. En la base de datos va la clave (`t/<local>/<tipo>/<id>.webp`), nunca la URL; una clave de otro local no se sirve. En `pnpm dev` sin claves se guardan en `public/media-local/`; en tests, en memoria; en una preview sin claves de R2, las fotos se desactivan y la ficha lo dice.
- **En la ficha del plato:** "Foto del plato" con la actual y "Quitar la foto". Se recorta en 4:3 a 1.200 px y se guarda otra de 480 px para el móvil. Con JavaScript la foto se reduce en el móvil antes de subirla (y una HEIC del iPhone pasa a JPEG); sin él se sube tal cual, hasta 4 MB. Si falta otro campo, la foto ya subida no se pierde.
- **En la carta pública:** miniatura a la izquierda del plato (480 px, con ancho y alto para que no salte la página), las tres primeras al momento y el resto al acercarse. En el editor, miniatura en cada fila.
- Duplicar una carta comparte las fotos; por eso cambiar o quitar una foto no la borra de R2 (las fotos sin uso se limpiarán más adelante).
- Dependencias nuevas: `sharp` (ya la usaba Next por dentro) y `aws4fetch` (2 kB, sin dependencias, en lugar del SDK de AWS).

#### 8. Traducción de la carta · MENU-07 (7/12/2026, ola 3, PR pendiente)
- **Pestaña "Idiomas"** (`/panel/carta/idiomas`, vista D12, solo responsable): marcar inglés, francés, alemán, italiano o portugués y ver por idioma cuántos textos hay revisados, por revisar, desactualizados o sin traducir.
- **"Traducir con IA"** encola la tarea `menu.translate` v1 (ya existía) en trabajos de 40 textos (AI-05) y solo con lo que falta o ha cambiado: lo revisado y al día no se vuelve a pagar. Pulsar dos veces no duplica el trabajo. Cuenta en el presupuesto mensual de IA del local; sin presupuesto, la pantalla lo explica y deja traducir a mano.
- **Revisar lado a lado** (`/panel/carta/idiomas/<idioma>`): español a la izquierda y la traducción a la derecha, una carta por formulario, con el estado de cada texto. Mientras la IA traduce, progreso que se recarga solo cada 3 s. "Guardar y publicar" marca la carta como revisada (`REVIEWED`); un nombre vacío sigue en español. Se puede traducir a mano sin IA.
- **"No traducir el nombre"** en la ficha del plato (`MenuItem.keepName`) para nombres propios ("Pulpo a feira").
- **Desactualizada:** al cambiar en español el nombre, la descripción, la nota de precio o "no traducir el nombre", la traducción pasa a `STALE` (huella `sourceHash`) y la carta pública vuelve al español en ese texto hasta revisarla.
- **Carta pública:** selector de idioma (con el nombre de cada idioma en su idioma) cuando hay algo revisado; sin elegir, el idioma del navegador si está publicado, si no español; `?lang=` en la dirección y `hreflang` para buscadores. Los textos fijos de la página, el horario de las cartas y los **nombres oficiales de los 14 alérgenos** van en cada idioma desde un diccionario fijo, nunca desde la IA. Si queda algún plato sin traducir, la página lo avisa.
- El cron diario barre ahora los trabajos de IA pendientes (AI-05); lo normal es que terminen solos con `after()` o al abrir la pantalla de progreso. Sin cron cada minuto (PLT-08).
- Migración `20261207000000_ola3` (la trae el hilo del plano, RES-16): `MenuItem.imageKey`, `MenuItem.keepName` y `Translation` con RLS.
- **Falta para usarla con clientes:** `ANTHROPIC_API_KEY` en producción y pasar `pnpm ai:eval menu.translate` contra el modelo real.

#### Página mínima del local · WEB-16 (ola 4, rama `feat/web-16-pagina-minima`, 8/12/2026)
- **`<slug>.cubierto.site`** (en local, `casa-brezo.localhost:3000`): si el local no tiene web publicada, una página con nombre, dirección, botones (Reservar mesa, Ver la carta, Reservar por WhatsApp y Llamar, según sus módulos y sus datos), horario agrupado por días ("Martes a jueves · 13:00–16:00"), "Dónde estamos" con enlace a Google Maps y "Acceso del equipo" (PLT-11). Lleva JSON-LD `Restaurant` y se indexa: es el enlace para la ficha de Google. La acción principal es reservar; sin reservas, la carta; sin ninguna, llamar.
- **Web publicada:** con la ficha de la web en `LIVE`, dominio y el módulo `SITE` en uso, redirección permanente a `https://<dominio>/`. **Es un 308, no un 301:** Next.js solo da 307/308 desde una página y Google los trata igual que 301/302. En pausa, en construcción o sin `SITE`, vuelve la página mínima.
- Solo la raíz del subdominio: el resto de rutas da la 404 genérica y `/panel` sigue redirigiendo al panel (PLT-11). El middleware reescribe la raíz a la ruta interna `/sitio-local/<slug>`, que desde `app.` da 404 (el slug sale del host, nunca del navegador).
- **Superadmin:** tarjeta "Web del local" en la ficha (`/admin/locales/<id>`): adónde lleva hoy el subdominio, dominio de la web y estado (En construcción, Publicada, En pausa). Publicada exige dominio; el dominio se normaliza (sin `https://` ni rutas), no puede ser de `cubierto.site` ni de otro local, y el cambio queda en `AuditLog` (`website.update`). `liveAt` se fija la primera vez que se publica (WEB-17 paso 5).
- **Caché:** el local del slug, 5 minutos; sus datos, con la etiqueta `tenant:<id>:site`, que se invalida al guardar los datos o el horario del local y la ficha de la web.
- Modelo `Website` (01-webs §5) solo con lo que usa WEB-16: `primaryDomain`, `status`, `liveAt`. Repositorio, proyecto de Vercel, Deploy Hook y Umami llegan con WEB-14 y WEB-17. Migración `20261208000000_ola4`, que trae también `PendingModuleChange` para las bajas de módulos (BILL-06, hilo del cobro).
- Código: `modules/sites/`, `app/(sites)/sitio-local/[slug]`, `middleware.ts`.

## F3 · Reservas · pendiente
RES-12 (sin overbooking) primero; después reservar desde la web y el widget, emails, cancelación por enlace, vista del día, plano de sala, clientes, lista de espera y WhatsApp. Aquí llegan el barrido del outbox desde el panel, el cron diario y los recordatorios, el email de reseña (RES-19) y la confirmación y el recordatorio por WhatsApp (RES-20, necesita el VPS con n8n).

#### Sala del día, reserva manual, lista de espera y fichas · RES-08, RES-09, RES-10, RES-13 (4/12/2026, PR pendiente)
- **Reservas** (`/panel/reservas`, OWNER y STAFF): selector de día (anterior, hoy, siguiente o una fecha), reservas agrupadas por turno y hora con nombre, personas, estado, origen, teléfono, visitas y no presentados, comentario, notas y alergias (solo con consentimiento). Totales por turno: reservas, cubiertos y cubiertos sentados (los que ya han llegado: sentados y completados).
- **Acciones de un toque:** Confirmar (pendientes), Sentar, Completar, No presentado y Cancelar (pide confirmación). Cada cambio comprueba la transición de §5, deja un `ReservationEvent` con quién lo hizo y suma visitas o no presentados en la ficha. Dos toques a la vez cambian la reserva una sola vez. "Mesa y notas": asignar una mesa activa (opcional, sustituye la que hubiera) y notas internas.
- **Se actualiza sola** cada 20 s y al volver a la pestaña ("Actualizado hace X s" y botón "Actualizar"), salvo mientras se escribe en un formulario. Las pendientes salen destacadas y con un aviso arriba.
- **Nueva reserva** (RES-09): día, hora, personas, nombre, teléfono, email opcional, origen Teléfono o WhatsApp y notas. Entra confirmada, sin el tope de grupo online ni la antelación mínima, con las mismas reglas de capacidad (cerrojo de RES-12). Si no cabe, horas libres cerca; el OWNER puede "Forzar y guardar" y queda `forced: true` en el evento.
- **Entra sin reserva** (walk-in, solo el día de hoy): personas y nombre opcional; queda sentada a la hora actual, en el turno abierto o el más cercano. No mira la capacidad (ya están dentro) y no sale en Clientes si no tiene teléfono ni email.
- **Lista de espera** (RES-10): en la página pública, bajo cada turno con alguna hora completa, "¿No hay hora que te venga bien? Apúntate a la lista de espera". El comensal elige la hora que prefiere y deja sus datos; no ocupa plazas. Una vez por teléfono, turno y día. En la sala, "Confirmar reserva" a esa hora u otra del turno (vuelve a mirar la capacidad con el cerrojo; el OWNER puede forzar) o "Descartar".
- **Clientes** (`/panel/clientes`, RES-13): búsqueda por nombre, teléfono (también con espacios o a trozos) o email, sin datos de salud. Ficha con contacto, visitas, no presentados, alergias (solo con consentimiento), notas internas e historial de reservas. "Anonimizar cliente", solo OWNER: borra nombre, teléfono, email, notas, alergias y los comentarios de sus reservas, y conserva las reservas.
- **Avisos al comensal:** confirmar una pendiente o una de la lista de espera, rechazarla o cancelar una confirmada devuelve qué aviso toca (`confirmed`, `rejected`, `cancelled`). Se guarda en el outbox dentro de la misma transacción (ver "Avisos de reservas", abajo).
- Sin migración nueva ni dependencias nuevas. 25 tests nuevos (incluido aislamiento entre locales y 10 confirmaciones a la vez desde la lista de espera por el último hueco).

#### Plano sobre una foto del local · RES-21 (7/12/2026, rama `feat/res-16-plano-foto`)
- **Ajustes → Plano** (`/panel/ajustes/plano`, solo OWNER con reservas): zonas del local ("Sala", "Terraza"; hasta 10, nombre único), crear, renombrar y borrar (borrado lógico con `FloorZone.deletedAt`; sus mesas pasan a "Sin colocar", ninguna se borra).
- **Foto de cada zona:** el navegador la reduce y pasa una HEIC a JPEG (`shrinkImage`); el servidor la gira, la deja en 2000 px de lado mayor y la guarda en WebP sin metadatos con el módulo común `modules/media` (R2 en producción, disco en `pnpm dev`, memoria en tests). En la base va la clave (`photoKey`) con su ancho y alto. Cambiarla no mueve las mesas y borra la anterior del almacén. Sin almacén (una preview sin claves de R2) el campo no sale y el plano va sobre cuadrícula.
- **Colocar mesas:** editor en SVG con eventos de puntero, sin Konva ni dependencias nuevas. Tocar una mesa de "Sin colocar" y luego la foto (o "Ponerla en el centro"), arrastrar, flechas del teclado (10 o 50 unidades), forma, más pequeña / más grande, girar 15° y "Quitar del plano". Deshacer y rehacer (50 pasos, Ctrl+Z), aviso al salir con cambios y "Guardar plano" en una transacción que valida mesas del local y activas, giro en múltiplos de 15° y centros dentro del lienzo de la zona (1000 de lado mayor, en la proporción de la foto; 1000 × 625 sin foto).
- **Sala** (`/panel/sala`, OWNER y STAFF): día, turno y hora (por defecto el turno en marcha y la hora actual redondeada a su hueco), pestaña por zona, foto atenuada y cada mesa con su estado por color y texto: ocupada, llega pronto (60 min), reservada más tarde en el turno o libre. Tocar una mesa abre su ficha con las reservas del turno y las acciones de la sala; "Sin mesa" asigna mesa a las reservas del turno que no la tienen; totales y lista de mesas debajo (lo que mejor se lee en el móvil). Funciona sin JavaScript (todo va en la dirección) y se refresca como la vista del día.
- **Migración común de la ola 3** (`20261207000000_ola3`): `FloorZone.photoKey` y `deletedAt` (`photoUrl` queda sin uso hasta una migración que la quite), y para la carta `MenuItem.imageKey`, `MenuItem.keepName` y la tabla `Translation` con RLS.
- 16 tests nuevos (estados por hora, turno por defecto, foto de 4000 × 3000 a 2000 × 1500 sin metadatos, guardado que no deja nada a medias, borrar zona y aislamiento entre locales).
- Código: `modules/venue/{domain,application}/floor.ts`, `venue/floor-actions.ts`, `venue/ui/{floor-editor,zone-photo-form}.tsx`, `modules/reservations/{domain/floor-status,application/floor-view,ui/floor-plan}`, `app/(panel)/panel/(shell)/{sala,ajustes/plano}`.
- **12/12/2026 · nombres largos en el plano** (rama `feat/res-21-nombre-plano`): campo opcional "Nombre en el plano" en Ajustes → Mesas (`Table.floorLabel`, hasta 8 caracteres, migración `20261212000000_table_floor_label`, solo un añadido). El plano y el editor pintan ese nombre si lo hay. Además, cualquier nombre se ajusta a su mesa (`fitTableLabel`): primero baja la letra hasta 13 unidades y, si aun así no cabe, se corta con "…"; el nombre completo sale al pasar el ratón, en la ficha, en la lista de la sala y en lo que lee un lector de pantalla. En el editor, una mesa con el nombre cortado avisa y enlaza a editar la mesa. 8 tests nuevos.
- **13/12/2026 · la Sala con el aspecto de la web y tamaño del plano** (rama `feat/res-21-aspecto-sala`, fase 1 del plan "Plan del plano: cocina, barra y todas las zonas"): la Sala se dibuja como la demo de reservas de cubierto.site (`FloorPlanDemo.astro` de la web): suelo claro con muro, sillas alrededor de cada mesa según sus plazas (`chairSpots`, también en el editor), libre en blanco con borde fino, llega pronto en azafrán claro y ocupada en verde botella. La foto del local deja de ser el fondo por defecto y pasa a "Ver la foto del local" (`?foto=1`); en Ajustes → Plano sigue saliendo para calcar. Horas del turno en botones (enlaces, sin JavaScript) y ficha de la mesa, totales y "Sin mesa" en una columna a la derecha en ordenador. Tamaño del plano (`FloorZoom`, Sala y editor): "Ajustar" lo hace caber en el alto que queda en la ventana (sin JavaScript, un cálculo con `dvh`), "−" y "+" en pasos del 20 % (60 % a 200 %) con desplazamiento dentro de su caja, recordado por dispositivo en `localStorage` (solo preferencia de pantalla); ninguna mesa baja de 44 px: en un móvil estrecho el plano se desplaza en vez de encogerse. Sin migración ni dependencias. 7 tests nuevos.

#### Avisos de reservas · RES-03 a RES-06, RES-19, PLT-08 (4/12/2026, rama `feat/res-03-avisos`)
- **Al reservar (RES-03, RES-04):** el evento `reservation.created` sale justo después del commit (`after()`). Email al comensal ("Reserva confirmada" o "Hemos recibido tu solicitud") con fecha, hora, personas, código, política, dirección con mapa y enlace para cancelar; aviso al local solo de las reservas online (web y widget), al email del local o, si no tiene, a los OWNER, con los datos del comensal y el enlace al panel.
- **Cambios desde la sala:** `changeReservationStatus` y `confirmFromWaitlist` guardan el aviso (`confirmed`, `rejected`, `cancelled`) con `enqueueReservationNotice` en la transacción del cambio, y las acciones lo envían con `after()`. Las reservas por teléfono o WhatsApp mandan la confirmación si tienen email; los walk-ins y la lista de espera, nada hasta confirmarse.
- **Cancelar con el enlace (RES-06):** `app.<dominio>/r/<slug>/cancelar/<token>`. Hasta el límite del local cancela, libera la capacidad y avisa al comensal y al local; después, "Llama al restaurante". Un token usado, inventado o de otro local muestra "Este enlace ya no sirve" sin datos.
- **Cron diario (PLT-08):** `/api/cron/daily`, programado en `vercel.json` a las 8:00 UTC. Crea los recordatorios de mañana (RES-05) y los emails de reseña de ayer (RES-19), pasa a `SUSPENDED` los módulos con 14 días de impago (BILL-09) y barre el outbox. Repetirlo no duplica: el recordatorio tiene un id fijo por reserva y la reseña marca `reviewRequestedAt` y `lastReviewRequestAt` en la misma transacción.
- **Barrido oportunista:** el panel y la página pública de reservas barren 5 eventos con `after()`, como mucho una vez por minuto por instancia.
- **Email de reseña (RES-19):** "Enlace para dejar reseña en Google" en Ajustes → El local (solo `https` de Google) e interruptor en Ajustes → Reservas → Avisos, que sin enlace no se puede marcar. El formulario de reserva muestra el aviso y la casilla "No quiero recibir el email para dejar mi opinión". Baja sin login en `/r/<slug>/baja-resenas/<token>` con un botón. Textos del borrador legal, **pendientes del abogado**: el interruptor sale apagado.
- **Sin cambios de esquema:** las columnas ya estaban en la migración de reservas.
- Código: `modules/reservations/domain/notices.ts`, `application/{notices,cancel,daily,review}.ts`, `notifications/application/handlers/reservations.ts`, `notifications/domain/templates/reservation-emails.ts`, `app/api/cron/daily`.

#### Recordatorio por WhatsApp y enlace para Google · RES-20, RES-18 (7/12/2026, rama `feat/res-20-whatsapp`)
- **Interruptor (RES-20):** Ajustes → Reservas → Avisos, "Ofrecer el recordatorio también por WhatsApp", con "Este mes: N de 300". Va con el recordatorio por email: si ese está apagado, tampoco sale el WhatsApp. Sin `N8N_WEBHOOK_URL` y `N8N_WEBHOOK_SECRET` en producción sale desactivado ("Aún no disponible"); en local y en tests el canal manda a la consola.
- **Casilla del comensal:** "Recordármelo también por WhatsApp", sin marcar, en el paso 2 y en la lista de espera, solo si el local lo ofrece y le queda cupo. Marcada, se guarda `whatsappOptInAt` (si el local no lo ofrece, no se guarda aunque llegue). Tras reservar: "El día antes te lo recordaremos también por WhatsApp".
- **Envío:** el cron diario crea, junto a los recordatorios por email, un `whatsapp.template` por reserva de mañana con la casilla (id fijo `wa_reminder_<id>`, sin teléfono en el evento), hasta el cupo del mes. El outbox lo pasa a n8n firmado con HMAC y con el id del evento como clave de idempotencia; al enviar se comprueba que la reserva sigue confirmada. Un 4xx de n8n no se reintenta; un 5xx o un fallo de red, sí.
- **Estados:** `/api/webhooks/n8n` (firma y hora de menos de 5 minutos) apunta `sent`, `delivered`, `read` o `failed` en el historial de la reserva (`ReservationEvent` `whatsapp_<estado>`), una vez por estado (`ProcessedWebhook`). Un fallo avisa a Sentry con el código de Meta.
- **Cupo:** se cuentan los `whatsapp.template` pendientes o enviados del mes del local (los que no salieron no cuentan). Con 300, la casilla deja de salir hasta el mes siguiente y el cron no crea más.
- **Contrato con n8n, plantilla para Meta y pasos de montaje:** `anexos/n8n-whatsapp.md`.
- **Tu enlace de reservas (RES-18):** tarjeta al principio de Ajustes → Reservas con la URL pública, "Copiar enlace", los pasos para ponerla en la ficha de Google (botón de reservar en la búsqueda y en Maps) y el texto para la respuesta automática de WhatsApp Business con su botón de copiar. Reserve with Google sigue fuera: exige que Google acepte a Cubierto como proveedor.
- **Sin cambios de esquema** (las columnas estaban en la migración de reservas) ni dependencias nuevas. 20 tests nuevos (incluido aislamiento del cupo entre locales).
- Código: `modules/reservations/{domain,application}/whatsapp.ts`, `notifications/domain/whatsapp.ts`, `notifications/infra/whatsapp-sender.ts`, `notifications/application/handlers/whatsapp.ts`, `app/api/webhooks/n8n`, `ui/forms/copy-button.tsx`.

#### Widget de reservas para la web del local · RES-07 (7/12/2026, rama `feat/plt-10-rgpd`)
- **`app.<dominio>/embed.js`:** por cada `<script data-restaurant="<slug>">` de la página mete un iframe a `/r/<slug>?embed=1` justo detrás (varios por página). La página embebida manda su altura con `postMessage` en cada cambio (`ResizeObserver`) y el script solo la acepta si viene de la plataforma y de su propio iframe (entre 320 y 6000 px). ES5, sin dependencias, cacheado una hora.
- **Color de marca:** `data-color="#rrggbb"` en el snippet (opcional). Pinta el botón principal con texto en tinta o blanco según el contraste; el contorno de foco solo toma el color si se ve sobre el fondo. Va en la dirección del iframe (`color=`) y se arrastra en cada paso, como `embed=1`.
- **Dentro del iframe:** sin `min-h-dvh`, WhatsApp se abre en otra pestaña y las reservas entran con `source = WIDGET` (ya estaba).
- **Ajustes → Reservas → "Reservas dentro de tu web":** el código con un `<noscript>` que enlaza a la página de reservas y "Copiar código".
- **Clickjacking:** `/panel`, `/admin`, `/entrar` e `/invitacion` mandan `frame-ancestors 'none'` y `X-Frame-Options: DENY`; reservas y carta se pueden embeber.
- Código: `modules/reservations/domain/widget.ts`, `ui/embed-resizer.tsx`, `app/embed.js/route.ts`. 6 tests.

## Antes del piloto · en curso

### Hecho

#### Cobro con Stripe, mínimo · BILL-01, 02, 03, 07, 08, 09, 10, PLT-09 y BILL-12 en parte (rama `feat/bill-01-stripe`, 5/12/2026)
Todo en modo de prueba de Stripe. Pasar a real depende de Manuel: cuenta, gestor y textos legales.
- **Catálogo (BILL-01):** `pnpm stripe:seed` crea o pone al día productos, precios por `lookup_key`, el tipo IVA 21 % exclusivo, el cupón `pilot_10` y la configuración del portal. Idempotente; con clave real se niega salvo `--live`. El código nunca guarda ids de precio: los busca por `lookup_key` (`modules/billing/domain/catalog.ts`).
- **Alta con pago (BILL-02, BILL-03):** el alta de un local tiene "Cómo se activan los módulos": con pago por Stripe, piloto con pago o sin pago (cortesía, con motivo, como antes). Con pago no se crea ningún módulo: se crea el cliente de Stripe (razón social y NIF opcionales, NIF validado) y un Checkout en modo suscripción con las cuotas, el alta como pago único, IVA, tarjeta y SEPA, en español, que caduca a las 24 h. El enlace va en el email de invitación y en el panel ("Completa el pago para activar tu plan"); si caducó, el panel o el superadmin generan otro con lo mismo (`BillingCheckout`). Pack y piloto llevan 30 días sin cuota; el piloto, el cupón del 10 %.
- **Webhook (BILL-08):** `POST /api/webhooks/stripe` verifica la firma (inválida → 400 y Sentry), lee de Stripe el estado actual de lo que toca (no se fía del orden) y, en una transacción del local, registra el `event.id` en `ProcessedWebhook` (`claimWebhookEvent`), copia la suscripción y las facturas y deja los módulos como dice 05-pagos §5. Los emails (bienvenida, cobro fallido, aviso al superadmin) van por el outbox y salen después del commit.
- **Impagos (BILL-09):** `invoice.payment_failed` → `PAST_DUE` con fecha y aviso en el panel con "Pagar ahora" (factura de Stripe); `runBillingDailyTasks` pasa a `SUSPENDED` a los 14 días y avisa al superadmin; al pagar, vuelve a `ACTIVE`. Se llama desde el cron diario (`/api/cron/daily`), antes del barrido del outbox.
- **Panel (BILL-07, BILL-10):** Ajustes → Plan y factura: plan, cuota con y sin IVA, descuento del piloto, próximo cobro, fecha de fin si hay baja, forma de pago, datos fiscales, "Gestionar pago y facturas" (portal de Stripe) y lista de facturas con su PDF. Solo el responsable.
- **Superadmin (PLT-09 y BILL-12, mínimo):** columna "Pago" y "Necesita tu atención" en la lista de locales; ficha del local (`/admin/locales/<id>`) con plan, cuota, cupón, última factura, enlace al cliente en Stripe, enlace de pago pendiente y "Generar otro enlace", y por módulo "Suspender", "Activar sin pago" o "Volver al estado del pago", con motivo y registro en auditoría.
- Código: `modules/billing/`, `app/api/webhooks/stripe`, `app/(panel)/panel/(shell)/ajustes/plan`, `app/(admin)/admin/locales/[tenantId]`. Migración `20261206000000_billing`.

#### Panel instalable · PLT-12 (ola 4, rama `feat/web-16-pagina-minima`, 8/12/2026)
- `app.cubierto.site/manifest.webmanifest`: "Cubierto", `start_url` `/panel`, `display: standalone`, colores de marca e iconos de `public/brand` (192, 512, SVG y uno `maskable`). Solo lo enlazan la entrada y el panel: la carta, las reservas y la página del local no ofrecen instalar el panel (por eso es una ruta y no `app/manifest.ts`, que Next enlazaría en todas las páginas).
- Al abrirla instalada: sin sesión, la entrada; con sesión, "Hoy" del local activo (lo que ya hacía `/panel`).
- **Sin conexión:** `public/sw.js` (se registra en producción y previews, no en `pnpm dev`) solo atiende navegaciones: va a la red y, si falla, enseña `public/sin-conexion.html` ("Sin conexión", Reintentar, se recarga sola al volver la red). No guarda páginas ni datos; si se cambia, subir `VERSION`.

#### Hoy, la portada del panel · PLT-13, fase 1 (rama `feat/plt-13-hoy`, 14/12/2026)
- `/panel` deja de decir "en preparación": cabecera con el horario del día y "Nueva reserva" / "Entra sin reserva"; una tarjeta por turno con cubiertos, hora punta frente al aforo (`maxConcurrentCovers`) y barra, llegados, sin mesa y lista de espera; "Llegan en la próxima hora" con "Sentar"; "Pendiente de ti" con las reservas por confirmar de hoy en adelante; "Agotado hoy" con "Reponer"; "Tu carta" con lo que ve ahora el comensal, lo publicado fuera de horario y los borradores.
- Cada módulo pone sus bloques: `modules/reservations/{domain,application,ui}/today*` y `modules/menu/{domain,application,ui}/today*`; la página los junta según los módulos del local. Sin consultas nuevas a otras tablas ni migración.
- Decisiones (preguntas abiertas del plan de Hoy, 12/12): el personal ve y confirma las reservas por confirmar; "llegan pronto" es la próxima hora (y hasta 30 min de retraso); el gasto de IA no sale en Hoy; nada de datos de la semana (para un apartado de estadísticas).
- Hasta las 6:00 sigue el servicio de la víspera (`serviceDate`). Las acciones de reservas y de la carta revalidan también `/panel`.
- 12 tests nuevos (dominio, integración con BD y aislamiento entre locales).
- Siguiente: fase 2 (avisos de la carta y del cobro en "Pendiente de ti") y fase 3 ("Primeros pasos").

#### Entrar en el panel de un local · PLT-09, impersonación (rama `feat/plt-09-entrar-como`, 15/12/2026)
- Ficha del local en el superadmin: "Entrar en su panel" con motivo obligatorio y la lista de las últimas entradas. Abre el panel del local como su responsable, en **solo lectura**; "Permitir cambios" pide marcar una casilla de confirmación. Aviso fijo arriba del panel con la hora de fin, "Salir de su panel" y "Volver a solo lectura". Dura 60 minutos.
- Solo lectura en un único punto: `requireTenant` (por el que pasan todas las Server Actions del panel) mira si la petición está en la fase de acción y, si la entrada es de solo lectura, vuelve a la página con `?solo-lectura=1` sin ejecutar nada. La fase se lee del almacén de la petición de Next (`identity/infra/request-phase.ts`), porque tras una acción Next pinta la página de destino con las mismas cabeceras; si una versión de Next lo cambia, se decide por las cabeceras (más estricto).
- Auditoría: `impersonation.start`, `write_enabled`, `write_disabled`, `action` (página, sin datos) y `end` con la causa.
- Migración `20261215000000_impersonation`: cuatro columnas nuevas en `Session` (solo añadidos). Sin dependencias nuevas.
- 11 tests nuevos (reglas, integración con BD, aislamiento entre locales y entre sesiones). Probado en el navegador con y sin JavaScript: el cambio bloqueado no llega a la base de datos; con cambios permitidos, sí, y queda registrado.
- Código: `modules/identity/{domain,application}/impersonation*`, `identity/impersonation-actions.ts`, `identity/ui/impersonation-admin-card.tsx`, `ui/panel/impersonation-banner.tsx`, `i18n/es-soporte.ts`.
- Falta de PLT-09: la búsqueda en la lista de locales. Pregunta abierta: avisar al local cuando entra el superadmin (00-plataforma §10).

#### RGPD de comensales y usuarios · PLT-10 (7/12/2026, rama `feat/plt-10-rgpd`)
Los textos legales son un borrador **pendiente del abogado**; lo que falta va entre corchetes y se ve así en la página.
- **Superadmin → RGPD** (`/admin/rgpd`): buscar por email o teléfono en todos los locales (por Server Action: el dato no va en la dirección). Por comensal, "Descargar datos" (JSON) y "Anonimizar" con referencia de la petición obligatoria; por usuario del panel, "Descargar datos". Lista de locales dados de baja con la fecha en que se anonimizan o se anonimizaron.
- **Auditoría** sin emails ni teléfonos: `gdpr.customer_exported`, `gdpr.user_exported`, `customer.anonymized` (también al anonimizar desde la ficha del local, RES-13) y `gdpr.tenant_anonymized`.
- **Locales dados de baja:** todos los módulos en `CANCELED` y 90 días desde el último cambio → el cron diario anonimiza comensales, comentarios y notas de las reservas, emails de las invitaciones y su rastro en auditoría y outbox. Una vez por baja.
- **Comensal:** información básica junto a la casilla de privacidad del formulario y política del local en `/r/<slug>/privacidad` (no indexada; solo los usos que el local tiene activos).
- **Contrato de encargo:** índice en `anexos/encargo-tratamiento.md`, sin texto.
- Sin migración ni dependencias nuevas. 14 tests nuevos (aislamiento entre locales incluido) y la auditoría comprobada en el test de RES-13.
- Código: `modules/privacy/`, `app/(admin)/admin/rgpd`, `app/(public)/r/[slug]/privacidad`, `i18n/es-rgpd.ts`.

#### Añadir y quitar módulos, pack automático y bajas · BILL-04, 05 y 06 (rama `feat/bill-04-modulos`, 7/12/2026)

- **Tus módulos (BILL-04):** en Ajustes → Plan y factura, cada módulo sale como "Incluido" (con "Quitar"), con su precio y "Añadir", "Funciona hasta el …" (con "Mantener") o "Incluido sin coste" (cortesía). Cada cambio pide confirmación en la misma página, con la cuota nueva, y funciona sin JavaScript. La web no se añade sola: se pide. Sin suscripción, "Añadir" lleva al Checkout del alta.
- **Pack automático (BILL-05):** con tres módulos la suscripción tiene un único item `pack_monthly`; al quitar uno, pasa a los dos que quedan a precio suelto al final del periodo.
- **Bajas (BILL-06):** `PendingModuleChange` con la fecha de fin del periodo. El cron diario (`runModuleChangeTasks` en `/api/cron/daily`, solo con Stripe configurado) las quita en Stripe sin prorrateo 48 h antes y deja el módulo en `CANCELED` pasada la fecha; hasta entonces funciona. Quitar el último módulo es la baja de todo (`cancel_at_period_end`), con "Seguir con mi plan" para deshacerla.
- **Stripe:** dos llamadas nuevas en `BillingGateway` (`updateSubscriptionItems`, `setCancelAtPeriodEnd`), siempre fuera de transacción y con clave de idempotencia. Tests con el Stripe falso: 26 nuevos (`domain/changes.test.ts`, `application/changes.test.ts`), incluido el de aislamiento.
- **Decisiones a confirmar:** ver 05-pagos §10 (web desde el panel, pack sin alta al añadir, bajas 48 h antes en Stripe). Pago anual aparcado. Veri\*factu: diseño en BILL-13 y aplazamiento al 6/10/2028 (RDL 43/2026, pendiente de convalidar).

#### Añadir la web a un local que ya paga · BILL-04 (rama `feat/bill-04-anadir-web`, 28/12/2026)

- **En la ficha del local (superadmin):** tarjeta "Añadir la web" si paga carta o reservas y no la web. Genera un enlace de pago único de 299 € IVA incluido, vinculado al local, y si se marca la casilla lo manda por email al responsable. El enlace vale 24 h y sale también en su Ajustes → Plan y factura.
- **Al confirmarse el pago**, el webhook suma la web a su suscripción o la pasa al pack de 79 €, avisa al local y al superadmin, y la factura sale en el panel. Con domiciliación espera a que confirme el banco.
- **Descuento en el alta (BILL-11):** normal, rebajada o gratis para un local, al crearlo, en "Preparar el pago del alta" y en "Añadir la web". Queda en la auditoría y en la ficha.
- **Precios nuevos:** alta 299 € (web suelta y pack) y piloto 149 €, IVA incluido. Hay que ejecutar `pnpm stripe:seed` justo después de desplegar.
- **Base de datos:** migración `20261228000000_site_setup_checkout`, solo añadidos (`BillingCheckout.kind` y el estado `PROCESSING`).
- **Sin probar contra Stripe real:** falta un pago con tarjeta y otro con domiciliación en modo prueba.

### Pendiente
Textos legales de PLT-10 (abogado), resto del superadmin (PLT-09: búsqueda), BILL-11 sobre una suscripción viva, BILL-12 completo, BILL-13 (Veri\*factu, diseño en 05-pagos) y los efectos de `SUSPENDED` que pide 00-plataforma §6 (503 del módulo en lo público y panel en solo lectura: hoy el módulo suspendido simplemente desaparece, como uno no contratado).

## F1 · Webs · pendiente
"Mi web" en el panel con estado y visitas (WEB-15), plantilla Astro, API pública (WEB-13), ficha de la web en el superadmin (WEB-14) y formulario de contacto (FORM-*).

## F5 · pendiente
Pruebas de aislamiento, copias con restauración probada, monitorización con alertas.

---

## Decisiones tomadas por el camino

Las que han cambiado cómo funciona algo. La lista completa con fechas está en `00-necesidades.md` §7.

| Fecha | Decisión | Por qué |
|---|---|---|
| 22/11 | Better Auth en lugar de Auth.js | Auth.js está en mantenimiento y su v5 sigue en beta |
| 22/11 | La plataforma sigue en Vercel Hobby hasta estar completa | Pro se activa antes del piloto (uso comercial) |
| 23/11 | El enlace de entrada se envía directo, sin outbox ni cron | Caduca en 15 minutos: un reintento minutos después ya no sirve. Única excepción a la regla del outbox (CLAUDE.md §6.5) |
| 23/11 | Ningún envío depende de un cron cada minuto | Hobby solo admite crons diarios y un cron por minuto impide que Neon se suspenda (~19 $/mes). Plan: envío tras el commit, barrido desde el panel y un cron diario |
| 23/11 | Los módulos del alta se activan sin pago, con motivo (**a confirmar**) | Aún no hay Stripe |
| 23/11 | Aceptar una invitación abre la sesión sin otro email | Recibir el enlace en ese buzón ya comprueba el email |
| 25/11 | El local activo va en la sesión y se comprueba en cada petición | El `tenantId` nunca sale de la URL ni del navegador (CLAUDE.md §6.2) |
| 25/11 | Ajustes solo para el responsable | El personal no ve facturación ni equipo (00-plataforma §3) |
| 26/11 | Orden: F0 → carta → reservas → antes del piloto → webs → F5 | Las webs se montan por fuera y corren menos prisa |
| 26/11 | Los cierres son días enteros del local (`ClosedDate`) | No se duplican por módulo; F3 añade el cierre de un turno |
| 26/11 | Mesas en Ajustes → Mesas; no se borran, se desactivan | Un QR impreso no debe dar error nunca; la carta y las reservas comparten las mesas |
| 27/11 | Equipo: nadie se cambia ni se quita a sí mismo; quitar el acceso es un borrado lógico | Evitar dejarse fuera por error; CLAUDE.md §11 |
| 27/11 | Se mantiene Equipo (PLT-03) aunque no estaba previsto por Manuel | Ya probado; cuentas propias para el personal sin compartir el correo del dueño. Opcional para el local |
| 27/11 | IA: 2 € al mes por local, solo Anthropic (sin respaldo configurado) y precios pasados a euros a 0,90 | Lo que proponía la spec; se revisa con el uso real (04-ia.md §8) |
| 27/11 | El mes del presupuesto de IA se cuenta en hora de Madrid | "Se renueva el día 1" para el local, no a la 1:00 de la madrugada |
| 27/11 | CI con PostgreSQL desechable; migraciones de producción en el build de Vercel | Sin secretos en CI; las migraciones van antes que el código que las necesita y nunca desde una preview |
| 27/11 | Sentry solo errores y sin datos personales | RGPD: los errores sirven sin saber quién era el comensal o el dueño |
| 28/11 | Carta en `app.cubierto.site/c/<local>` | `<local>.cubierto.site` queda para la página del local o la redirección a su web |
| 28/11 | Hasta 4 precios por plato con etiqueta; no se pueden ocultar los precios | Copa / botella y ración / media son habituales; la normativa exige precios visibles |
| 28/11 | Ordenar con "Subir / Bajar" antes que arrastrar | Funciona con teclado, lector de pantalla y sin JavaScript; arrastrar queda como mejora |
| 4/12 | Un turno no cruza la medianoche y la duración se configura en tres tramos (pequeños, medianos y el resto) | Casi ninguna reserva empieza después de las 0:00 (la reserva sí puede acabar después). Tres tramos se rellenan antes que una tabla libre. **A confirmar por Manuel** |
| 4/12 | Límite de peticiones en una tabla de PostgreSQL (`RateLimitHit`) | Las funciones de Vercel no comparten memoria y no hace falta otro servicio (Redis) |
| 4/12 | Horas en la zona del local con Intl, sin date-fns-tz | Ya lo usaban la carta y los cierres; una dependencia menos. Los cambios de hora tienen tests |
| 4/12 | La sala se refresca con `router.refresh()` cada 20 s, sin TanStack Query | Una dependencia menos y sin ruta de API que repita la consulta de la página; los formularios conservan lo escrito |
| 4/12 | Lista de espera ofrecida en cada turno con alguna hora completa, no solo cuando no queda ninguna | Quien quiere las 14:00 no se conforma con las 15:30. **A confirmar por Manuel** |
| 4/12 | Anonimizar un cliente borra también los comentarios de sus reservas | Son texto libre suyo y pueden llevar una alergia o un nombre |
| 4/12 | El token para cancelar se deriva con HMAC del local y el código (solo se guarda su hash) | El recordatorio del día antes puede volver a poner el enlace sin guardar el token en ningún sitio |
| 4/12 | Los avisos guardan solo el id de la reserva y leen los datos al enviarse | Sin datos personales en el outbox; si la reserva se canceló entre medias, el aviso queda FAILED sin salir |
| 4/12 | Recordatorio a hora fija (cron de las 8:00 UTC) para las reservas de mañana | La propuesta de RES-05, sin cron frecuente. Se cambia si Manuel prefiere otra hora |
| 4/12 | Cuando el local cancela una reserva desde el panel, el comensal recibe un email | La sala ya avisa de "cancelled"; la spec no lo pedía expresamente. **A confirmar por Manuel** |
| 4/12 | La baja del email de reseña se hace con un botón, no al abrir el enlace | Los antivirus del correo abren los enlaces y darían de baja a la gente sin querer |
| 5/12 | Con pago, el alta no activa módulos: los activa el webhook. Sin pago sigue la cortesía con motivo | 05-pagos §4: "Activación: solo por webhook" |
| 5/12 | El enlace de pago se guarda (`BillingCheckout`) y se regenera con lo mismo si caduca; nunca hay dos vigentes | Checkout caduca a las 24 h y la invitación vale 7 días |
| 5/12 | Al pagarse un módulo que estaba en cortesía (activo sin pago), su motivo se borra y pasa a mandar el pago | Si no, la cortesía taparía un impago para siempre. Una suspensión manual sí se mantiene. **A confirmar por Manuel** |
| 5/12 | `incomplete` (SEPA rechazado en el alta) cuenta como `PAST_DUE` | Tabla de 05-pagos §5: periodo de gracia |
| 5/12 | Aceptar condiciones en Checkout queda tras `STRIPE_REQUIRE_TERMS` | Stripe exige su URL en la cuenta y los textos están pendientes del abogado |
| 5/12 | El portal se busca por metadatos (`cubierto_portal_v1`) en vez de `STRIPE_PORTAL_CONFIGURATION_ID` | Lo crea el seed: una variable menos y vale igual en prueba y en real |
| 7/12 | Primera versión del plano: sobre una foto del local (RES-21), con editor en SVG y sin Konva | El dueño reconoce su sala a la primera y no hace falta dibujar barra ni paredes; mover, girar y cambiar el tamaño con botones no necesita Konva. El editor completo de RES-16 queda para después |
| 7/12 | Borrar una zona del plano es un borrado lógico y deja sus mesas en "Sin colocar" | CLAUDE.md §11; una mesa no se borra nunca (QR impresos) |
| 7/12 | El color de marca del widget va en el snippet (`data-color`), no en la base de datos | Aún no está decidido dónde se guardan los colores de cada local; el snippet lo pega quien hace la web y ya sabe el color |
| 7/12 | Un local está "dado de baja" cuando todos sus módulos están en `CANCELED`; los 90 días cuentan desde el último | Sin columna nueva: `TenantModule.updatedAt` solo cambia cuando cambia el estado. Un módulo en cortesía o suspendido no es baja |
| 7/12 | La búsqueda RGPD va por Server Action y no por la dirección | El email o el teléfono de quien pide sus datos no queda en el historial ni en los logs de Vercel |
| 12/12 | Nombre corto de la mesa para el plano opcional (8 caracteres) y ajuste automático del nombre a la mesa (letra más pequeña y luego "…") | Manuel: los nombres largos se montaban sobre otras mesas. El nombre normal sigue sirviendo para el QR, las reservas y la lista; el corto solo cambia el dibujo. Sin unicidad: dos mesas pueden llamarse igual en el plano si el dueño quiere |
| 7/12 | "Reservada" como cuarto estado de la mesa en la sala: tiene una reserva más tarde en el turno | Con la vista por turno, el personal quiere saber qué mesas no puede dar a un walk-in aunque ahora estén libres |
| 28/12 | El Checkout desactiva Managed Payments en cada petición | La cuenta de Stripe lo trae activado por defecto y rechazaba el pago con un 400. Con él, el vendedor y la factura serían de Stripe y no de Manuel (05-pagos §4) |
| 28/12 | El webhook avisa al superadmin de disputas, devoluciones y avisos de fraude, y el Checkout lleva `integration_identifier`. Se mantiene el filtro de tarjeta y SEPA | Sin esos avisos, una disputa se pierde por plazo sin que nadie lo vea. El filtro evita que salga en el pago otro método activado en Stripe por error |
| 28/12 | El alta de la web de un local que ya paga no incluye el primer mes: se prorratea, también si pasa al pack | Son las dos reglas que ya había: `site_setup` no incluye cuota y añadir un módulo se prorratea (05-pagos §3 y §4). Confirmado por Manuel el 28/12 |
| 28/12 | Con el alta del pack gratis no hay primer mes incluido: la primera cuota se cobra al contratar | El mes iba dentro del alta; regalar las dos cosas sería otro descuento. **A confirmar por Manuel** |
| 28/12 | La web se suma cuando el dinero está confirmado, no al completar el Checkout | Es un pago aparte de la suscripción: si el banco rechaza la domiciliación, no quedaría ningún impago que la quitara sola |

## Decisiones pendientes que afectan a lo construido
- Módulos activos sin pago en el alta (PLT-01): ahora es una opción ("Sin pago, cortesía") junto a las de pago.
- Al pagarse un módulo en cortesía, se quita la cortesía (BILL-03, decidido sin confirmar el 5/12).
- Si el personal necesita ver Ajustes de reservas (00-plataforma §10).
- Resend en las previews: clave aparte o sin envío.
- Recordatorios de reservas: el día anterior a la hora del turno, o el mismo día (RES-05).
- IA: si va incluida en los módulos o se vende aparte, y si el local ve su consumo (04-ia.md §8).
- Colores y logo de cada local en su carta (y después en reservas): dónde se fijan. De momento, un tema cálido común (`diseno/README.md` §2); el widget de reservas lo toma del snippet (`data-color`).
- Textos legales de PLT-10 (política de privacidad de reservas, información del formulario, contrato de encargo) y si se guardan razón social y NIF del local.

## Infraestructura y operación
- **Vercel** (Hobby): proyecto de la plataforma con `app.cubierto.site`. Variables necesarias: base de datos, Better Auth, `PLATFORM_DOMAIN`, `RESEND_API_KEY`, `EMAIL_FROM`, `CRON_SECRET` (Vercel Cron lo manda a `/api/cron/daily` cada día a las 8:00 UTC). Opcional: `RESERVATION_LINK_SECRET` para firmar los enlaces de cancelar y de baja; sin ella se usa `BETTER_AUTH_SECRET`, y cambiar cualquiera de las dos invalida los enlaces ya enviados. Para la IA (opcional hasta F2): `ANTHROPIC_API_KEY` y `AI_GLOBAL_BUDGET_EUR`, solo en producción; las previews usan siempre el proveedor simulado.
- **Neon:** rama `main` (producción) y `test` (tests). **Pendiente:** crear la rama `dev` para trabajar en local sin tocar producción.
- **Migraciones:** desde el 27/11/2026 se aplican solas en el build de producción de Vercel (`apps/platform/scripts/migrate-production.mjs`). A mano solo si hace falta adelantarlas: `pnpm db:migrate:deploy` contra la conexión directa de `main`.
- **Resend:** dominio `cubierto.site` verificado; la plataforma necesita su propia clave en Vercel.
- **Turborepo:** el cliente de Prisma (`packages/db/src/generated`) está declarado como salida de `@cubierto/db#build` (`packages/db/turbo.json`). Sin eso, cuando turbo reutilizaba la caché no lo recuperaba y la compilación de Vercel fallaba con `Can't resolve './generated/prisma/enums.ts'` (26/11/2026).
- **Iconos de la marca (28/11/2026):** favicon a partir del símbolo vectorial (`app/icon.svg`, que pasa a blanco en pestañas oscuras; `favicon.ico` de 16, 32 y 48 px para navegadores antiguos), icono de Apple de 180 px y, en `public/brand`, el símbolo a color, en un color y en blanco y el icono de app (SVG y PNG de 192, 512 y 1024 px) para el panel instalable (PLT-12). Sustituyen al favicon por defecto de Next. El middleware ya no toca los iconos ni `/brand`, que antes daban 404 fuera de `app.`.
- **Pendiente:** cambiar `sslmode=require` por `sslmode=verify-full` en las cadenas de conexión antes de actualizar a `pg` 9 (hoy solo da un aviso).
