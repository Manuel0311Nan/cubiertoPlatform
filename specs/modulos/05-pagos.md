# 05 · Pagos y suscripciones (Stripe)

**Estado:** Borrador v0.4 (7/12/2026: BILL-04, 05 y 06 construidos; pago anual aparcado; Veri\*factu preparado en el diseño. 5/12/2026: BILL-01, 02, 03, 07, 08, 09 y 10 construidos en modo prueba; antes, 19/11/2026: alta del pack con primer mes y oferta del piloto) · **Fase:** F0 (modo prueba) → modo real antes del piloto · **Depende de:** `00-plataforma.md` · **Owner:** Manuel

Desarrolla el contexto `billing` de `00-plataforma.md` (§4 y §6, PLT-06 y PLT-07). Si algo de aquí contradice a la plataforma, manda esta spec y se corrige la otra en el mismo PR.

## 1. Objetivo

Cobrar a cada local sus cuotas mensuales y el primer pago del alta, sin tocar datos de tarjeta, con facturas válidas en España, y que el estado del pago encienda o apague los módulos solo. Manuel no debería tener que cobrar a mano ni perseguir recibos.

## 2. Alcance MVP

**Incluye:** catálogo de productos y precios en Stripe, datos fiscales del cliente, alta con primer pago (cuota + alta) por Stripe Checkout, tarjeta y adeudo SEPA, IVA del 21 %, pack automático cuando hay tres módulos, añadir y quitar módulos, portal de cliente de Stripe, impagos con periodo de gracia, facturas en el panel, cupones del piloto y cortesías del superadmin, webhooks idempotentes.

**Fuera de alcance MVP:** precio anual (aparcado por Manuel el 7/12/2026), pagos fuera de la zona euro, clientes de Canarias, Ceuta y Melilla (sin IVA peninsular) y de fuera de España, cobrar a los comensales (señales de reserva, pagos en mesa), facturación propia sin Stripe, Bizum, informes contables más allá de exportar facturas.

## 3. Precios y catálogo

Fuente de verdad comercial: `../01-contexto.md` §4. La web comercial (`zoenlab-web/src/config/site.ts`) debe decir lo mismo.

| Concepto | Tipo | Importe sin IVA | Con IVA (21 %) | `lookup_key` |
|---|---|---|---|---|
| Carta digital con QR | Mensual | 24,00 € | 29,04 € | `menu_monthly` |
| Reservas | Mensual | 44,00 € | 53,24 € | `reservations_monthly` |
| Web + mantenimiento | Mensual | 39,00 € | 47,19 € | `site_monthly` |
| Pack completo (activa los tres) | Mensual | 79,00 € | 95,59 € | `pack_monthly` |
| Alta de la web suelta | Pago único | 247,11 € | **299,00 €** | `site_setup` |
| **Alta del pack completo** (incluye el primer mes) | Pago único | 247,11 € | **299,00 €** | `pack_setup` |
| **Alta del piloto** (pack completo, incluye el primer mes) | Pago único | 123,14 € | **149,00 €** | `pilot_setup` |

- **El alta del pack incluye la primera cuota** (decidido el 19/11/2026). Por eso la suscripción del pack empieza con 30 días sin cuota (`trial_period_days: 30`) y la primera cuota de 95,59 € se cobra el segundo mes. El alta del piloto funciona igual con 149 € IVA incluido: 123,14 € + 25,86 € de IVA = 149,00 €.
- **El alta del pack se anuncia como "299 € IVA incluido".** En Stripe se crea como 247,11 € sin IVA (24711 céntimos) para que todas las líneas de la factura lleven el mismo tipo de IVA exclusivo: 247,11 € + 51,89 € de IVA = 299,00 €. Un test comprueba ese total.
- **El código no guarda IDs de precio.** Busca los precios por `lookup_key` y los cachea. Así los mismos nombres sirven en modo prueba y en modo real.
- **Alta de la web suelta: 299 € IVA incluido** (28/12/2026; antes, 499 €). El precio normal es el mismo para todos; para un local concreto, el superadmin puede rebajarla o quitarla (BILL-11). A diferencia del pack, no incluye la primera cuota de la web.
- Cambiar un precio = precio nuevo en Stripe con la misma `lookup_key` (`transfer_lookup_key`), nunca editar uno existente. Las suscripciones vivas mantienen su precio hasta que se migren a propósito.

## 4. Decisiones de diseño

| Tema | Decisión | Motivo |
|---|---|---|
| Dónde se paga | **Stripe Checkout** (página de Stripe) para el alta y para añadir módulos; **portal de cliente** para tarjeta, facturas y baja | La plataforma nunca ve datos de pago (PCI SAQ A). Menos código y menos riesgo |
| Una suscripción por local | Cada tenant tiene como mucho una suscripción viva, con un *item* por módulo o un único *item* de pack | Una sola factura al mes; altas y bajas son cambios de *items* |
| Primer pago | Checkout en modo `subscription` con los precios mensuales y el precio de alta como línea de pago único. Stripe lo cobra solo en la primera factura | Un pago, una factura, sin pasos a mano |
| Métodos de pago | Tarjeta y adeudo SEPA (domiciliación). Se activan en el dashboard de Stripe y el Checkout filtra solo esos dos | La domiciliación es lo habitual para recibos recurrentes de empresa en España |
| IVA | Tipos de impuesto manuales de Stripe: `IVA 21 %` exclusivo, `jurisdiction: ES`. Sin Stripe Tax en el MVP | Todos los clientes son empresas o autónomos de la península. Revisar si se vende fuera |
| Facturas | Las genera Stripe Billing en cada cobro, con numeración correlativa de la cuenta, datos fiscales de Manuel y NIF del cliente | Ver §8: hace falta un sistema Veri\*factu antes del 1/7/2027 |
| Managed Payments | Desactivado en cada Checkout (`managed_payments.enabled: false`), esté como esté el ajuste de la cuenta de Stripe | Con Managed Payments el vendedor ante el cliente es Stripe, que calcula el IVA y emite la factura. Aquí factura Manuel. Además, no admite recoger el NIF ni fijar tarjeta y SEPA |
| Bajas | Siempre al final del periodo pagado. Sin permanencia y sin devolución del mes en curso | Es lo que promete la web comercial |
| Altas a mitad de mes | Se prorratean y se cobran en la siguiente factura | El cliente no recibe dos cargos el mismo mes |
| Activación | Solo por webhook. Volver de Checkout no activa nada | `success_url` se puede abrir sin haber pagado |

## 5. Estados y efectos

Amplía la tabla de `00-plataforma.md` §6:

| Evento o estado de Stripe | Suscripción local | Módulos (`TenantModule`) | Aviso |
|---|---|---|---|
| `checkout.session.completed` (tarjeta pagada o SEPA en proceso) | `active` o `trialing` | `ACTIVE` | Email de bienvenida al OWNER |
| `checkout.session.async_payment_failed` (SEPA rechazado) | `incomplete` / `past_due` | `PAST_DUE` | Email al OWNER y aviso al superadmin |
| `invoice.paid` | `active` | `ACTIVE` | Factura disponible en el panel |
| `invoice.payment_failed` | `past_due` | `PAST_DUE` (funciona) | Banner en el panel + email al OWNER |
| `past_due` más de 14 días o `unpaid` | `unpaid` | `SUSPENDED` | Público: 503 del módulo; panel en solo lectura |
| `customer.subscription.deleted` | `canceled` | `CANCELED` | Datos 90 días (PLT-10) |
| `customer.subscription.updated` con `cancel_at_period_end` | igual | igual hasta el fin del periodo | "Tu plan termina el …" en el panel |

`incomplete` (el adeudo SEPA del alta rechazado) se trata como `past_due`. Si se paga un módulo que estaba activo sin pago (cortesía del superadmin), al completarse el Checkout se quita su `overrideReason` y pasa a mandar el pago (5/12/2026, a confirmar); una suspensión manual se mantiene.

Reintentos de cobro: los de Stripe (Smart Retries) durante 14 días. Al agotarse, la suscripción pasa a `unpaid`, **no** se cancela, para no perder la relación si el cliente paga tarde.

## 6. Modelo de datos

Amplía `Subscription` de `00-plataforma.md` §7. Los datos fiscales viven en Stripe (`Customer`); aquí solo lo necesario para pintar el panel sin llamar a Stripe.

```prisma
model Subscription {
  id                   String  @id @default(cuid())
  tenantId             String  @unique              // una suscripción viva por tenant
  stripeSubscriptionId String  @unique
  stripeStatus         String                       // active | trialing | past_due | unpaid | canceled | incomplete…
  plan                 BillingPlan                  // PACK | MODULES
  currentPeriodEnd     DateTime                     // desde la API 2025-03-31 viene de los items
  cancelAtPeriodEnd    Boolean @default(false)
  trialEnd             DateTime?
  pastDueSince         DateTime?                    // para pasar a SUSPENDED a los 14 días
  items                Json                         // [{ lookupKey, stripeItemId, unitAmountCents, quantity }]
  discount             Json?                        // { couponId, percentOff, end } (BILL-11)
  paymentMethod        Json?                        // { type: card | sepa_debit | other, brand, last4 } (BILL-10)
  updatedAt            DateTime @updatedAt
}

model BillingInvoice {                             // espejo para la lista del panel (D18)
  id              String   @id @default(cuid())
  tenantId        String
  stripeInvoiceId String   @unique
  number          String?                          // número legal de la factura
  status          String                           // draft | open | paid | uncollectible | void
  totalCents      Int
  taxCents        Int
  hostedUrl       String?
  pdfUrl          String?
  issuedAt        DateTime
  @@index([tenantId, issuedAt])
}

model BillingCheckout {                            // enlace de pago del alta (BILL-03), 5/12/2026
  id              String   @id @default(cuid())
  tenantId        String
  kind            BillingCheckoutKind              // SIGNUP (alta, BILL-03) | SITE_SETUP (añadir la web, BILL-04)
  request         Json                             // { modules, pilot }: para regenerarlo igual si caduca
  status          BillingCheckoutStatus            // OPEN | PROCESSING (SITE_SETUP con SEPA sin confirmar) | COMPLETED | EXPIRED
  stripeSessionId String?  @unique
  url             String?
  expiresAt       DateTime?
  createdByUserId String?
  completedAt     DateTime?
  @@index([tenantId, createdAt])
}

model PendingModuleChange {                        // bajas programadas al final del periodo (BILL-06, 7/12/2026)
  id              String   @id @default(cuid())
  tenantId        String
  module          ModuleKey
  action          String                           // "remove"
  effectiveAt     DateTime                         // fin del periodo pagado: hasta entonces funciona
  appliedAt       DateTime?                        // cuándo se quitó en Stripe (hasta 48 h antes)
  canceledAt      DateTime?                        // el OWNER deshizo la baja
  createdByUserId String?
  createdAt       DateTime @default(now())
  @@index([tenantId, effectiveAt])
  @@index([effectiveAt, appliedAt])
}
```

`Tenant.stripeCustomerId` ya existe; `Tenant.billingName` y `Tenant.billingTaxId` copian la razón social y el NIF del `Customer` para el panel (BILL-02). Ningún importe en `Float` (`CLAUDE.md` §6.7).

## 7. Historias de usuario

### BILL-01 · Catálogo en Stripe
Como Manuel quiero crear los productos y precios con un comando para tener el mismo catálogo en prueba y en real.
- Script idempotente `pnpm stripe:seed` que crea o actualiza productos y precios de §3 por `lookup_key` y el tipo de impuesto `IVA 21 %`.
- Ejecutarlo dos veces no duplica nada.
- Nunca se ejecuta contra la cuenta real sin `--live` explícito.

### BILL-02 · Datos fiscales del cliente
- En el alta se crea el `Customer` de Stripe con razón social, NIF/CIF, dirección fiscal y email de facturación. Checkout pide los que falten (`tax_id_collection`, dirección de facturación obligatoria).
- El NIF es obligatorio: sin NIF no se puede emitir factura completa. Validación de formato español antes de enviar.
- El OWNER puede cambiar sus datos fiscales desde el portal de Stripe; el webhook `customer.updated` refresca lo que muestra el panel. Una factura ya emitida no cambia.

### BILL-03 · Primer pago en el alta (superadmin → OWNER)
Como Manuel quiero que, al dar de alta un local, su dueño pague cuota y alta en un solo paso.
- En PLT-01, el superadmin elige módulos (o pack) y el alta: `pack_setup`, `pilot_setup` (locales del piloto), `site_setup` (299 € IVA incluido), o ninguna (solo carta o reservas no tienen alta).
- Se genera una sesión de Checkout en modo `subscription` con los precios mensuales + el precio de alta como línea de pago único, IVA 21 %, tarjeta y SEPA, en español (`locale: es`).
- El enlace de pago va en el email de invitación y se ve en el panel ("Completa el pago para activar tu plan") hasta que se paga. Caduca a las 24 h; el superadmin o el OWNER generan otro con lo mismo que se eligió (`BillingCheckout`). Generar uno nuevo caduca en Stripe el anterior: nunca hay dos vigentes.
- Con pago, el alta (PLT-01) no crea módulos: los crea el webhook. Sigue existiendo el alta sin pago (cortesía, con motivo).
- Con `pack_setup` o `pilot_setup`, la sesión lleva `subscription_data.trial_period_days: 30`: el alta cubre el primer mes. En la factura, el concepto del alta dice "Alta del pack completo (incluye el primer mes)".
- Ejemplo pack: primera factura = 247,11 € + 51,89 € de IVA = **299,00 €**. Desde el segundo mes, 95,59 € al mes.
- Ejemplo piloto: primera factura = 123,14 € + 25,86 € de IVA = **149,00 €**. Del segundo al duodécimo mes, 86,03 € con el 10 % del piloto (71,10 € + 14,93 € de IVA); desde el mes 13, 95,59 € (BILL-11).
- Los módulos se activan al llegar `checkout.session.completed`. La pantalla de vuelta muestra "Activando…" y se actualiza sola.

### BILL-04 · Añadir un módulo desde el panel
- El OWNER ve los módulos que no tiene, con su precio, y pulsa "Añadir". Con suscripción viva, se añade el *item* (prorrateado en la próxima factura) tras confirmar el importe; sin suscripción, va a Checkout como en BILL-03.
- Si con el nuevo módulo tiene los tres, el plan pasa a pack en la misma operación (BILL-05).
- Solo `OWNER`. `STAFF` no ve precios.
- **Construido (7/12/2026)**, con estas decisiones a confirmar:
  - La confirmación es un paso en la misma página (`?cambio=anadir&m=…`), sin JavaScript: dice la cuota nueva y que este mes se paga solo la parte que queda, en la próxima factura.
  - **La web no se añade sola desde el panel**: lleva alta (299 €) y la hace Manuel a mano en su repositorio (01-webs), así que el panel dice "La web la preparamos contigo. Escríbenos" y el alta sigue siendo del superadmin.
  - **"Añadir la web" (28/12/2026):** para un local que ya paga carta o reservas, el superadmin genera en su ficha un enlace de pago único con `site_setup` (299 € IVA incluido), vinculado al local. Vale 24 h, se puede enviar por email al responsable y mientras vale sale también en su panel. Es un Checkout en modo `payment`, con factura (`invoice_creation`), sin Managed Payments (`BillingCheckout.kind = SITE_SETUP`).
    - Al confirmarse el pago, el webhook suma la web a la suscripción viva; si ya tiene carta y reservas, pasa a `pack_monthly`. Un email al responsable y un aviso al superadmin.
    - **El alta no incluye el primer mes de la web**, ni siquiera si con ella llega al pack: la parte que queda del periodo se prorratea en la próxima factura, como al añadir cualquier módulo (confirmado el 28/12/2026).
    - Con domiciliación, la web no se suma hasta que el banco confirma (`PROCESSING`); si lo rechaza, el plan sigue igual y se avisa al superadmin. A diferencia del alta (§5), aquí el pago no está ligado a la suscripción y un rechazo no la pondría en impago.
    - No se puede generar con la cuota sin pagar, con la baja de todo pedida, con la web de baja programada (se deshace en el panel, sin otra alta) ni con un alta de la web ya pagada y pendiente. Generar otro enlace anula el anterior.
    - Si el local se queda sin suscripción antes de pagar el enlace, el pago no activa nada y se avisa al superadmin para devolverlo o preparar un alta nueva.
  - Con la cuota sin pagar (`past_due`, `unpaid`…) o con la baja de todo pedida no se puede añadir: primero se paga o se deshace la baja.
  - Añadir un módulo que tiene una baja programada es deshacer esa baja (BILL-06).
  - Llegar al pack añadiendo módulos **no cobra el alta del pack** (`pack_setup`): solo cambia la cuota a 79 €. Si lo que falta es la web, sí se paga su alta (`site_setup`).

### BILL-05 · Pack automático
- Tres módulos activos = un único *item* `pack_monthly`. Nunca se cobran los tres sueltos a la vez.
- Al quitar un módulo del pack, a final de periodo el pack se sustituye por los dos módulos que quedan, a precio suelto. El panel lo explica antes de confirmar ("Pasarás a pagar 68 € al mes + IVA desde el …").
- El alta del pack no se devuelve ni se vuelve a cobrar si después se vuelve al pack.
- Construido (7/12/2026). El cupón del piloto (`pilot_10`) solo se aplica a la cuota del pack: al dejar el pack deja de descontar y, si vuelve al pack dentro de sus 12 meses, vuelve a descontar. El panel lo avisa al confirmar.

### BILL-06 · Dar de baja un módulo o todo
- Quitar un módulo crea un `PendingModuleChange` con fecha de fin de periodo; un cron diario aplica los vencidos (quitar el *item* en Stripe sin prorrateo) y el módulo pasa a `CANCELED`.
- Darse de baja de todo = `cancel_at_period_end` (desde el panel o el portal).
- Hasta la fecha, todo funciona. El panel muestra la fecha y permite deshacer la baja.
- **Construido (7/12/2026).** Cómo funciona:
  - El cron diario (8:00 UTC) quita en Stripe, **sin prorrateo**, las bajas cuyo fin de periodo cae en las **próximas 48 h**: así no entran en la renovación (Stripe factura al renovar). Si al pedir la baja quedan menos de 48 h, se quita al momento. Todas las bajas de un local van en una sola llamada (el pack pasa directo a lo que queda).
  - Mientras tanto el módulo sigue `ACTIVE`: al sincronizar, cuenta como pagado todo módulo con baja ya aplicada en Stripe y fecha aún por llegar. Pasada la fecha, el webhook de la renovación o el cron lo dejan en `CANCELED`.
  - Deshacer una baja aún no aplicada no toca Stripe; si ya estaba aplicada, se vuelve a poner el *item* sin prorrateo (el periodo en curso ya estaba pagado con el módulo).
  - Quitar el último módulo es la baja de todo (`cancel_at_period_end`); "Seguir con mi plan" la deshace. Con la baja de todo pedida no se añaden ni quitan módulos.
  - Cada cambio lee la suscripción actual de Stripe, la cambia fuera de toda transacción y con clave de idempotencia, aplica en una transacción del local el estado que devuelve Stripe y lo registra en `AuditLog` (`billing.module_added`, `billing.module_removal_scheduled`, `billing.module_removal_applied`, `billing.module_removal_undone`, `billing.plan_cancel_scheduled`, `billing.plan_resumed`).

### BILL-07 · Portal de cliente
- Botón "Gestionar pago y facturas" en Ajustes → Plan y factura (D18) que abre el portal de Stripe con una sesión de un solo uso.
- Configuración del portal: cambiar método de pago, ver y descargar facturas, editar datos fiscales y cancelar al final del periodo. **Desactivado** cambiar de plan en el portal: los cambios de módulos se hacen en el panel (BILL-04 a BILL-06) por la lógica del pack.

### BILL-08 · Webhooks
Sustituye el detalle de PLT-07.
- Route handler `POST /api/webhooks/stripe` (runtime Node), lee el cuerpo en crudo y verifica la firma con `STRIPE_WEBHOOK_SECRET`. Firma inválida → 400 y Sentry.
- Eventos: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `customer.subscription.created|updated|deleted`, `invoice.finalized`, `invoice.paid`, `invoice.payment_failed`, `customer.updated`, y los de riesgo `charge.dispute.created`, `charge.refunded` y `radar.early_fraud_warning.created`, que solo avisan al superadmin por email (el local sale del cliente del cargo) y no cambian los módulos.
- Idempotencia: el `event.id` se guarda en `ProcessedWebhook` en la misma transacción que los cambios; un evento repetido responde 200 sin efectos.
- No se fía del orden de llegada: ante cualquier evento de suscripción, se lee la suscripción actual de Stripe (fuera de la transacción) y se aplica su estado completo.
- Los emails que provoca un evento se escriben en el outbox (PLT-08), nunca se envían desde el webhook.
- Responde en menos de 5 s; si algo falla, 500 para que Stripe reintente.

### BILL-09 · Impagos y periodo de gracia
- `invoice.payment_failed` → `PAST_DUE`, `pastDueSince` = ahora, banner en el panel con botón para pagar (factura alojada de Stripe) y email al OWNER.
- Cron diario: `PAST_DUE` con `pastDueSince` de más de 14 días → `SUSPENDED` y aviso al superadmin.
- Al pagar (`invoice.paid`), todo vuelve a `ACTIVE` y se limpia `pastDueSince`.
- Un override del superadmin (`overrideReason`) prevalece sobre el estado de pago.

### BILL-10 · Facturas en el panel
- Ajustes → Plan y factura (D18): plan, cuota con y sin IVA, próximo cobro, método de pago (los 4 últimos dígitos o "Domiciliación") y lista de facturas con número, fecha, total y descarga en PDF.
- La lista sale de `BillingInvoice` (rellenada por `invoice.finalized` e `invoice.paid`); el PDF es el de Stripe.
- La factura incluye: número correlativo, fecha, datos fiscales de Manuel (titular, NIF, domicilio), razón social, NIF y domicilio del cliente, concepto por módulo y periodo, base, tipo y cuota de IVA y total.

### BILL-11 · Piloto, cupones y cortesías
- El superadmin aplica a un tenant un cupón del catálogo (`pilot_*`) al generar el Checkout o sobre una suscripción viva. Queda en `AuditLog`.
- Oferta del piloto (19/11/2026; importe cambiado el 28/12/2026, antes 250 €): pack completo con alta `pilot_setup` de 149 € IVA incluido, que cubre el primer mes (BILL-03). Desde el segundo mes, la cuota normal del pack.
- Descuento del piloto (decidido el 19/11/2026): **10 % en la cuota durante el primer año** desde el alta. Cupón `pilot_10`: `percent_off: 10`, `duration: repeating`, `duration_in_months: 12`, `applies_to` solo el producto de la cuota del pack (nunca el alta). Se aplica en la sesión de Checkout del alta con `pilot_setup`. No se publica en la web: se ofrece en persona.
- **Alta rebajada o gratis para un local (28/12/2026).** Al crear el local, en "Preparar el pago del alta" y en "Añadir la web", el superadmin elige el alta normal, rebajada (total en euros con IVA) o gratis. La cuota mensual no cambia.
  - Rebajada: el Checkout usa el mismo producto con otro importe (`price_data`), así que la factura dice lo mismo. La del pack sigue incluyendo el primer mes, y por eso no puede bajar de una cuota (95,59 € con IVA).
  - Gratis: no hay alta ni mes incluido, tampoco en el pack; la primera cuota se cobra al contratar.
  - "Añadir la web" gratis no pasa por Checkout: suma la web en el momento, prorrateada, tras confirmar el superadmin que el local está de acuerdo. Sirve también para quien ya pagó el alta y vuelve.
  - No se junta con el piloto, que tiene su propia alta. Sin web no hay alta y el descuento se ignora.
  - Con el IVA redondeado al céntimo, algunos totales no existen (100,00 €): se cobra un céntimo menos, nunca más.
  - Se guarda en `BillingCheckout.request` (`setupCents`, `setupFullCents`) y en `AuditLog` con quién lo hizo, se conserva al regenerar el enlace y se ve en la ficha.
- Cortesía sin cobro: override del superadmin con motivo (PLT-09), sin suscripción en Stripe.

### BILL-12 · Cobros en el superadmin
- En la lista de locales (D20/M17), columna "Pago" con el estado y, arriba, "Necesita tu atención" con los impagos y SEPA rechazados.
- En la ficha del local (D21): plan, cuota actual, cupón y fecha de fin, último pago, enlace a la ficha del cliente en el dashboard de Stripe.
- Total mensual recurrente (suma de cuotas sin IVA de suscripciones `active`), solo informativo.

### BILL-13 · Veri\*factu
- **Fecha (7/12/2026):** el Real Decreto-ley 43/2026 (BOE del 25/11/2026) aplaza Veri\*factu al **6 de octubre de 2028**, la misma fecha para sociedades y autónomos (antes: 1/1/2027 y 1/7/2027, RDL 15/2025). Tiene que convalidarlo el Congreso en 30 días; si no, vuelven las fechas anteriores. Confirmarlo con el gestor. Si se convalida, facturar como autónomo o como sociedad ya no cambia la fecha.
- Cada factura debe salir de un sistema de facturación adaptado a Veri\*factu. Stripe Invoicing no lo es por sí solo.
- Opciones a decidir (§10): una app de Stripe que registre las facturas en Veri\*factu, o pasar las facturas al programa de facturación del gestor por API y que Stripe solo cobre.
- Hasta decidirlo, nada en el código debe dar por hecho que el PDF de Stripe es la factura definitiva: el panel enlaza "la factura" y se podrá cambiar de origen sin migrar datos.
- **Diseño preparado (7/12/2026, sin construir)**, válido para autónomo o sociedad (lo único que cambia es el titular y el NIF del emisor, que viven en la cuenta de Stripe o en el programa del gestor, nunca en el código):
  - Un puerto `InvoiceIssuer` en `modules/billing/application/` con una sola operación: `issue(invoice: InvoiceSnapshot) → { legalNumber, legalPdfUrl, qrUrl, issuer }`. Lo llama el webhook al llegar `invoice.finalized`, **por el outbox** (evento `billing.invoice_issue`), nunca dentro de la transacción. Dos adaptadores posibles en `infra/`: la app de Stripe (no hace nada: el número y el PDF de Stripe ya son los legales) o la API del programa del gestor.
  - `BillingInvoice` gana, en una migración *expand*, `legalNumber`, `legalPdfUrl`, `issuer` (`stripe` | `gestor`) e `issuedLegallyAt`, todas opcionales. El panel enseña `legalPdfUrl ?? pdfUrl` y `legalNumber ?? number`: cambiar de origen no migra datos.
  - Una factura de Stripe nunca se edita: un error se corrige con una rectificativa (`credit note` en Stripe), que pasa por el mismo puerto.
  - Mientras se usen facturas a mano (piloto), el superadmin podrá subir el PDF del gestor a una factura (`legalPdfUrl`).

## 8. Requisitos fiscales y legales (resumen)

- **IVA:** 21 % en todas las cuotas y altas para clientes de la península y Baleares.
- **Factura completa** a empresas y autónomos con los datos de BILL-10. Numeración correlativa sin saltos: una sola serie en Stripe para toda la cuenta.
- **Veri\*factu:** obligatorio el 1/1/2027 para sociedades y el 1/7/2027 para autónomos (Real Decreto-ley 15/2025). Ver BILL-13.
- **Retención de IRPF:** depende de cómo esté dado de alta Manuel (actividad empresarial o profesional). Si hubiera que practicarla, Stripe no la resuelve bien: cerrar con el gestor antes del modo real (§10).
- **Condiciones del servicio:** el Checkout enlaza las condiciones y la privacidad de la plataforma (pendientes de abogado, `00-necesidades.md` §6) y pide aceptarlas (`consent_collection.terms_of_service`). Implementado tras `STRIPE_REQUIRE_TERMS=true`: Stripe exige antes la URL de las condiciones en la cuenta.

## 9. Requisitos no funcionales y tests clave

| Área | Requisito |
|---|---|
| Seguridad | Ningún dato de tarjeta o IBAN pasa por la plataforma. Claves solo en el servidor. Webhook con firma verificada |
| Entornos | Desarrollo y previews en modo prueba con la CLI de Stripe reenviando webhooks; producción en modo real. Nunca claves reales fuera de producción |
| Robustez | Llamadas a Stripe con `idempotencyKey` en las que crean objetos; nunca dentro de una transacción de BD (`CLAUDE.md` §11) |
| Dinero | Céntimos (`Int`), `EUR`; los totales con IVA los calcula Stripe y se guardan tal cual |
| Observabilidad | Sentry con `tenantId` en errores de webhook y de Checkout; alerta al superadmin si un webhook falla 3 veces seguidas |

Tests que nombran su ID:
- BILL-01: el seed dos veces deja el mismo catálogo.
- BILL-03: la primera factura del pack suma 299,00 € y la del piloto 149,00 €; la segunda, 95,59 € en el pack y 86,03 € en el piloto; la del mes 13 del piloto, 95,59 €. La de la web suelta: 299,00 € + 47,19 € = 346,19 €.
- BILL-05: añadir el tercer módulo deja un único *item* `pack_monthly`; quitar uno programa dos *items* sueltos.
- BILL-08: firma inválida → 400; mismo `event.id` dos veces → un solo cambio; eventos desordenados → estado final correcto.
- BILL-09: 15 días en `PAST_DUE` → `SUSPENDED`; un pago lo devuelve a `ACTIVE`.
- Aislamiento: el OWNER del tenant B no ve facturas ni plan del tenant A.

## 10. Preguntas abiertas

- [x] **Oferta del piloto** (19/11/2026): 250 € IVA incluido el primer mes con el pack completo; después, la cuota normal del pack.
- [x] **El alta del pack (499 € IVA incluido) incluye la primera cuota** (19/11/2026).
- [x] **Descuento del piloto** (19/11/2026): 10 % en la cuota durante el primer año.
- [x] **Alta de la web suelta** (19/11/2026): 499 € IVA incluido, importe fijo.
- [ ] **¿El alta de la web suelta incluye también el primer mes**, como la del pack? Esta spec asume que no.
- [ ] **Precios con y sin IVA en la web comercial:** todo se anuncia sin IVA salvo el alta del pack. ¿Mantenerlo así o pasar todo a "IVA incluido" (lo habitual al hablar con dueños de bares)?
- [ ] **Métodos de pago:** ¿tarjeta y SEPA, o solo SEPA para las cuotas?
- [ ] **Retención de IRPF** según el epígrafe de Manuel. Consultar al gestor.
- [ ] **Veri\*factu:** app de Stripe o programa del gestor (BILL-13). Con el aplazamiento al 6/10/2028 (RDL 43/2026, pendiente de convalidar) ya no corre para marzo de 2027: decidir con el gestor.
- [x] **Precio anual** (7/12/2026): de momento no se ofrece. Se retomará con datos del piloto.
- [ ] **Web desde el panel** (BILL-04, 7/12/2026): ¿de acuerdo en que la web no se añade sola desde el panel, sino que se pide (lleva alta y la hace Manuel)?
- [x] **Primer mes al añadir la web** (28/12/2026): si la web llega después, se paga el alta y las cuotas van aparte; el primer mes solo va incluido al contratar el pack de entrada.
- [x] **Precio del alta** (28/12/2026): 299 € IVA incluido, web suelta y pack (antes 499 €).
- [ ] **Alta del piloto** (28/12/2026): 149 € IVA incluido (antes 250 €). Manuel dudaba entre 149 € y 199 €.
- [ ] **Alta gratis del pack** (28/12/2026): no incluye el primer mes. ¿De acuerdo?
- [ ] **Pack sin alta al añadir** (BILL-04, 7/12/2026): llegar al pack añadiendo módulos no cobra `pack_setup`. ¿De acuerdo?
- [ ] **Bajas 48 h antes en Stripe** (BILL-06, 7/12/2026): el módulo se quita de la suscripción hasta 48 h antes del fin del periodo para que no entre en la renovación; en la plataforma sigue funcionando hasta la fecha.
- [ ] **Cortesía que pasa a pago** (5/12/2026): al pagarse un módulo que estaba activo sin pago se quita la cortesía. ¿De acuerdo?
- [ ] **Efectos de `SUSPENDED`** (00-plataforma §6): 503 del módulo en lo público y panel en solo lectura. Hoy un módulo suspendido se comporta como no contratado (404 en público, oferta en el panel).
