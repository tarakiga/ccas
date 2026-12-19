/**
 * Playwright global setup for the platform end-to-end tests: the real API and
 * the web app, on a seeded demo organisation.
 *
 * 1. Checks that the test Postgres answers on port 55432 (docker compose in
 *    backend/docker-compose.test.yml), and stops with a clear message if not.
 * 2. Runs the migrations and the seed (`python -m app.platform.seed --subdomain
 *    demo --reset --force`), then writes the seeded people to .stack/people.json
 *    for the fixtures.
 * 3. Starts the API (uvicorn, port 8100, DEBUG and development sign-in) and the
 *    web app (`next dev -p 3100`, development sign-in), and waits for both.
 *
 * It returns the teardown, which stops both by their own process ids and
 * deletes the demo organisation again: the backend suite shares this database,
 * and its seed tests fail while a demo organisation is left in it. Nothing
 * here is a secret: the database roles are the throwaway test container's, and
 * DEV_AUTH_SECRET only signs development tokens for this run.
 *
 * Environment (all optional):
 * - PLATFORM_E2E_PYTHON: the backend's Python. Default: backend/.venv, then the
 *   sibling platform-core checkout's backend/.venv.
 * - PLATFORM_E2E_DB_PORT: the test Postgres port (55432).
 */
import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const frontendDir = path.resolve(here, '..', '..')
const repoDir = path.resolve(frontendDir, '..')
const backendDir = path.join(repoDir, 'backend')
const stackDir = path.join(here, '.stack')

export const SUBDOMAIN = 'demo'
export const API_PORT = 8100
export const WEB_PORT = 3100
const DB_PORT = Number(process.env.PLATFORM_E2E_DB_PORT || 55432)
const OWNER_URL = `postgresql://platform_owner:owner@localhost:${DB_PORT}/platform_test`
const APP_URL = `postgresql://platform_app:app@localhost:${DB_PORT}/platform_test`
const HOST = `${SUBDOMAIN}.localhost`

const isWindows = process.platform === 'win32'

/** Settings for every backend command. The legacy settings need values; none is used. */
const backendEnv = {
  ...process.env,
  DEBUG: 'true',
  DEV_AUTH_SECRET: 'e2e-only',
  PLATFORM_DOMAIN: 'localhost',
  DATABASE_URL: OWNER_URL,
  PLATFORM_DATABASE_URL: APP_URL,
  PLATFORM_OWNER_DATABASE_URL: OWNER_URL,
  REDIS_URL: 'redis://localhost:6379/0',
  AUTH0_DOMAIN: 'e2e.example.test',
  AUTH0_AUDIENCE: 'https://api.example.test',
  SMTP_HOST: 'localhost',
  SMTP_USER: 'e2e@example.test',
  SMTP_PASSWORD: 'unused',
  SMTP_FROM: 'e2e@example.test',
  LOG_FORMAT: 'text',
  PYTHONUNBUFFERED: '1',
}

const webEnv = {
  ...process.env,
  NEXT_PUBLIC_AUTH_MODE: 'dev',
  NEXT_PUBLIC_PLATFORM_DOMAIN: 'localhost',
  PLATFORM_API_ORIGIN: `http://127.0.0.1:${API_PORT}`,
  NEXT_TELEMETRY_DISABLED: '1',
}

function python() {
  const candidates = [
    process.env.PLATFORM_E2E_PYTHON,
    path.join(backendDir, '.venv', 'Scripts', 'python.exe'),
    path.join(backendDir, '.venv', 'bin', 'python'),
    path.join(repoDir, '..', 'platform-core', 'backend', '.venv', 'Scripts', 'python.exe'),
    path.join(repoDir, '..', 'platform-core', 'backend', '.venv', 'bin', 'python'),
  ].filter(Boolean)
  const found = candidates.find((p) => existsSync(p))
  if (!found) {
    throw new Error(
      `No backend Python found. Create backend/.venv (see docs/platform-backend.md) or set PLATFORM_E2E_PYTHON. Tried:\n  ${candidates.join('\n  ')}`,
    )
  }
  return found
}

function portAnswers(port, host = '127.0.0.1', timeoutMs = 2000) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    const done = (ok) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

function run(label, command, args, options) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  if (result.status !== 0) {
    throw new Error(`${label} failed (exit ${result.status}).\n${result.stdout ?? ''}\n${result.stderr ?? ''}`)
  }
  return result.stdout
}

/** GET http://127.0.0.1:<port><path> with a Host header; resolves the status (0 when refused). */
function get(port, urlPath, headers = {}) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'GET', headers, timeout: 120_000 }, (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    req.on('error', () => resolve(0))
    req.on('timeout', () => {
      req.destroy()
      resolve(0)
    })
    req.end()
  })
}

async function waitFor(label, check, child, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${label} exited early (code ${child.exitCode}); see ${child.logFile}`)
    if (await check()) return
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`${label} did not start within ${timeoutMs / 1000}s; see ${child.logFile}`)
}

function start(label, command, args, options) {
  const logFile = path.join(stackDir, `${label}.log`)
  const log = createWriteStream(logFile)
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'], detached: !isWindows, windowsHide: true })
  child.stdout.pipe(log)
  child.stderr.pipe(log)
  child.logFile = logFile
  return child
}

/** Stops a process this setup started, with everything it started. */
function stop(child) {
  if (!child || child.exitCode !== null || child.pid === undefined) return
  if (isWindows) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }
}

export default async function globalSetup() {
  mkdirSync(stackDir, { recursive: true })

  if (!(await portAnswers(DB_PORT))) {
    throw new Error(
      `The test Postgres is not answering on port ${DB_PORT}. Start it with:\n  docker compose -f backend/docker-compose.test.yml up -d\n(or set PLATFORM_E2E_DB_PORT).`,
    )
  }
  for (const [port, what] of [
    [API_PORT, 'the API'],
    [WEB_PORT, 'the web app'],
  ]) {
    if (await portAnswers(port)) {
      throw new Error(`Port ${port}, used for ${what} under test, is already in use. Stop whatever holds it and run again.`)
    }
  }

  const py = python()
  const backendOpts = { cwd: backendDir, env: backendEnv }
  run('Migrations', py, ['-m', 'alembic', 'upgrade', 'head'], backendOpts)
  run('Seed', py, ['-m', 'app.platform.seed', '--subdomain', SUBDOMAIN, '--reset', '--force'], backendOpts)
  const demo = path.join(here, 'demo.py')
  const removeDemo = () => run('Removing the demo organisation', py, [demo, 'remove', SUBDOMAIN], backendOpts)
  const started = []
  try {
    const people = run('Listing the seeded people', py, [demo, 'people', SUBDOMAIN], backendOpts)
    writeFileSync(path.join(stackDir, 'people.json'), people)
    const api = start('api', py, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(API_PORT)], backendOpts)
    started.push(api)
    const nextBin = path.join(frontendDir, 'node_modules', 'next', 'dist', 'bin', 'next')
    const web = start('web', process.execPath, [nextBin, 'dev', '-p', String(WEB_PORT)], { cwd: frontendDir, env: webEnv })
    started.push(web)

    await waitFor(
      'The API',
      async () => (await get(API_PORT, '/api/v2/public/organisation', { 'X-Platform-Host': HOST })) === 200,
      api,
      60_000,
    )
    await waitFor('The web app', async () => (await get(WEB_PORT, '/sign-in', { Host: `${HOST}:${WEB_PORT}` })) === 200, web, 180_000)
    // Compile every page once, so the first test is not waiting on the dev server.
    for (const page of ['/work', '/items', '/items/00000000-0000-0000-0000-000000000000', '/insights/bottlenecks', '/admin/audit', '/no-access', '/profile']) {
      await get(WEB_PORT, page, { Host: `${HOST}:${WEB_PORT}` })
    }
  } catch (error) {
    // Clean up, but never let a cleanup failure hide why the setup failed.
    try {
      started.forEach(stop)
      removeDemo()
    } catch (cleanupError) {
      console.error('Cleaning up after a failed setup also failed:', cleanupError)
    }
    throw error
  }

  return async () => {
    started.forEach(stop)
    removeDemo()
  }
}
