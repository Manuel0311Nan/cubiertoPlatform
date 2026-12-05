/** Piezas comunes de los emails de la plataforma. Colores de la marca Cubierto (specs/diseno/README.md §2). */

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Email con un título, un párrafo, un botón con su enlace (y el enlace en texto) y una nota final. */
export function actionEmailHtml(content: {
  title: string;
  body: string;
  cta: string;
  url: string;
  fallback: string;
  footer: string;
  /** Un segundo paso con su propio botón, p. ej. el pago del alta en la invitación (BILL-03). */
  extra?: { body: string; cta: string; url: string };
}): string {
  const href = escapeHtml(content.url);
  const extra = content.extra
    ? `
      <p style="margin:0 0 16px;font-size:16px;line-height:1.5">${escapeHtml(content.extra.body)}</p>
      <p style="margin:0 0 24px"><a href="${escapeHtml(content.extra.url)}" style="display:inline-block;background:#1D4A3A;color:#FFFFFF;font-weight:700;font-size:17px;padding:15px 24px;border-radius:999px;text-decoration:none">${escapeHtml(content.extra.cta)}</a></p>`
    : "";
  return `<!doctype html>
<html lang="es">
<body style="margin:0;background:#F7F8F5;font-family:'Bricolage Grotesque',Helvetica,Arial,sans-serif;color:#14281F">
  <div style="max-width:480px;margin:0 auto;padding:32px 20px">
    <div style="background:#FFFFFF;border:1px solid #C9D6CF;border-radius:16px;padding:32px">
      <p style="margin:0 0 24px;font-size:20px;font-weight:800;letter-spacing:-0.03em;color:#1D4A3A">cubierto</p>
      <h1 style="margin:0 0 12px;font-size:26px;line-height:1.1;letter-spacing:-0.03em">${escapeHtml(content.title)}</h1>
      <p style="margin:0 0 24px;font-size:16px;line-height:1.5">${escapeHtml(content.body)}</p>
      <p style="margin:0 0 24px"><a href="${href}" style="display:inline-block;background:#E8A317;color:#14281F;font-weight:700;font-size:17px;padding:15px 24px;border-radius:999px;text-decoration:none">${escapeHtml(content.cta)}</a></p>
      <p style="margin:0 0 6px;font-size:13px;line-height:1.4;color:#4B6158">${escapeHtml(content.fallback)}</p>
      <p style="margin:0 0 24px;font-size:13px;line-height:1.4;word-break:break-all"><a href="${href}" style="color:#1D4A3A">${href}</a></p>${extra}
      <p style="margin:0;font-size:13px;line-height:1.4;color:#4B6158">${escapeHtml(content.footer)}</p>
    </div>
  </div>
</body>
</html>`;
}

export interface NoticeEmailContent {
  /** Encima del título, en pequeño: el local que escribe (o "cubierto" en los avisos de la plataforma). */
  brand: string;
  title: string;
  paragraphs: string[];
  /** Tabla de datos: día, hora, personas… */
  rows: [label: string, value: string][];
  cta?: { label: string; url: string; fallback: string };
  /** Enlaces secundarios, cada uno con su frase delante. */
  links: { intro: string; label: string; url: string }[];
  footer: string[];
}

/** Email de aviso con datos en tabla (reservas, RES-03 a RES-06 y RES-19). Mismo estilo que `actionEmailHtml`. */
export function noticeEmailHtml(content: NoticeEmailContent): string {
  const p = (text: string, style = "margin:0 0 16px;font-size:16px;line-height:1.5") => `<p style="${style}">${escapeHtml(text)}</p>`;
  const rows = content.rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:6px 16px 6px 0;font-size:14px;color:#4B6158;vertical-align:top">${escapeHtml(label)}</td><td style="padding:6px 0;font-size:16px;font-weight:700;white-space:pre-line">${escapeHtml(value)}</td></tr>`,
    )
    .join("");
  const cta = content.cta
    ? `<p style="margin:8px 0 16px"><a href="${escapeHtml(content.cta.url)}" style="display:inline-block;background:#E8A317;color:#14281F;font-weight:700;font-size:17px;padding:15px 24px;border-radius:999px;text-decoration:none">${escapeHtml(content.cta.label)}</a></p>
      <p style="margin:0 0 6px;font-size:13px;line-height:1.4;color:#4B6158">${escapeHtml(content.cta.fallback)}</p>
      <p style="margin:0 0 24px;font-size:13px;line-height:1.4;word-break:break-all"><a href="${escapeHtml(content.cta.url)}" style="color:#1D4A3A">${escapeHtml(content.cta.url)}</a></p>`
    : "";
  const links = content.links
    .map(
      (link) =>
        `<p style="margin:0 0 16px;font-size:15px;line-height:1.5">${escapeHtml(link.intro)} <a href="${escapeHtml(link.url)}" style="color:#1D4A3A;font-weight:700">${escapeHtml(link.label)}</a></p>`,
    )
    .join("");
  return `<!doctype html>
<html lang="es">
<body style="margin:0;background:#F7F8F5;font-family:'Bricolage Grotesque',Helvetica,Arial,sans-serif;color:#14281F">
  <div style="max-width:520px;margin:0 auto;padding:32px 20px">
    <div style="background:#FFFFFF;border:1px solid #C9D6CF;border-radius:16px;padding:32px">
      <p style="margin:0 0 24px;font-size:18px;font-weight:800;letter-spacing:-0.02em;color:#1D4A3A">${escapeHtml(content.brand)}</p>
      <h1 style="margin:0 0 12px;font-size:26px;line-height:1.1;letter-spacing:-0.03em">${escapeHtml(content.title)}</h1>
      ${content.paragraphs.map((text) => p(text)).join("")}
      ${rows ? `<table role="presentation" style="border-collapse:collapse;margin:0 0 20px">${rows}</table>` : ""}
      ${cta}
      ${links}
      ${content.footer.map((text) => p(text, "margin:0 0 8px;font-size:13px;line-height:1.4;color:#4B6158")).join("")}
    </div>
  </div>
</body>
</html>`;
}

/** Versión en texto del mismo aviso, para clientes de correo sin HTML. */
export function noticeEmailText(content: NoticeEmailContent): string {
  return [
    content.title,
    "",
    ...content.paragraphs.flatMap((text) => [text, ""]),
    ...content.rows.map(([label, value]) => `${label}: ${value.replaceAll("\n", ", ")}`),
    "",
    ...(content.cta ? [`${content.cta.label}: ${content.cta.url}`, ""] : []),
    ...content.links.flatMap((link) => [`${link.intro} ${link.label}: ${link.url}`.trim(), ""]),
    ...content.footer,
  ].join("\n");
}
