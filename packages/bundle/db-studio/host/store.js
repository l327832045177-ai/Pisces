/**
 * Profile and secret storage for the database studio.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'

const ENGINE_DEFAULTS = {
  postgres: { port: 5432, scheme: 'postgres' },
  kingbase: { port: 54321, scheme: 'kingbase' },
  mysql: { port: 3306, scheme: 'mysql' },
  dm: { port: 5236, scheme: 'dm' },
  excel: { port: 0, scheme: 'file' },
}

export const ENGINES = Object.keys(ENGINE_DEFAULTS)

export function credentialRecordKey(id) {
  if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id)) {
    throw new TypeError('db-studio: invalid connection identifier')
  }
  return `db-studio/connection-${id}`
}

const PROFILE_FIELDS = [
  'name', 'engine', 'host', 'port', 'user', 'database', 'schema', 'file', 'sheet',
  'ssl', 'color', 'readOnlyHint', 'charset', 'connectTimeoutMs',
]

function baseDir() {
  const root = process.env.DSH_PROFILE_DIR || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(root, 'db-studio')
}

async function readJson(file, fallback) {
  try {
    const text = await fs.readFile(file, 'utf8')
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

async function writeJson(file, value, mode) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: mode ?? 0o600 })
  await fs.rename(tmp, file)
}

function normalizeProfile(input, previous) {
  const engine = ENGINES.includes(input.engine) ? input.engine : (previous?.engine ?? 'postgres')
  const defaults = ENGINE_DEFAULTS[engine]
  const port = Number(input.port ?? previous?.port ?? defaults.port)
  return {
    id: previous?.id ?? input.id ?? randomUUID(),
    name: String(input.name ?? previous?.name ?? '').trim() || `${engine}-${port || 'file'}`,
    engine,
    host: String(input.host ?? previous?.host ?? '').trim() || '127.0.0.1',
    port: Number.isFinite(port) ? port : defaults.port,
    user: String(input.user ?? previous?.user ?? '').trim(),
    database: String(input.database ?? previous?.database ?? '').trim(),
    schema: String(input.schema ?? previous?.schema ?? '').trim(),
    file: String(input.file ?? previous?.file ?? '').trim(),
    sheet: String(input.sheet ?? previous?.sheet ?? '').trim(),
    ssl: Boolean(input.ssl ?? previous?.ssl ?? false),
    color: String(input.color ?? previous?.color ?? '').trim(),
    connectTimeoutMs: Number(input.connectTimeoutMs ?? previous?.connectTimeoutMs ?? 15000),
    createdAt: previous?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

export class ProfileStore {
  constructor(ctx) {
    this.ctx = ctx
    this.dir = baseDir()
    this.file = path.join(this.dir, 'profiles.json')
    this.secretFile = path.join(this.dir, 'secrets.json')
    this.cache = null
  }

  credentials() {
    return this.ctx.get('credentials') ?? null
  }

  async load() {
    if (this.cache) return this.cache
    const raw = await readJson(this.file, { version: 1, profiles: [] })
    const profiles = Array.isArray(raw?.profiles) ? raw.profiles.filter(p => p && p.id) : []
    this.cache = profiles
    return profiles
  }

  async persist() {
    await writeJson(this.file, { version: 1, profiles: this.cache ?? [] }, 0o600)
  }

  async list() {
    return [...(await this.load())]
  }

  async get(id) {
    const profiles = await this.load()
    return profiles.find(p => p.id === id) ?? null
  }

  async save(input, password) {
    const profiles = await this.load()
    const index = input?.id ? profiles.findIndex(p => p.id === input.id) : -1
    const profile = normalizeProfile(input ?? {}, index >= 0 ? profiles[index] : undefined)
    if (index >= 0) profiles[index] = profile
    else profiles.push(profile)
    await this.persist()
    if (typeof password === 'string' && password.length > 0) await this.setSecret(profile.id, password)
    return profile
  }

  async remove(id) {
    const profiles = await this.load()
    const next = profiles.filter(p => p.id !== id)
    this.cache = next
    await this.persist()
    await this.deleteSecret(id)
    return true
  }

  async setSecret(id, value) {
    const credentials = this.credentials()
    if (credentials) {
      try {
        await credentials.modifyRecord(credentialRecordKey(id), async () => ({ kind: 'api-key', key: String(value) }))
        return
      } catch (error) {
        this.ctx.logger?.warn?.(`db-studio: credential store rejected the password (${String(error)})`)
      }
    }
    const secrets = await readJson(this.secretFile, {})
    secrets[id] = String(value)
    await writeJson(this.secretFile, secrets, 0o600)
  }

  async getSecret(id) {
    const credentials = this.credentials()
    if (credentials) {
      try {
        const record = await credentials.readRecord(credentialRecordKey(id))
        if (record?.kind === 'api-key' && typeof record.key === 'string') return record.key
      } catch {}
    }
    const secrets = await readJson(this.secretFile, {})
    return typeof secrets[id] === 'string' ? secrets[id] : ''
  }

  async deleteSecret(id) {
    const credentials = this.credentials()
    if (credentials) {
      try { await credentials.deleteRecord(credentialRecordKey(id)) } catch {}
    }
    const secrets = await readJson(this.secretFile, {})
    if (id in secrets) {
      delete secrets[id]
      await writeJson(this.secretFile, secrets, 0o600)
    }
  }
}

export function engineDefaults(engine) {
  return ENGINE_DEFAULTS[engine] ?? ENGINE_DEFAULTS.postgres
}

export { PROFILE_FIELDS }
