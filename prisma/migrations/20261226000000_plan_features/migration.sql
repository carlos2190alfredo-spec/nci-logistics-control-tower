-- AUTZ-06 (ADR-084): aplicar las funciones según el plan. Solo datos; no cambia el esquema.

-- 1. Starter no incluye reportes PDF. `upsertTenantPlans` no toca planes que ya existen, por eso va aquí. Las demás
--    funciones que Starter no incluye no tienen columna: están en src/lib/server/plan-features.ts.
UPDATE "tenant_plans" SET "reports_enabled" = false WHERE "code" = 'STARTER';

-- 2. Las empresas que ya existen conservan todo: una concesión `grant.<función>` por cada función que depende del plan
--    y por los topes de usuarios y conductores, que antes no se aplicaban. Vehículos y clientes siguen como estaban.
--    En una base nueva no hay empresas y no inserta nada.
INSERT INTO "tenant_features" ("id", "tenant_id", "key", "enabled")
SELECT gen_random_uuid(), t."id", 'grant.' || g."name", true
FROM "tenants" t
CROSS JOIN (
  VALUES ('portal'), ('driver_app'), ('notifications'), ('reports'), ('finance'), ('containers'), ('hazmat'), ('tracking'),
         ('users'), ('drivers')
) AS g("name")
ON CONFLICT ("tenant_id", "key") DO UPDATE SET "enabled" = true;
