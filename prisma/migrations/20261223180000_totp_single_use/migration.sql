-- ADR-076: paso del último código TOTP aceptado. Columna nueva y opcional: no toca datos ni permisos.
-- AlterTable
ALTER TABLE "user_mfa_secrets" ADD COLUMN     "last_totp_step" INTEGER;
