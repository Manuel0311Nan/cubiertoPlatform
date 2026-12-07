# Recordatorio por WhatsApp con n8n (RES-20)

**Estado:** contrato construido en la plataforma el 7/12/2026. Falta montar el flujo de n8n y lo de Meta (requisitos de Manuel en `modulos/03-reservas.md`, RES-20).

La plataforma no habla con Meta. Pasa a n8n un mensaje de plantilla ya aprobada y n8n lo manda desde el número de avisos de Cubierto con la Cloud API de WhatsApp. n8n devuelve el estado de cada mensaje a la plataforma. Las dos direcciones van firmadas con el mismo secreto.

## 1. Lo que hay que preparar (Manuel)

1. VPS con n8n (`anexos/plan-vps-hostinger.md`) con HTTPS.
2. En Meta Business Suite: verificar Cubierto como empresa, crear la app de WhatsApp Business Platform y dar de alta un **número nuevo** solo para avisos (no el 614 de contacto, que se queda en la app de WhatsApp Business).
3. Crear y mandar a aprobar la plantilla del punto 4. Categoría *Utility*, idioma `es`.
4. Un token de sistema (usuario del sistema de Meta Business) con permiso `whatsapp_business_messaging`, y el `phone_number_id` del número de avisos. Se guardan como credenciales de n8n, nunca en la plataforma.
5. Generar el secreto compartido: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
6. En Vercel, **solo en el entorno Production**: `N8N_WEBHOOK_URL` (la URL del webhook de entrada de n8n, punto 3) y `N8N_WEBHOOK_SECRET`. En Preview no se ponen: así una preview nunca manda un WhatsApp de verdad. Sin ellas, en producción el interruptor sale como "Aún no disponible".
7. En n8n, la variable `CUBIERTO_WEBHOOK_SECRET` con el mismo secreto y `CUBIERTO_STATUS_URL = https://app.cubierto.site/api/webhooks/n8n`.

## 2. Firma (las dos direcciones)

Cabeceras:

- `x-cubierto-timestamp`: segundos Unix del momento del envío.
- `x-cubierto-signature`: `sha256=` + HMAC-SHA256 en hexadecimal de `<timestamp>.<cuerpo exacto>` con el secreto.

Quien recibe rechaza la petición si la firma no cuadra o si la hora se aleja más de 5 minutos de la suya. En n8n se comprueba con un nodo Code (`crypto.createHmac('sha256', secreto).update(ts + '.' + body).digest('hex')`) sobre el cuerpo en crudo (opción *Raw body* del nodo Webhook).

## 3. De la plataforma a n8n

`POST N8N_WEBHOOK_URL`, cabecera `Idempotency-Key` y cuerpo:

```json
{
  "type": "whatsapp.template",
  "idempotencyKey": "wa_reminder_<id de la reserva>",
  "to": "+34612345678",
  "template": "reserva_recordatorio",
  "language": "es",
  "params": ["Casa Brezo", "viernes, 18 de diciembre", "14:00", "4", "https://app.cubierto.site/r/casa-brezo/cancelar/<token>"]
}
```

- **Idempotencia:** si llega dos veces la misma `idempotencyKey` (un reintento del outbox), n8n no manda un segundo mensaje: guarda las claves de los últimos 7 días (tabla o *Data store* de n8n) y responde 200 sin mandar.
- **Respuestas de n8n:** 2xx cuando Meta acepta el mensaje (o la clave ya estaba). 5xx o 429 si Meta o n8n fallan por algo pasajero: la plataforma reintenta a los 1, 5, 15 y 60 minutos. 4xx si el mensaje no vale (número que no es de WhatsApp, firma mala): no se reintenta.
- **Llamada a Meta:** `POST https://graph.facebook.com/<versión>/<phone_number_id>/messages` con `messaging_product: "whatsapp"`, `to` sin el `+`, `type: "template"`, `template.name`, `template.language.code = "es"` y un componente `body` con los `params` como `text` en orden. Guardar el `wamid` que devuelve junto a la `idempotencyKey`, para el punto 5.
- n8n no guarda el teléfono más allá de esos 7 días ni lo escribe en sus registros de ejecución (desactivar "Save successful executions" en este flujo).

## 4. Plantilla `reserva_recordatorio`

Categoría *Utility*, idioma español (`es`). Meta no deja empezar ni acabar el texto con una variable.

> Hola. Te recordamos tu reserva en {{1}}: {{2}}, a las {{3}}, para {{4}} personas. Si no podéis venir, cancélala en {{5}} y el local podrá dar la mesa a otra persona. Gracias.

Ejemplos para la revisión de Meta: `Casa Brezo`, `viernes, 18 de diciembre`, `14:00`, `4`, `https://app.cubierto.site/r/casa-brezo/cancelar/abc`.

Coste: tarifa de Meta por mensaje de plantilla *utility* en España, **a confirmar** antes de activar (unos 2 céntimos). Cupo: 300 al mes por local, que controla la plataforma.

## 5. De n8n a la plataforma: estados

Meta avisa a n8n de cada cambio (`sent`, `delivered`, `read`, `failed`) por el webhook de la app. n8n busca la `idempotencyKey` por el `wamid` y llama a `CUBIERTO_STATUS_URL`, firmado como en el punto 2:

```json
{ "type": "whatsapp.status", "id": "<wamid>:<estado>", "eventId": "wa_reminder_<id de la reserva>", "status": "delivered", "errorCode": "131026" }
```

- `id` es único por estado: la plataforma lo apunta en `ProcessedWebhook` y un estado repetido se ignora.
- `errorCode` solo con `failed` (el código de Meta). Nunca el teléfono ni el texto.
- La plataforma responde 200 (`recorded`, `duplicate` o `unknown_event`), 400 si la firma o el cuerpo no valen y 500 si falla algo suyo (n8n puede reintentar).
- El estado queda en el historial de la reserva (`ReservationEvent` `whatsapp_<estado>`). Un `failed` avisa a Sentry con el código. No se reintenta por email: el recordatorio por email ya salió.

## 6. Respuestas al número de avisos

Si un comensal escribe al número, n8n contesta una vez con un mensaje de texto libre (gratis dentro de la ventana de 24 h que abre su mensaje): "Este número solo envía avisos. Para cambiar tu reserva usa el enlace del mensaje o llama al local." No guarda el contenido.

## 7. Probar

1. En local, sin `N8N_*`: marcar el interruptor en Ajustes → Reservas → Avisos, reservar en `/r/<slug>` marcando la casilla y llamar al cron (`curl -H "Authorization: Bearer $CRON_SECRET" http://app.localhost:3000/api/cron/daily`) con una reserva para mañana hecha con más de 24 h: el mensaje sale en la consola de `pnpm dev` como `[whatsapp]`.
2. Con n8n: el modo *test* del webhook de n8n y el número de prueba que da Meta (solo manda a 5 números verificados), antes del número de avisos real.
