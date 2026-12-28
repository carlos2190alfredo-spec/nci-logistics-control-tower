const BRAND_COLOR = "#0f172a";
const ACCENT_COLOR = "#2563eb";
const BG_COLOR = "#f8fafc";
const CARD_BG = "#ffffff";
const TEXT_COLOR = "#1e293b";
const MUTED_COLOR = "#64748b";
const BORDER_COLOR = "#e2e8f0";

/**
 * Escapa HTML. TODO valor que no sea una constante de plantilla (nombres de
 * usuario, empresa, rol, quien invita, URLs) pasa por aqui antes de entrar al
 * HTML: los valores los eligen administradores de tenant y el correo sale del
 * dominio de la plataforma.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Colapsa saltos de linea y caracteres de control: para asuntos y cuerpos de texto plano. */
export function toSingleLine(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();
}

/** Solo http(s): cualquier otro esquema (javascript:, data:) se descarta. */
function safeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? url
      : "#";
  } catch {
    return "#";
  }
}

/** Valor de usuario listo para HTML. */
const h = (value: string) => escapeHtml(toSingleLine(value));

function layout(content: string): string {
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:${BG_COLOR};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" style="background:${BG_COLOR};padding:40px 20px">
<tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%">
  <tr><td style="background:${BRAND_COLOR};padding:24px 32px;border-radius:12px 12px 0 0">
    <table width="100%"><tr>
      <td style="color:#fff;font-size:18px;font-weight:700;letter-spacing:0.5px">NCI Logistics Control Tower</td>
      <td align="right" style="color:rgba(255,255,255,0.7);font-size:12px">NCI Automation</td>
    </tr></table>
  </td></tr>
  <tr><td style="background:${CARD_BG};padding:32px;border:1px solid ${BORDER_COLOR};border-top:none">
    ${content}
  </td></tr>
  <tr><td style="padding:20px 32px;text-align:center">
    <p style="margin:0;font-size:12px;color:${MUTED_COLOR}">Este correo fue enviado automáticamente por NCI Logistics Control Tower.</p>
    <p style="margin:4px 0 0;font-size:12px;color:${MUTED_COLOR}">Tecnología de NCI Automation &mdash; Panamá</p>
  </td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

function button(text: string, url: string): string {
  return `<table cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td>
    <a href="${escapeHtml(safeUrl(url))}" style="display:inline-block;background:${ACCENT_COLOR};color:#fff;padding:14px 32px;border-radius:8px;font-size:15px;font-weight:600;text-decoration:none;letter-spacing:0.3px">${h(text)}</a>
  </td></tr></table>`;
}

function infoBox(items: { label: string; value: string }[]): string {
  const rows = items
    .map(
      (i) =>
        `<tr><td style="padding:8px 12px;font-size:13px;color:${MUTED_COLOR};border-bottom:1px solid ${BORDER_COLOR}">${h(i.label)}</td><td style="padding:8px 12px;font-size:13px;font-weight:600;color:${TEXT_COLOR};border-bottom:1px solid ${BORDER_COLOR}">${h(i.value)}</td></tr>`,
    )
    .join("");
  return `<table width="100%" cellpadding="0" cellspacing="0" style="background:${BG_COLOR};border:1px solid ${BORDER_COLOR};border-radius:8px;margin:16px 0">${rows}</table>`;
}

type EmailContent = { subject: string; html: string; text: string };

/**
 * Bloque de acceso de una cuenta nueva. Nunca incluye una contrasena: la
 * persona define la suya con un enlace de un solo uso (flujo de restablecimiento).
 */
function accessBlock(opts: {
  setPasswordUrl?: string;
  setPasswordTtlHours?: number;
  loginUrl?: string;
}): string {
  if (opts.setPasswordUrl) {
    const ttl = opts.setPasswordTtlHours
      ? `El enlace es de un solo uso y expira en ${opts.setPasswordTtlHours} horas.`
      : "El enlace es de un solo uso.";
    return `
    <p style="margin:0 0 4px;font-size:14px;color:${TEXT_COLOR};line-height:1.5">
      Para entrar por primera vez, defina su contraseña con el siguiente enlace:
    </p>
    ${button("Establecer mi contraseña", opts.setPasswordUrl)}
    <p style="margin:0 0 16px;font-size:12px;color:${MUTED_COLOR}">${h(ttl)}</p>`;
  }
  return `
    <p style="margin:0 0 16px;font-size:14px;color:${TEXT_COLOR};line-height:1.5">
      Inicie sesión con su contraseña actual${opts.loginUrl ? ` en <a href="${escapeHtml(safeUrl(opts.loginUrl))}" style="color:${ACCENT_COLOR}">${h(opts.loginUrl)}</a>` : ""}.
    </p>`;
}

function accessText(opts: {
  setPasswordUrl?: string;
  setPasswordTtlHours?: number;
  loginUrl?: string;
}): string[] {
  if (opts.setPasswordUrl) {
    return [
      `Defina su contraseña (enlace de un solo uso${opts.setPasswordTtlHours ? `, expira en ${opts.setPasswordTtlHours} horas` : ""}):`,
      opts.setPasswordUrl,
    ];
  }
  return [
    `Inicie sesión con su contraseña actual${opts.loginUrl ? `: ${opts.loginUrl}` : "."}`,
  ];
}

export function welcomeTenantOwnerEmail(opts: {
  ownerName: string;
  tenantName: string;
  loginUrl: string;
  /** Se omite si el correo ya estaba verificado. */
  verifyUrl?: string;
  /** Se omite si la cuenta ya existia: conserva su contrasena. */
  setPasswordUrl?: string;
  setPasswordTtlHours?: number;
}): EmailContent {
  const subject = `Bienvenido a ${toSingleLine(opts.tenantName)} — NCI Logistics Control Tower`;
  const html = layout(`
    <h1 style="margin:0 0 8px;font-size:22px;color:${TEXT_COLOR}">Bienvenido, ${h(opts.ownerName)}</h1>
    <p style="margin:0 0 20px;font-size:15px;color:${MUTED_COLOR};line-height:1.6">
      Su cuenta de <strong>${h(opts.tenantName)}</strong> ha sido creada exitosamente en NCI Logistics Control Tower.
    </p>
    ${infoBox([
      { label: "Empresa", value: opts.tenantName },
      { label: "Rol", value: "Propietario (Owner)" },
    ])}
    ${accessBlock(opts)}
    ${opts.verifyUrl ? `<p style="margin:0 0 4px;font-size:14px;color:${TEXT_COLOR};line-height:1.5">Confirme también su correo electrónico:</p>${button("Verificar mi correo electrónico", opts.verifyUrl)}` : ""}
    <p style="margin:16px 0 0;font-size:13px;color:${MUTED_COLOR};line-height:1.5">
      <strong>Importante:</strong> Después de iniciar sesión por primera vez, se le pedira configurar la
      autenticación de dos factores (MFA) para proteger su cuenta. Necesitará una aplicación autenticadora
      como Google Authenticator o Authy.
    </p>
    <hr style="border:none;border-top:1px solid ${BORDER_COLOR};margin:24px 0">
    <p style="margin:0;font-size:12px;color:${MUTED_COLOR}">
      Si no solicitó esta cuenta, ignore este correo. El enlace de verificación expira en 48 horas.
    </p>
  `);
  const text = [
    `Bienvenido, ${toSingleLine(opts.ownerName)}`,
    ``,
    `Su cuenta de ${toSingleLine(opts.tenantName)} ha sido creada en NCI Logistics Control Tower.`,
    ``,
    ...accessText(opts),
    ...(opts.verifyUrl ? [``, `Verifique su correo: ${opts.verifyUrl}`] : []),
    ``,
    `Después de iniciar sesión, configure la autenticación de dos factores (MFA).`,
  ].join("\n");
  return { subject, html, text };
}

export function welcomeUserEmail(opts: {
  userName: string;
  tenantName: string;
  role: string;
  invitedBy: string;
  loginUrl?: string;
  verifyUrl: string;
  setPasswordUrl?: string;
  setPasswordTtlHours?: number;
}): EmailContent {
  const subject = `Ha sido agregado a ${toSingleLine(opts.tenantName)} — NCI Logistics Control Tower`;
  const html = layout(`
    <h1 style="margin:0 0 8px;font-size:22px;color:${TEXT_COLOR}">Hola, ${h(opts.userName)}</h1>
    <p style="margin:0 0 20px;font-size:15px;color:${MUTED_COLOR};line-height:1.6">
      <strong>${h(opts.invitedBy)}</strong> le ha agregado al equipo de <strong>${h(opts.tenantName)}</strong>
      en NCI Logistics Control Tower.
    </p>
    ${infoBox([
      { label: "Empresa", value: opts.tenantName },
      { label: "Rol", value: opts.role },
    ])}
    ${accessBlock(opts)}
    <p style="margin:0 0 4px;font-size:14px;color:${TEXT_COLOR};line-height:1.5">Confirme también su correo electrónico:</p>
    ${button("Verificar mi correo electrónico", opts.verifyUrl)}
    <p style="margin:16px 0 0;font-size:13px;color:${MUTED_COLOR};line-height:1.5">
      Se recomienda configurar la autenticación de dos factores desde <strong>Seguridad</strong> en su perfil.
    </p>
    <hr style="border:none;border-top:1px solid ${BORDER_COLOR};margin:24px 0">
    <p style="margin:0;font-size:12px;color:${MUTED_COLOR}">
      Si no esperaba este correo, puede ignorarlo. El enlace de verificación expira en 48 horas.
    </p>
  `);
  const text = [
    `Hola, ${toSingleLine(opts.userName)}`,
    ``,
    `${toSingleLine(opts.invitedBy)} le ha agregado a ${toSingleLine(opts.tenantName)} con el rol ${toSingleLine(opts.role)}.`,
    ``,
    ...accessText(opts),
    ``,
    `Verifique su correo: ${opts.verifyUrl}`,
  ].join("\n");
  return { subject, html, text };
}

export function welcomeCustomerEmail(opts: {
  userName: string;
  /** Empresa de transporte que da el acceso. */
  tenantName: string;
  /** Cliente (empresa) al que pertenece el usuario del portal. */
  customerName: string;
  loginUrl?: string;
  verifyUrl: string;
  setPasswordUrl?: string;
  setPasswordTtlHours?: number;
}): EmailContent {
  const subject = `Acceso al portal de ${toSingleLine(opts.tenantName)} — NCI Logistics Control Tower`;
  const html = layout(`
    <h1 style="margin:0 0 8px;font-size:22px;color:${TEXT_COLOR}">Hola, ${h(opts.userName)}</h1>
    <p style="margin:0 0 20px;font-size:15px;color:${MUTED_COLOR};line-height:1.6">
      <strong>${h(opts.tenantName)}</strong> le dio acceso a su portal para consultar y solicitar servicios de
      <strong>${h(opts.customerName)}</strong>.
    </p>
    ${accessBlock(opts)}
    <p style="margin:0 0 4px;font-size:14px;color:${TEXT_COLOR};line-height:1.5">Confirme también su correo electrónico:</p>
    ${button("Verificar mi correo electrónico", opts.verifyUrl)}
    <hr style="border:none;border-top:1px solid ${BORDER_COLOR};margin:24px 0">
    <p style="margin:0;font-size:12px;color:${MUTED_COLOR}">
      Si no esperaba este correo, puede ignorarlo: no se crea ninguna contraseña hasta que usted abra el enlace.
    </p>
  `);
  const text = [
    `Hola, ${toSingleLine(opts.userName)}`,
    ``,
    `${toSingleLine(opts.tenantName)} le dio acceso a su portal para consultar y solicitar servicios de ${toSingleLine(opts.customerName)}.`,
    ``,
    ...accessText(opts),
    ``,
    `Verifique su correo: ${opts.verifyUrl}`,
  ].join("\n");
  return { subject, html, text };
}

export function emailVerificationEmail(opts: {
  userName: string;
  verifyUrl: string;
}): EmailContent {
  const subject = "Verifique su correo — NCI Logistics Control Tower";
  const html = layout(`
    <h1 style="margin:0 0 8px;font-size:22px;color:${TEXT_COLOR}">Verificación de correo</h1>
    <p style="margin:0 0 20px;font-size:15px;color:${MUTED_COLOR};line-height:1.6">
      Hola ${h(opts.userName)}, haga clic en el siguiente boton para confirmar su dirección de correo electrónico.
    </p>
    ${button("Verificar correo electrónico", opts.verifyUrl)}
    <p style="margin:16px 0 0;font-size:12px;color:${MUTED_COLOR}">
      Si no solicitó esta verificación, ignore este correo. El enlace expira en 48 horas.
    </p>
  `);
  const text = [
    `Verificación de correo`,
    ``,
    `Hola ${toSingleLine(opts.userName)}, verifique su correo: ${opts.verifyUrl}`,
  ].join("\n");
  return { subject, html, text };
}

export function invitationEmail(opts: {
  tenantName: string;
  role: string;
  invitedBy: string;
  inviteUrl: string;
  expiresInHours: number;
}): EmailContent {
  const subject = `Invitación a ${toSingleLine(opts.tenantName)} — NCI Logistics Control Tower`;
  const html = layout(`
    <h1 style="margin:0 0 8px;font-size:22px;color:${TEXT_COLOR}">Invitación al equipo</h1>
    <p style="margin:0 0 20px;font-size:15px;color:${MUTED_COLOR};line-height:1.6">
      <strong>${h(opts.invitedBy)}</strong> le invita a unirse a <strong>${h(opts.tenantName)}</strong>
      en NCI Logistics Control Tower.
    </p>
    ${infoBox([
      { label: "Empresa", value: opts.tenantName },
      { label: "Rol asignado", value: opts.role },
      { label: "Invitado por", value: opts.invitedBy },
    ])}
    ${button("Aceptar invitación", opts.inviteUrl)}
    <hr style="border:none;border-top:1px solid ${BORDER_COLOR};margin:24px 0">
    <p style="margin:0;font-size:12px;color:${MUTED_COLOR}">
      Este enlace expira en ${Number(opts.expiresInHours)} horas. Si no esperaba esta invitación, puede ignorar este correo.
    </p>
  `);
  const text = [
    `${toSingleLine(opts.invitedBy)} le invita a ${toSingleLine(opts.tenantName)} con el rol ${toSingleLine(opts.role)}.`,
    ``,
    `Acepte la invitación: ${opts.inviteUrl}`,
    ``,
    `Expira en ${Number(opts.expiresInHours)} horas.`,
  ].join("\n");
  return { subject, html, text };
}

/**
 * Primer correo del seguimiento (ADR-043): lleva el enlace. El token solo existe en este correo y en la
 * pantalla de quien creó el enlace; en la base queda únicamente su hash, así que los correos de hito
 * posteriores NO pueden repetirlo (remiten a este mensaje).
 */
export function trackingLinkEmail(opts: {
  tenantName: string;
  reference: string;
  statusLabel: string;
  trackingUrl: string;
  expiresInDays: number;
}): EmailContent {
  const subject = `Seguimiento de su envío ${toSingleLine(opts.reference)} — ${toSingleLine(opts.tenantName)}`;
  const html = layout(`
    <h1 style="margin:0 0 8px;font-size:22px;color:${TEXT_COLOR}">Siga su envío</h1>
    <p style="margin:0 0 20px;font-size:15px;color:${MUTED_COLOR};line-height:1.6">
      <strong>${h(opts.tenantName)}</strong> le comparte el seguimiento de su envío. Con el enlace puede ver el estado sin crear una cuenta.
    </p>
    ${infoBox([
      { label: "Envío", value: opts.reference },
      { label: "Estado actual", value: opts.statusLabel },
    ])}
    ${button("Ver el estado de mi envío", opts.trackingUrl)}
    <hr style="border:none;border-top:1px solid ${BORDER_COLOR};margin:24px 0">
    <p style="margin:0;font-size:12px;color:${MUTED_COLOR}">
      Le avisaremos por correo cuando su envío sea confirmado, salga en ruta y sea entregado. El enlace es personal: no lo comparta.
      Vence en ${Number(opts.expiresInDays)} días. Si no esperaba este mensaje, puede ignorarlo.
    </p>
  `);
  const text = [
    `${toSingleLine(opts.tenantName)} le comparte el seguimiento de su envío ${toSingleLine(opts.reference)}.`,
    `Estado actual: ${toSingleLine(opts.statusLabel)}.`,
    ``,
    `Ver el estado: ${opts.trackingUrl}`,
    ``,
    `Le avisaremos cuando sea confirmado, salga en ruta y sea entregado. El enlace es personal: no lo comparta. Vence en ${Number(opts.expiresInDays)} días.`,
  ].join("\n");
  return { subject, html, text };
}

/** Correo de hito (confirmado, en ruta, entregado). Sin enlace: remite al primer correo (ver `trackingLinkEmail`). */
export function trackingMilestoneEmail(opts: {
  tenantName: string;
  reference: string;
  headline: string;
  detail: string;
}): EmailContent {
  const subject = `${toSingleLine(opts.headline)} — ${toSingleLine(opts.reference)}`;
  const html = layout(`
    <h1 style="margin:0 0 8px;font-size:22px;color:${TEXT_COLOR}">${h(opts.headline)}</h1>
    <p style="margin:0 0 20px;font-size:15px;color:${MUTED_COLOR};line-height:1.6">${h(opts.detail)}</p>
    ${infoBox([
      { label: "Envío", value: opts.reference },
      { label: "Empresa", value: opts.tenantName },
    ])}
    <p style="margin:16px 0 0;font-size:13px;color:${MUTED_COLOR};line-height:1.6">
      Para ver el detalle, abra el enlace del correo «Seguimiento de su envío ${h(opts.reference)}» que le enviamos antes.
    </p>
  `);
  const text = [
    toSingleLine(opts.headline),
    toSingleLine(opts.detail),
    ``,
    `Envío: ${toSingleLine(opts.reference)} (${toSingleLine(opts.tenantName)}).`,
    `Para ver el detalle, abra el enlace del correo «Seguimiento de su envío ${toSingleLine(opts.reference)}» que le enviamos antes.`,
  ].join("\n");
  return { subject, html, text };
}

/**
 * Aviso de un cambio en una solicitud o un viaje, al cliente o al conductor. Sin enlaces y sin hora de llegada
 * (ADR-058). Todo lo que llega aquí lo escribió una persona: se escapa.
 */
export function partyNoticeEmail(opts: {
  tenantName: string;
  headline: string;
  paragraphs: string[];
}): EmailContent {
  const subject = `${toSingleLine(opts.headline)} — ${toSingleLine(opts.tenantName)}`;
  const html = layout(`
    <h1 style="margin:0 0 16px;font-size:22px;color:${TEXT_COLOR}">${h(opts.headline)}</h1>
    ${opts.paragraphs.map((paragraph) => `<p style="margin:0 0 12px;font-size:15px;color:${TEXT_COLOR};line-height:1.6">${h(paragraph)}</p>`).join("")}
    <p style="margin:16px 0 0;font-size:13px;color:${MUTED_COLOR}">${h(opts.tenantName)}</p>
  `);
  const text = [
    toSingleLine(opts.headline),
    ``,
    ...opts.paragraphs.map(toSingleLine),
    ``,
    toSingleLine(opts.tenantName),
  ].join("\n");
  return { subject, html, text };
}
