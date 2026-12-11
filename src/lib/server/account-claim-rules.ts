/**
 * Reglas puras de quién puede quedarse con una cuenta que ya existe (ADR-061, SEG-01). Archivo SIN "use server".
 *
 * Una cuenta que nadie ha reclamado (correo nunca verificado: ni enlace de verificación, ni restablecimiento, ni
 * invitación aceptada) pudo ser creada por otra empresa con la contraseña que esa empresa eligió. Nunca se entrega
 * como cuenta de propietario sin dejarla en blanco primero.
 */

export type ExistingAccount = {
  emailVerified: boolean;
  active: boolean;
  /** Cuenta del personal de la plataforma: no se toca desde el alta de empresas. */
  isPlatformStaff: boolean;
};

export type OwnerAccountPlan =
  /** El correo no tiene cuenta: se crea con contraseña inutilizable y enlace para definirla. */
  | { action: "CREATE" }
  /** La persona ya reclamó su cuenta (verificó el correo): se vincula y conserva su contraseña y su MFA. */
  | { action: "LINK_CLAIMED" }
  /** Cuenta sin reclamar: se vincula, pero antes se anula su contraseña, su MFA y sus sesiones y recibe enlace. */
  | { action: "LINK_AFTER_RESET" }
  | { action: "REFUSE"; reason: "PLATFORM_STAFF" | "INACTIVE" };

/** Qué hacer con el correo del propietario al dar de alta una empresa (lo decide la plataforma). */
export function planOwnerAccount(
  account: ExistingAccount | null,
): OwnerAccountPlan {
  if (!account) return { action: "CREATE" };
  if (account.isPlatformStaff)
    return { action: "REFUSE", reason: "PLATFORM_STAFF" };
  if (!account.active) return { action: "REFUSE", reason: "INACTIVE" };
  return account.emailVerified
    ? { action: "LINK_CLAIMED" }
    : { action: "LINK_AFTER_RESET" };
}

/**
 * Alta directa de un usuario por el administrador de una empresa. Un correo que ya tiene cuenta nunca se vincula
 * desde aquí (D6): la persona acepta una invitación con su propia sesión. La contraseña nunca la elige el
 * administrador.
 */
export function canAdminCreateUserDirectly(account: {
  exists: boolean;
}): boolean {
  return !account.exists;
}
