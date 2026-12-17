-- Test-only credentials. Never reuse outside the throwaway test container.
CREATE ROLE platform_owner LOGIN PASSWORD 'owner';
CREATE ROLE platform_app LOGIN PASSWORD 'app' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
CREATE DATABASE platform_test OWNER platform_owner;
\connect platform_test
GRANT USAGE ON SCHEMA public TO platform_app;
ALTER DEFAULT PRIVILEGES FOR ROLE platform_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO platform_app;
ALTER DEFAULT PRIVILEGES FOR ROLE platform_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO platform_app;
