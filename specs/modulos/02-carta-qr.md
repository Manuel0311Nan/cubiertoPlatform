# 02 · Carta digital y QR (`MENU`)

**Estado:** v0.5 (7/12/2026: fotos y traducción) · **Fase:** F2 (en curso: editor y página pública hechos el 28/11/2026; agotados en servicio, el 29/11/2026; códigos QR y carta en papel, el 4/12/2026; fotos de los platos y traducción, el 7/12/2026) · **Depende de:** `00-plataforma.md`

## 1. Objetivo

El restaurante publica su carta en el móvil del comensal con un QR, la cambia al momento (precios, platos agotados, menú del día) y cumple la obligación de informar de alérgenos. Es el módulo de entrada: barato, se ve en un día y apenas genera soporte.

## 2. Alcance MVP

**Incluye:** varias cartas por local (Carta, Menú del día, Bebidas…), secciones, platos con precio, foto, descripción, alérgenos y etiquetas, estado agotado, disponibilidad por días/horas, traducción asistida a otros idiomas con revisión, **crear la carta desde una foto o un PDF (MENU-11, añadida el 4/12/2026)**, QR general y por mesa, PDF imprimible de QR, **carta en papel imprimible (MENU-10)**, página pública rápida sin login.

**Fuera de alcance MVP (fase 2):** pedidos en mesa, carrito, pantalla de cocina, pago en mesa, propinas, integración con TPV, variantes con modificadores de precio complejos, inventario.

## 3. Página pública

- URL: `app.<PLATFORM_DOMAIN>/c/<slug>` y, si el QR es de mesa, `app.<PLATFORM_DOMAIN>/c/<slug>?t=<qrToken>`. **Decidida el 28/11/2026** (`<slug>.<PLATFORM_DOMAIN>` queda para la página mínima del local o la redirección a su web, WEB-16). Una vez impresos los QR, la dirección no se puede cambiar.
- Muestra las cartas disponibles **ahora** (según su ventana de disponibilidad y la zona horaria del local); el resto, plegadas como "Disponible de 13:00 a 16:00".
- Navegación por secciones fija arriba; buscador de platos; filtro "Sin…" por alérgeno (oculta platos que contienen el alérgeno elegido).
- Selector de idioma visible si hay traducciones publicadas; por defecto, el idioma del navegador si existe, si no español.
- Pie fijo con aviso legal sobre alérgenos (texto de §6, MENU-05) y enlace a reservas si `RESERVATIONS` está activo.
- Sin cookies ni login. Estática con revalidación por tag `tenant:<id>:menu`.

## 4. Alérgenos

Lista cerrada de los 14 alérgenos de declaración obligatoria (Reglamento UE 1169/2011):

`GLUTEN`, `CRUSTACEANS`, `EGGS`, `FISH`, `PEANUTS`, `SOY`, `MILK`, `TREE_NUTS`, `CELERY`, `MUSTARD`, `SESAME`, `SULPHITES`, `LUPIN`, `MOLLUSCS`

Cada uno con icono, nombre en todos los idiomas soportados y descripción corta. La lista no es editable por el tenant.

## 5. Modelo de datos

```prisma
model Menu {
  id          String  @id @default(cuid())
  tenantId    String
  venueId     String
  name        String                     // "Carta", "Menú del día"
  description String?
  type        MenuType @default(A_LA_CARTE) // A_LA_CARTE | SET_MENU
  setPriceCents Int?                     // solo SET_MENU: precio cerrado del menú
  availability Json?                     // [{ days: [1..7], from: "13:00", to: "16:00" }]; null = siempre
  position    Int
  isPublished Boolean @default(false)
  deletedAt   DateTime?
  @@index([tenantId, venueId])
}

model MenuSection {
  id        String @id @default(cuid())
  tenantId  String
  menuId    String
  name      String                       // "Entrantes"
  description String?                    // "Elige uno" en menús del día
  position  Int
  deletedAt DateTime?                    // borrado lógico, como cartas y platos
  @@index([tenantId, menuId])
}

model MenuItem {
  id          String  @id @default(cuid())
  tenantId    String
  sectionId   String
  name        String
  description String?                    // ≤ 300 caracteres
  prices      Json                       // hasta 4: [{ label: "Copa" | null, priceCents: 350 }]; [] en SET_MENU o "según mercado" (28/11/2026)
  priceNote   String?                    // "S/M", "por persona", "según mercado"
  imageKey    String?                    // MENU-03: clave de la foto en R2 (`t/<tenantId>/dish/<id>.webp`), nunca la URL
  keepName    Boolean @default(false)    // MENU-07: el nombre no se traduce ("Pulpo a feira")
  needsReview Boolean @default(false)    // MENU-11: plato importado sin revisar; la carta no se publica hasta revisarlo
  suggestedAllergens Allergen[]          // MENU-11: alérgenos sugeridos por la IA; nunca se copian solos a `allergens`
}

model MenuImport {                     // MENU-11: una importación; nunca guarda los archivos
  id         String @id @default(cuid())
  tenantId   String
  status     MenuImportStatus            // RUNNING | DONE | FAILED
  partsTotal Int                         // fotos o grupos de páginas del PDF
  partsDone  Int @default(0)
  menuIds    String[]                    // cartas creadas, sin publicar
  itemCount  Int @default(0)
  error      String?                     // código, sin datos del local
  createdById String?
  createdAt  DateTime @default(now())
  finishedAt DateTime?
  @@index([tenantId, createdAt])
  allergens   Allergen[]                 // de la lista cerrada
  mayContain  Allergen[]                 // trazas
  tags        MenuTag[]                  // VEGETARIAN | VEGAN | SPICY | HOUSE_SPECIAL | NEW
  isAvailable Boolean @default(true)     // false = "Agotado"
  position    Int
  deletedAt   DateTime?
  @@index([tenantId, sectionId])
}

model Translation {                      // para Menu, MenuSection y MenuItem
  id         String @id @default(cuid())
  tenantId   String
  entityType String                      // "Menu" | "MenuSection" | "MenuItem"
  entityId   String
  locale     String                      // "en", "fr", "de", "it", "pt"
  fields     Json                        // { name, description, priceNote }
  status     TranslationStatus           // DRAFT_AI | REVIEWED | STALE
  sourceHash String                      // huella del texto en español (nombre, descripción, nota y keepName) al traducir o revisar
  @@unique([tenantId, entityType, entityId, locale])
  @@index([tenantId, locale])
}

model MenuSettings {
  tenantId        String @id
  enabledLocales  String[]               // idiomas publicados además de "es"
  allergenNoticeExtra String?            // texto adicional del local
}
```

## 6. Historias de usuario

### MENU-01 · Ver la carta escaneando el QR
Como comensal quiero ver la carta en mi móvil sin instalar nada.
- Carga en < 2 s en 4G con móvil medio; usable con una mano; texto mínimo 16 px.
- Muestra precios con IVA incluido y el símbolo €, formato español (`12,50 €`).
- Un `qrToken` inexistente o de mesa desactivada muestra la carta igualmente (sin datos de mesa), nunca un error.

### MENU-02 · Gestionar cartas y secciones
Como OWNER quiero organizar mi carta.
- Crear, renombrar, reordenar (arrastrar) y eliminar (soft delete) cartas, secciones y platos.
- Duplicar una carta entera (útil para "Menú del día" o temporadas).
- Vista previa idéntica a la pública antes de publicar; `isPublished` controla si una carta aparece.

### MENU-03 · Editar platos
- Formulario con nombre, descripción, precio (o nota de precio), foto, alérgenos, trazas y etiquetas.
- Precio introducido como texto en formato español (`12,5` o `12,50`) y guardado en céntimos.
- Guardar revalida la carta pública en < 60 s.

### MENU-04 · Marcar agotado al momento
Como STAFF quiero marcar un plato como agotado desde el móvil durante el servicio.
- Pantalla `/panel/carta/servicio` con todos los platos y un interruptor por plato; un toque y se guarda.
- El plato se muestra "Agotado" (no se oculta) en la carta pública en < 60 s.
- Botón "Reponer todo" al terminar el servicio.

### MENU-05 · Alérgenos obligatorios
- Al guardar un plato sin ningún alérgeno marcado, el editor pide confirmación explícita: "Este plato no contiene ninguno de los 14 alérgenos".
- Cada plato muestra sus iconos de alérgenos con nombre accesible (no solo icono).
- La carta pública muestra siempre el aviso: "Si tienes alguna alergia o intolerancia, consulta al personal antes de pedir" + `allergenNoticeExtra`.
- El filtro "Sin…" se basa en `allergens` y también oculta platos con `mayContain` del alérgeno elegido.

### MENU-06 · Menú del día
- Una carta `SET_MENU` muestra un precio cerrado y secciones tipo "Primeros (a elegir)".
- Con `availability` solo aparece como disponible en sus días y horas; fuera de ellas se muestra plegada con su horario.
- Duplicar y editar el menú del día lleva menos de 2 minutos (objetivo de diseño).

### MENU-07 · Traducción asistida
- El OWNER activa idiomas (inglés, francés, alemán, italiano, portugués).
- "Traducir con IA" genera traducciones `DRAFT_AI` de toda la carta con la tarea `menu.translate` del servicio de IA (`04-ia.md`, en segundo plano), conservando nombres propios de platos si así se indica.
- Las traducciones `DRAFT_AI` no se publican hasta que el OWNER las revisa (`REVIEWED`) en una vista lado a lado.
- Si cambia el texto en español, la traducción pasa a `STALE` (comparando `sourceHash`) y se muestra el texto en español hasta revisarla.
- Los alérgenos usan siempre los nombres oficiales de la lista, no la traducción automática.

### MENU-08 · QR general y por mesa
- QR general del local (apunta a `/c/<slug>`) y un QR por mesa activa (apunta a `/c/<slug>?t=<qrToken>`).
- Descarga en PNG/SVG y un PDF A4 imprimible con varias tarjetas por hoja (nombre del local, número de mesa, texto "Escanea para ver la carta").
- El QR apunta siempre a la plataforma, de modo que cambiar la carta no obliga a reimprimir.

### ~~MENU-09 · Visibilidad de precios~~ (descartada el 28/11/2026)
- Los precios se ven siempre: la normativa los exige en la carta al público. Un plato concreto puede ir sin precio con una nota ("según mercado"), y un menú del día muestra su precio cerrado.

### MENU-10 · Carta en papel imprimible
Por qué: en la Comunidad de Madrid el local debe ofrecer en todo momento la carta y la lista de precios en formato físico; el QR es siempre opcional para el cliente y no puede pedir registro ni datos ([Comunidad de Madrid](https://www.comunidad.madrid/node/73652)). La web comercial promete que la carta en papel sale del mismo sitio que la del QR.
- Desde el panel, "Imprimir carta" genera un PDF A4 (y A5) de cada carta activa con secciones, platos, precios con IVA y los alérgenos de cada plato (o la indicación de dónde consultarlos).
- Mismo origen de datos que la página pública: un precio cambiado en el panel sale igual en el QR y en el PDF siguiente. El PDF lleva la fecha de generación al pie.
- Incluye el QR general en una esquina y el texto "También en tu móvil".
- Tras cambiar un precio, el panel muestra un aviso: "Has cambiado precios: imprime la carta en papel actualizada".

### MENU-11 · Crear la carta desde una foto o un PDF
Añadida el 4/12/2026 (decisión de Manuel): es lo que más acelera el alta y permite enseñar en la visita la carta del propio bar en el móvil. Kiwwix y CartaGratis ya lo ofrecen.

Como OWNER (o Manuel en el alta) quiero hacer fotos a mi carta de papel, o subir el PDF que ya tengo, y tener la carta montada en minutos para solo revisarla.

- **Dónde:** en `/panel/carta`, botón "Crear desde foto o PDF" (también en la pantalla vacía de un local sin cartas). Solo OWNER y con el módulo `MENU`.
- **Qué se sube:** hasta 8 fotos (JPG, PNG o WebP; en el móvil se puede abrir la cámara) o un PDF de hasta 10 páginas. Las fotos se reducen en el navegador a 2.000 px por el lado largo antes de subirlas; el total no pasa de 4 MB (límite del cuerpo de una función de Vercel). Sin JavaScript, el formulario sube los archivos tal cual con el mismo límite.
- **La foto no se guarda.** Los archivos viven solo en la memoria de la función mientras se leen y se descartan al terminar, también si falla. No se suben a R2 ni a la base de datos. Si la lectura falla, el dueño los vuelve a subir.
- **Cómo se lee:** tarea de IA `menu.import` (`04-ia.md` §6), nivel `standard`, `personalData: none`, una llamada por foto o página (hasta 3 a la vez), con un tiempo máximo propio de 90 s por llamada. Cada importación es una fila `MenuImport` (estado, partes leídas y cartas creadas) que el panel enseña con su progreso ("Leyendo la página 2 de 4"); nunca guarda los archivos, así que no se reintenta más tarde: si no se pudo leer, se avisa y se ofrece "Volver a subir". Una importación que lleva más de 10 minutos en marcha se da por fallida.
- **Qué devuelve:** cartas, secciones y platos con nombre, descripción (solo si está en la carta: la IA no inventa textos), precios con etiqueta (hasta 4, MENU-03) y nota de precio. Los precios llegan como texto y pasan por el mismo validador del editor (`"12,50 €"` → `1250`); un precio que no se entiende queda vacío y marcado. Un menú del día con precio cerrado se crea como `SET_MENU`.
- **Resultado:** una carta nueva **sin publicar** (o varias, si la foto tiene "Carta" y "Bebidas"), que se abre en el editor. Nunca se toca una carta que ya existe.
- **Alérgenos, solo sugeridos (CLAUDE.md §11):** la importación **nunca** rellena `allergens` ni `mayContain`. Si la carta de papel trae alérgenos, o el nombre del plato los deja claros, se guardan como sugerencia (`MenuItem.suggestedAllergens`) y la ficha del plato los enseña con "La IA sugiere: gluten, huevo" y un botón "Marcar estos". Cada plato importado lleva `needsReview = true` hasta que el OWNER guarda su ficha.
- **Publicar:** una carta con platos sin revisar no se puede publicar; el editor dice cuántos quedan y lleva al primero. Revisar un plato es abrir su ficha y guardar (con la confirmación de "sin alérgenos" de MENU-05 si no marca ninguno).
- **Límites y coste:** como mucho 5 importaciones al día por local. **No cuenta en el presupuesto mensual de IA del local** (decidido el 4/12/2026: Kiwwix y CartaGratis no cobran la carta desde foto; es parte del alta y la paga Cubierto), pero sí en el tope global de la plataforma y queda en `AiUsage` del local. Coste estimado con Sonnet 5.5: unos 2 céntimos por página, unos 6 a 8 céntimos una carta de 4 páginas.
- **Errores que dicen qué hacer:** foto borrosa o sin texto ("No vemos platos en la foto 3: hazla más de cerca y con luz"), archivo demasiado grande, IA desactivada o sin presupuesto ("Ahora no podemos leer la carta: créala a mano o vuelve a intentarlo mañana").
- **Demo de venta:** Manuel lo usa en la visita desde un local de demo suyo; la carta del bar que visita es información pública, y se borra al terminar si no firma.

### Implementado: editor de la carta (28/11/2026)

MENU-02, MENU-03, MENU-05 (en el editor) y MENU-06 (en el editor), en `/panel/carta` (vista D11), solo para el `OWNER`. Detalle en `specs/progreso.md` (F2, bloque 1). Lo que concreta o cambia:

- **Varios precios por plato** (decisión del 28/11/2026): hasta 4, cada uno con su etiqueta si hay más de uno ("Copa", "Botella", "Media ración"). Se guardan en `MenuItem.prices` (JSON con céntimos enteros). En una carta normal, un plato lleva al menos un precio o una nota de precio; en un menú del día el precio es opcional (suplementos).
- **Ordenar con "Subir" y "Bajar"** en cartas, secciones y platos: funcionan con teclado, lector de pantalla y sin JavaScript. Arrastrar con el ratón queda como mejora.
- **Agotado desde el editor**: un toque en "Disponible / Agotado" de cada plato (el personal tendrá su pantalla en MENU-04).
- **Duplicar** copia secciones y platos; la copia sale sin publicar y con todo disponible.
- **Borrar** es lógico en cartas, secciones (con sus platos) y platos. Una carta borrada deja de estar publicada.
- **Horario de una carta**: hasta 3 franjas con días y horas en la hora del local; sin franjas, siempre disponible. Una franja no pasa de medianoche.
- **Alérgenos**: sin ninguno marcado, el editor pide confirmar "Este plato no contiene ninguno de los 14 alérgenos". Las trazas no repiten lo que ya lleva el plato.

### Implementado: página pública (28/11/2026)

MENU-01, MENU-05 y MENU-06 en `app.<PLATFORM_DOMAIN>/c/<slug>` (vistas M3, M4 y D2). Lo que concreta o queda pendiente:

- **Datos en caché** con `unstable_cache` y la etiqueta `tenant:<id>:menu` (se invalida al guardar en el panel); el local del slug, 5 minutos. La página se pinta en cada visita porque depende de la hora (MENU-06) y de la mesa del QR. Sin cookies ni sesión.
- **Filtros como formulario GET** (`?sin=GLUTEN&sin=MILK&q=…`): sin JavaScript se aplican con "Aplicar" y el servidor pinta la carta filtrada; con JavaScript se aplican al momento y la dirección se actualiza, así que un enlace compartido conserva los filtros. A la vista "Sin gluten" y "Sin leche"; el resto en "Más alérgenos".
- **Cartas fuera de horario** plegadas en "Otras cartas" con un `<details>` ("Menú del día · disponible de lunes a viernes, de 13:00 a 16:00"), que también encuentra la búsqueda del navegador.
- **Menú del día** como tarjeta con su precio; un plato con precio dentro de un menú se muestra como suplemento ("+3,00 €").
- **Mesa**: un token válido y activo muestra "Mesa 7"; cualquier otro, la carta sin mesa.
- **Imagen al compartir el enlace** (1200 × 630) con el nombre del local. La carta se puede indexar en buscadores; el panel no.
- **Pendiente**: el selector de idioma (MENU-07), el enlace a reservas (llega con la página de reservas en F3), los colores y el logo de cada local (sin decidir, `diseno/README.md` §2; de momento un tema cálido común) y la vista previa de una carta sin publicar.

### Implementado: agotados en servicio (29/11/2026)

MENU-04 en `/panel/carta/servicio`. Lo que concreta:

- **Quién**: OWNER y STAFF con el módulo MENU. El STAFF que abre "Carta" llega aquí; el editor sigue siendo solo del OWNER.
- **Qué se ve**: todas las cartas no borradas con sus platos (las publicadas primero, las demás marcadas "Sin publicar"), sin precios ni alérgenos. Un interruptor por plato: encendido = disponible, apagado = agotado.
- **Guardado**: un toque guarda e invalida `tenant:<id>:menu`, así que la carta pública lo muestra en cuanto se vuelve a pedir (muy por debajo de 60 s).
- **"Reponer todo"** pide confirmación en la propia página y solo cuenta los platos que se ven (no los de cartas o secciones borradas).
- Sin JavaScript: un botón "Guardar" por plato y la búsqueda por `?q=`. Con varias personas a la vez, la pantalla se actualiza al volver a ella; no hay refresco en directo.

### Implementado: códigos QR (4/12/2026)

MENU-08 en `/panel/carta/qr` (vista D13, pestaña "Códigos QR" de la carta), solo para el `OWNER`. Lo que concreta:

- **Qué códigos**: el general (`/c/<slug>`) y uno por mesa **activa** (`/c/<slug>?t=<qrToken>`). Una mesa desactivada no tiene QR; la pantalla dice cuántas hay y enlaza a Ajustes → Mesas.
- **Descargas**: cada código en PNG (1.200 px) o SVG; "Descargar todas las imágenes" (ZIP con PNG y SVG de todos) y "Descargar PDF para imprimir": hojas A4 con cuatro tarjetas A6 (2 × 2, para un portacartas de mesa) y líneas de corte. El general va primero.
- **Tarjeta**: nombre del local, "Escanea para ver la carta", el QR, "Mesa <etiqueta>" (como en la carta pública), "¿Prefieres la carta en papel? Pídenosla." (el QR es opcional, §MENU-10) y la dirección corta (`app.cubierto.site/c/<slug>`) por si el móvil no lee el código.
- **QR**: negro sobre blanco, corrección de errores M y margen de 4 módulos. Colores y tipografía de Cubierto (Bricolage) mientras no se decida dónde fija cada local los suyos (`diseno/README.md` §2); la vista D13 dice "con los colores y la tipografía de tu web".
- **Dirección base**: la de `BETTER_AUTH_URL` (`https://app.cubierto.site` en producción). Un QR descargado en una preview apunta a la preview: imprimir solo desde producción.
- Las descargas son rutas GET del panel con la sesión (no se cachean) y responden 404 a un código de otro local o de una mesa desactivada.

### Implementado: carta en papel (4/12/2026)

MENU-10 en el editor de cada carta ("Imprimir carta": A4 o A5), solo para el `OWNER`. Lo que concreta:

- **Qué cartas**: solo las publicadas, con los mismos datos que la carta pública (`getPublicMenuData`). Una carta sin publicar dice "Publica la carta para imprimirla".
- **Qué lleva**: nombre del local y de la carta, descripción, precio del menú del día y su horario; por sección, cada plato con sus precios (con etiqueta y nota, "+" en los suplementos del menú del día), descripción, etiquetas, "Alérgenos: …" o "Sin alérgenos declarados" y las trazas. Al final, el aviso de alérgenos de §6 (MENU-05), el texto propio del local y "Precios con IVA incluido". El QR general arriba a la derecha con "También en tu móvil". Al pie de cada hoja, la fecha de impresión (en la zona del local) y el número de hoja.
- **Agotados**: un plato agotado hoy sale igual en el papel (el papel dura más que el servicio).
- **Aviso tras cambiar precios**: al guardar un plato con otros precios o nota de precio, o un menú del día con otro precio, el editor muestra "Has cambiado precios: imprime la carta en papel actualizada" con los enlaces A4 y A5 (solo si la carta está publicada). No se guarda nada: el aviso sale una vez, tras guardar.
- Una carta por PDF. Colores y tipografía de Cubierto, como los QR (MENU-08).

### Implementado: crear la carta desde foto o PDF (4/12/2026)

MENU-11 en `/panel/carta/importar`, tal como se describe arriba. Lo que concreta:

- **Las partes se juntan en orden:** una página sin título de carta o de sección continúa la última; una carta o sección con el mismo nombre (sin tildes ni mayúsculas) se suma a la que ya existe. Un menú del día sin precio legible se crea como carta normal.
- **Si una parte falla, falla todo** y no se crea nada: una carta con páginas de menos no se notaría al revisar.
- **En el editor**, los platos importados llevan "Por revisar" y "Alérgenos sin revisar" (no "Sin alérgenos declarados"); la confirmación de "sin alérgenos" de MENU-05 no viene marcada.
- **Sin JavaScript** funciona igual: las fotos se suben sin reducir, el progreso se recarga con `<meta http-equiv="refresh">` y "Marcar estos" no aparece (los alérgenos se marcan a mano).

### Implementado: fotos de los platos (7/12/2026)

MENU-03 (la foto) en la ficha del plato, solo para el `OWNER`. Lo que concreta:

- **Almacén:** Cloudflare R2 por la pieza común `modules/media` (la usa también la foto del plano, RES-16). Se guarda la clave, nunca la URL; una clave de otro local no se sirve. Sin claves de R2 (una preview), el campo de foto no aparece y la ficha lo dice.
- **Formato:** JPG, PNG o WebP de hasta 4 MB (una HEIC del iPhone la convierte el navegador). Se recorta al centro en 4:3, se guarda en WebP a 1.200 px y a 480 px, **sin EXIF ni ubicación**. Con JavaScript se reduce antes de subirla.
- **Carta pública:** miniatura de 480 px a la izquierda de cada plato con foto; el resto de la carta igual. La carta en papel (MENU-10) no lleva fotos.
- **Duplicar una carta** comparte las fotos; cambiar o quitar una foto no la borra del almacén (limpieza de fotos sin uso: pendiente, §9).

### Implementado: traducción asistida (7/12/2026)

MENU-07 en `/panel/carta/idiomas` (vista D12), solo para el `OWNER`. Lo que concreta:

- **Idiomas:** `MenuSettings.enabledLocales` son los idiomas activados. La carta pública ofrece un idioma activado en cuanto tiene algún texto revisado.
- **Qué se traduce:** nombre y descripción de cartas y secciones; nombre, descripción y nota de precio de los platos. **No** se traducen las etiquetas de los precios ("Copa", "Media"), el texto propio del aviso de alérgenos (`allergenNoticeExtra`) ni la carta en papel: siguen en español (§9).
- **"Traducir con IA"** solo encarga lo que falta o está desactualizado, en trabajos de 40 textos (`menu.translate`, AI-05), y cuenta en el presupuesto mensual de IA del local. Lo que devuelve la IA es `DRAFT_AI`; un trabajo que termina tarde no pisa lo que el dueño ya revisó.
- **Revisar:** una carta por formulario, español a la izquierda y traducción a la derecha. "Guardar y publicar" deja esos textos `REVIEWED` sobre el español de ese momento; un nombre vacío no se guarda y sigue en español. También se puede traducir a mano.
- **STALE:** al cambiar el texto en español (o "no traducir el nombre") la traducción pasa a `STALE`, la página pública enseña ese texto en español y la pestaña lo cuenta como desactualizado.
- **Carta pública:** selector de idioma arriba (nombres en su idioma, `lang` y `hreflang`); `?lang=` en la dirección; sin elegir, el primer idioma publicado del navegador (`Accept-Language`) o español. Textos fijos, horario y **nombres oficiales de los alérgenos** en cada idioma desde un diccionario (`i18n/carta-locales.ts`), nunca desde la IA. Si algún plato sigue en español, un aviso lo dice. Los precios siguen con formato español (`12,50 €`).

## 7. Fase 2 (no construir en el MVP)

Para que el modelo no lo impida: pedidos en mesa usarán `Table.qrToken` para saber la mesa, un `Order` con líneas que referencian `MenuItem` y copian nombre y precio en el momento del pedido, una pantalla de sala/cocina en tablet y pago opcional con Stripe Checkout. No crear tablas ni rutas de esto ahora.

## 8. Tests clave

- MENU-01: carta del tenant A no aparece con el slug del tenant B; token de mesa de otro tenant → carta sin mesa.
- MENU-03: `"12,5"` → `1250`; `"12.50"` → `1250`; `"abc"` → error de validación.
- MENU-05: el filtro "sin gluten" oculta platos con `GLUTEN` en `allergens` o en `mayContain`.
- MENU-06: carta con ventana L–V 13:00–16:00 aparece disponible un martes a las 14:00 en `Europe/Madrid` y no un sábado.
- MENU-07: editar el nombre en español marca la traducción como `STALE` y la pública vuelve al español.
- MENU-07: un `DRAFT_AI` no se publica; el local B no ve ni guarda traducciones del A; volver a traducir solo encarga lo desactualizado.
- MENU-03: la foto se guarda sin EXIF, en 4:3 y en dos tamaños; una clave de foto de otro local no se sirve.
- MENU-11: la importación nunca escribe `allergens` ni `mayContain`; una carta con un plato `needsReview` no se publica; `"12,50 €"` en la salida de la IA se guarda como `1250` y `"según mercado"` como nota sin precio; los archivos subidos no quedan en la base de datos ni en el almacén de imágenes; el local B no ve el trabajo de importación del A; con el proveedor `mock` el flujo completo crea una carta sin publicar.
- MENU-10: un precio cambiado aparece igual en la página pública y en el PDF generado después; el PDF muestra la fecha de generación.

## 9. Preguntas abiertas

- [ ] ¿Límite de platos o fotos por plan? (propuesta: sin límite en el MVP, revisar con el uso)
- [x] ~~¿Cartas de vinos con varios precios por plato (copa / botella)?~~ Sí: hasta 4 precios con etiqueta (28/11/2026).
- [x] ~~MENU-11: ¿la importación cuenta en el presupuesto de IA del local?~~ No: la paga Cubierto como parte del alta, con 5 al día como máximo (4/12/2026).
- [ ] Coste de traducción con IA: ¿incluido sin límite o con un número de traducciones al mes? (De momento cuenta en el presupuesto mensual de IA del local, 2 € por defecto; una carta de 80 textos con Haiku cuesta céntimos.)
- [ ] MENU-07: ¿traducir también las etiquetas de los precios ("Copa", "Media"), el texto propio del aviso de alérgenos y la carta en papel?
- [ ] MENU-03: ¿cuándo se borran del almacén las fotos que ya no usa ningún plato? (propuesta: un barrido mensual desde el cron diario)
- [x] ~~MENU-09: ¿se mantiene ocultar precios?~~ No: los precios se ven siempre (28/11/2026).
