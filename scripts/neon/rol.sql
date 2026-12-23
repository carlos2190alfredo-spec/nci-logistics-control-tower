-- Rol de la app en Neon. Se crea por SQL: los roles creados en la consola heredan BYPASSRLS.
\getenv clave NCI_APP_PASSWORD
SELECT format('CREATE ROLE nci_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'clave')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nci_app')
\gexec
GRANT USAGE, CREATE ON SCHEMA public TO nci_app;
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'nci_app';
