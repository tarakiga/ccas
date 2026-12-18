# Platform backend guide

The multi-tenant platform lives in `backend/app/platform/` and is served under `/api/v2`. The
old shipment app (`app/models`, `/api/v1`, `tests/unit`, `tests/integration`) is untouched and
keeps working beside it. Every platform table belongs to one organisation and is protected by
row-level security (RLS).

All commands below run from `backend/` unless noted. Examples use Git Bash; on PowerShell set
environment variables with `$env:NAME = "value"`.

## 1. Test database

Platform tests need a throwaway Postgres 15 with two roles: an owner (`platform_owner`, owns the
tables, has `BYPASSRLS`) and a runtime role (`platform_app`, `NOBYPASSRLS`, data access only).
`tests/platform/db/init.sql` creates them (test-only passwords).

```bash
docker compose -f docker-compose.test.yml up -d      # port 55432, database platform_test
docker compose -f docker-compose.test.yml ps         # wait until "healthy"
docker compose -f docker-compose.test.yml down -v    # throw it away
```

## 2. Python environment

Python 3.12.

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt -r requirements-platform.txt   # Windows
# .venv/bin/python -m pip install -r requirements.txt -r requirements-platform.txt     # Linux/macOS
```

## 3. Tests

```bash
.venv/Scripts/python -m pytest tests/platform -v                    # platform suite
.venv/Scripts/python -m pytest tests/unit tests/integration -q      # legacy suite
```

The platform conftest supplies dummy values for the old settings, connects to the test database
on port 55432, refuses any database not called `platform_test`, and runs
`alembic upgrade head` as the owner at session start. Run the two suites separately.

## 4. Demo data

```bash
export DATABASE_URL=postgresql://platform_owner:owner@localhost:55432/platform_test
export PLATFORM_OWNER_DATABASE_URL=$DATABASE_URL
export DEBUG=true
# plus the other required legacy settings: REDIS_URL, AUTH0_DOMAIN, AUTH0_AUDIENCE, SMTP_*
.venv/Scripts/python -m alembic upgrade head
.venv/Scripts/python -m app.platform.seed --subdomain demo
```

This creates one organisation (`demo`) with three branches (a warehouse and two showrooms),
people for every role of the `starter` template (all on `example.test` addresses), one
workspace and ten items: two finished, two on schedule, and open steps that are due today and
late at each escalation level, so the first escalation run raises alerts at levels 1 to 4. It
works through the real services, with a fake identity provider, so nothing is sent to Auth0.

- Without `--reset`, an existing subdomain stops the command with exit code 1.
- `--reset` deletes that organisation (including its audit entries; demo data only) and seeds
  it again.
- The command refuses to run when `DEBUG` is off, unless `--force` is passed.

## 5. Running the API

```bash
export DATABASE_URL=postgresql://platform_owner:...@localhost:5432/platform      # owner: Alembic
export PLATFORM_DATABASE_URL=postgresql://platform_app:...@localhost:5432/platform
export PLATFORM_OWNER_DATABASE_URL=$DATABASE_URL
export PLATFORM_DOMAIN=example.test           # organisations are served at <subdomain>.<domain>
export DEBUG=true                             # enables the fake identity provider for staff
export STAFF_EMAILS='["ops@example.test"]'    # who may use staff.<PLATFORM_DOMAIN>
export AUTH0_DOMAIN=your-tenant.example.auth0.com
export AUTH0_AUDIENCE=https://api.example.test
export AUTH_EMAIL_CLAIM=email                 # or the namespaced claim your Action adds
export AUTH_EMAIL_VERIFIED_CLAIM=email_verified
# plus REDIS_URL and SMTP_* (required by the legacy settings)
.venv/Scripts/python -m alembic upgrade head
.venv/Scripts/python -m uvicorn app.main:app --reload
```

Requests identify the organisation by the `Host` header (`<subdomain>.<PLATFORM_DOMAIN>`), so
when testing locally send that header, or map the names in your hosts file. The staff console is
at host `staff.<PLATFORM_DOMAIN>`.

### Development sign-in

For local development and end-to-end tests the API can issue its own tokens, so no Auth0
tenant is needed:

```bash
export DEBUG=true
export DEV_AUTH_SECRET=some-long-random-string    # any value; never set it outside development
curl -X POST http://127.0.0.1:8000/api/v2/dev/token \
     -H 'Content-Type: application/json' -d '{"email": "admin@example.test"}'
# {"access_token": "..."}
```

- `POST /api/v2/dev/token {email}` answers 404 unless both `DEBUG` and `DEV_AUTH_SECRET` are set
  (checked on every request). A malformed email is 422 `{"errors": {"email": ...}}`.
- The token is an HS256 JWT signed with `DEV_AUTH_SECRET`: `iss: "platform-dev"`,
  `sub: "dev|<email>"`, `email`, `email_verified: true`, valid for 12 hours.
- Send it as `Authorization: Bearer <token>`. Any HMAC (`HS*`) token is checked only as a
  development token and never reaches the Auth0 validator; with `DEBUG` off or no secret it is
  401 `Invalid token`.
- It signs in through the usual rules: the organisation comes from the host, an invited person
  with that email is activated (and linked to `dev|<email>`), and an existing person is found by
  that email. Anyone else is 403.
- `X-Platform-Host: <subdomain>.<PLATFORM_DOMAIN>` stands in for `Host` when `DEBUG` is on, so a
  frontend served from plain `localhost` can reach an organisation or the staff console. It is
  ignored when `DEBUG` is off.

`GET /api/v2/public/organisation` needs no token. It returns the branding for the sign-in page
of the host's organisation (`kind: "organisation"`, `name`, `display_name`, `tagline`,
`logo_url`, `colours`, `identity_org_id`), `kind: "staff"` with every other field null on the
staff host, and 404 `Unknown organisation` for anything else (including suspended or archived
organisations and the bare platform domain).

For Celery (escalation tick and digest) run a worker and beat with `run_celery.py` / the
`celery_app` and set `PLATFORM_DATABASE_URL` and `PLATFORM_OWNER_DATABASE_URL` for both.

## 6. Deployment prerequisites

- **Owner database role.** Migrations, platform staff operations, the seed and the cross-organisation
  listing in background jobs run as the owner role. Tenant tables use `FORCE ROW LEVEL SECURITY`,
  which binds table owners as well, so the owner role needs `BYPASSRLS`. On managed Postgres where
  `BYPASSRLS` can only be granted by a superuser, have the provider (or an admin) run
  `ALTER ROLE <owner> BYPASSRLS;`. Without it the migrations succeed but staff operations see
  nothing.
- **Runtime role.** The API serves requests as a separate role with `NOSUPERUSER NOBYPASSRLS` that
  does not own any table. It gets `SELECT, INSERT, UPDATE, DELETE` on tables and `USAGE, SELECT` on
  sequences through `ALTER DEFAULT PRIVILEGES FOR ROLE <owner>` (see `tests/platform/db/init.sql`).
  If it owned the tables it would bypass the isolation.
  Create the runtime role (named by `PLATFORM_APP_DB_ROLE`, default `platform_app`) and its default
  privileges **before** running the migrations: migration `007` revokes `UPDATE`, `DELETE` and
  `TRUNCATE` on `audit_entry` from it so the audit trail is insert-only. If the role does not exist
  yet the migration still succeeds but skips that revoke (Postgres logs a notice), and a role
  created later would be able to change or delete audit entries. In that case run
  `REVOKE UPDATE, DELETE, TRUNCATE ON audit_entry FROM <runtime role>;` as the owner once the role
  exists.
- **Auth0 access tokens.** Add an Auth0 Action (Login / post-login) that puts `email` and
  `email_verified` into the access token as claims. If the claims are namespaced, set
  `AUTH_EMAIL_CLAIM` and `AUTH_EMAIL_VERIFIED_CLAIM` to their names. People are linked on first
  sign-in by verified email.
- **Invitations.** Set `AUTH0_MGMT_CLIENT_ID` and `AUTH0_MGMT_CLIENT_SECRET` (a machine-to-machine
  application allowed to manage organizations and invitations) and `AUTH0_APP_CLIENT_ID` (the
  application invitations sign in to). With these unset, the fake provider is used, and only when
  `DEBUG` is on; elsewhere organisation creation reports the provider as unavailable.
- **Host header.** Organisations and the staff console are resolved from the `Host` header. A
  reverse proxy or CDN must pass it to the app unchanged (no rewriting to an internal name), and
  `PLATFORM_DOMAIN` must be the shared parent domain, with a wildcard DNS record and certificate.
- **Celery beat.** Two platform entries in `celery_app.conf.beat_schedule` need a running beat and
  a worker: `platform-escalation-tick` (task `platform.escalation.tick`, every 5 minutes) raises
  escalation levels and sends the level 3 and 4 emails; `platform-escalation-digest` (task
  `platform.escalation.digest`, hourly) sends each person their daily digest when their local time
  is 07:00. Both need `PLATFORM_DATABASE_URL` and `PLATFORM_OWNER_DATABASE_URL`, plus working
  `SMTP_*` settings. When either URL is unset the entries stay scheduled but each run logs one
  warning and does nothing.
- **Demo seed.** Never run it against a production database; it refuses unless `DEBUG` is on or
  `--force` is given.
