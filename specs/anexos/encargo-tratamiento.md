# Contrato de encargo de tratamiento (PLT-10)

**Estado:** índice sin texto, **pendiente del abogado** (7/12/2026). No se firma ni se enseña a ningún local hasta que el abogado lo redacte.

Cada local (responsable) firma con Cubierto (encargado) este contrato antes de usar las reservas con clientes reales: la plataforma guarda y trata los datos de sus comensales por cuenta del local. Lo exige el art. 28.3 del RGPD, que fija lo que tiene que decir como mínimo. Debajo, ese contenido mínimo y lo que la plataforma hace hoy en cada punto, para que el abogado lo tenga a mano. Los textos son suyos.

| Lo que pide el art. 28.3 | Qué hace hoy la plataforma (para el abogado) | Texto |
|---|---|---|
| Objeto, duración, naturaleza y finalidad del tratamiento | Reservas online y en sala, avisos por email y WhatsApp, fichas de cliente (RES-*) | [Pendiente] |
| Tipo de datos personales y categorías de interesados | Comensales: nombre, teléfono, email, comentarios, historial de reservas; alergias solo con consentimiento expreso (RES-13). Personal del local: email y nombre | [Pendiente] |
| Obligaciones y derechos del responsable | El local decide los usos (recordatorio, reseña, WhatsApp, novedades) en Ajustes | [Pendiente] |
| Tratar solo siguiendo instrucciones documentadas | — | [Pendiente] |
| Confidencialidad del personal | — | [Pendiente] |
| Medidas de seguridad (art. 32) | Aislamiento por local con RLS, datos en la UE (Neon Frankfurt, funciones en `fra1`), copias, Sentry sin datos personales (00-plataforma §9) | [Pendiente] |
| Subencargados: autorización y lista | Vercel, Neon, Resend; Meta y el VPS de n8n si el local activa WhatsApp (RES-20) | [Pendiente] |
| Ayudar al responsable con los derechos de los interesados | Superadmin → RGPD: exportar en JSON y anonimizar a petición (PLT-10); el local anonimiza desde la ficha (RES-13) | [Pendiente] |
| Ayudar con seguridad, brechas y evaluaciones de impacto | — | [Pendiente] |
| Fin del servicio: devolver o suprimir los datos | Anonimización automática a los 90 días de la baja de todos los módulos (PLT-10) | [Pendiente] |
| Información para demostrar el cumplimiento y auditorías | Registro en `AuditLog` | [Pendiente] |

**Dónde vivirá:** por decidir (anexo de las condiciones del servicio que se aceptan en el alta, o documento aparte que firma el local). Relacionado: `STRIPE_REQUIRE_TERMS` (05-pagos) y las condiciones del servicio pendientes (00-plataforma §10).
