/** Studio service: profile lookup, driver dispatch, guarded query execution. */
import { ProfileStore } from './store.js'
import { checkReadOnly, withRowCap } from './guard.js'
import { errorMessage } from './util.js'
import * as postgres from './engines/postgres.js'
import * as mysql from './engines/mysql.js'
import * as dm from './engines/dm.js'
import * as excel from './engines/excel.js'

const DRIVERS = {
  postgres,
  kingbase: postgres,
  mysql,
  dm,
  excel,
}

export const ENGINE_LABELS = {
  postgres: 'PostgreSQL',
  kingbase: '人大金仓 KingbaseES',
  mysql: 'MySQL / MariaDB',
  dm: '达梦 DM',
  excel: 'Excel / CSV',
}

export class StudioService {
  constructor(ctx, config = {}) {
    this.ctx = ctx
    this.config = config
    this.store = new ProfileStore(ctx)
  }

  get maxRows() {
    const value = Number(this.config?.maxRows)
    return Number.isFinite(value) && value > 0 ? value : 1000
  }

  get timeoutMs() {
    const value = Number(this.config?.timeoutMs)
    return Number.isFinite(value) && value > 0 ? value : 60000
  }

  driver(profile) {
    const driver = DRIVERS[profile.engine]
    if (!driver) throw new Error(`未知的数据库类型：${profile.engine}`)
    return driver
  }

  async profile(id) {
    const profile = await this.store.get(id)
    if (!profile) throw new Error('连接不存在，可能已被删除。')
    return profile
  }

  async test(id) {
    const profile = typeof id === 'object' ? id : await this.profile(id)
    const password = typeof id === 'string' ? await this.store.getSecret(id) : ''
    const info = await this.driver(profile).test(profile, password)
    const exported = { ...profile }
    delete exported.password
    return { profile: exported, info }
  }

  async schemas(id) {
    const profile = await this.profile(id)
    const password = await this.store.getSecret(id)
    const schemas = await this.driver(profile).listSchemas(profile, password)
    return { profile: { id: profile.id, engine: profile.engine, name: profile.name }, schemas }
  }

  async tables(id, schema) {
    const profile = await this.profile(id)
    const password = await this.store.getSecret(id)
    const tables = await this.driver(profile).listTables(profile, password, schema)
    return { tables }
  }

  async describe(id, schema, table) {
    const profile = await this.profile(id)
    const password = await this.store.getSecret(id)
    const detail = await this.driver(profile).describeTable(profile, password, schema, table)
    return { ...detail, schema, table }
  }

  async query(id, sql, options = {}) {
    const profile = await this.profile(id)
    const password = await this.store.getSecret(id)
    const guard = checkReadOnly(sql)
    if (!guard.ok) {
      const error = new Error(guard.message)
      error.readOnly = true
      throw error
    }
    const maxRows = Math.max(1, Number(options.maxRows) || this.maxRows)
    const capped = withRowCap(guard.sql, maxRows + 1)
    const result = await this.driver(profile).runQuery(profile, password, capped, {
      maxRows,
      timeoutMs: Number(options.timeoutMs) || this.timeoutMs,
    })
    return { ...result, executedSql: capped, engine: profile.engine }
  }

  async listFiles(directory) {
    return excel.listFiles(directory)
  }

  async sheets(id) {
    const profile = await this.profile(id)
    return excel.sheetNames(profile)
  }

  async contextOf(id, tables) {
    const profile = await this.profile(id)
    const detail = []
    for (const target of (tables ?? []).slice(0, 40)) {
      try {
        const described = await this.describe(id, target.schema ?? '', target.name ?? target.table)
        detail.push({ schema: target.schema ?? '', table: target.name ?? target.table, ...described })
      } catch (error) {
        detail.push({ schema: target.schema ?? '', table: target.name ?? target.table, columns: [], error: errorMessage(error) })
      }
    }
    return { profile, detail }
  }

  async errorOf(operation) {
    try {
      return { ok: true, value: await operation() }
    } catch (error) {
      return { ok: false, error: errorMessage(error), readOnly: Boolean(error?.readOnly) }
    }
  }
}
