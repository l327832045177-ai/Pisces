/**
 * PostgreSQL and 人大金仓 (Kingbase) driver.
 */
import pg from 'pg'
import { normalizeValue, pgTypeName, quoteIdent, errorMessage } from '../util.js'

const { Client } = pg

export const engineName = 'postgres'

function connectionOptions(profile, password) {
  return {
    host: profile.host || '127.0.0.1',
    port: Number(profile.port) || (profile.engine === 'kingbase' ? 54321 : 5432),
    user: profile.user || undefined,
    password: password || undefined,
    database: profile.database || undefined,
    ssl: profile.ssl ? { rejectUnauthorized: false } : undefined,
    connectionTimeoutMillis: Math.max(1000, Number(profile.connectTimeoutMs) || 15000),
    application_name: 'PISCES db studio',
    keepAlive: true,
  }
}

async function connect(profile, password) {
  const client = new Client(connectionOptions(profile, password))
  await client.connect()
  try { await client.query("SET client_encoding TO 'UTF8'") } catch {}
  return client
}

async function withClient(profile, password, operation) {
  const client = await connect(profile, password)
  try {
    return await operation(client)
  } finally {
    try { await client.end() } catch {}
  }
}

export async function test(profile, password) {
  return withClient(profile, password, async (client) => {
    const version = await client.query('SELECT version() AS version')
    return { server: String(version.rows?.[0]?.version ?? '').split(',')[0], engine: profile.engine }
  })
}

export async function listSchemas(profile, password) {
  return withClient(profile, password, async (client) => {
    const result = await client.query(
      `SELECT nspname AS name FROM pg_namespace
       WHERE nspname <> 'information_schema' AND nspname NOT LIKE 'pg%'
       ORDER BY nspname`,
    )
    return result.rows.map(row => ({ name: row.name }))
  })
}

export async function listTables(profile, password, schema) {
  return withClient(profile, password, async (client) => {
    const result = await client.query(
      `SELECT c.relname AS name,
              CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END AS kind,
              obj_description(c.oid, 'pg_class') AS comment
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relkind IN ('r','p','v','m','f')
        ORDER BY c.relname`,
      [schema],
    )
    return result.rows.map(row => ({ name: row.name, kind: row.kind, comment: row.comment ?? '' }))
  })
}

export async function describeTable(profile, password, schema, table) {
  const relation = `${quoteIdent(profile.engine, schema)}.${quoteIdent(profile.engine, table)}`
  return withClient(profile, password, async (client) => {
    const columns = await client.query(
      `SELECT a.attname AS name,
              format_type(a.atttypid, a.atttypmod) AS type,
              NOT a.attnotnull AS nullable,
              pg_get_expr(d.adbin, d.adrelid) AS default_value,
              col_description(a.attrelid, a.attnum) AS comment,
              a.attnum AS position
         FROM pg_attribute a
         LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY a.attnum`,
      [relation],
    )
    let keys = []
    try {
      const primary = await client.query(
        `SELECT a.attname AS name
           FROM pg_index i
           JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
          WHERE i.indrelid = $1::regclass AND i.indisprimary`,
        [relation],
      )
      keys = primary.rows.map(row => row.name)
    } catch {}
    let indexes = []
    try {
      const indexResult = await client.query(
        'SELECT indexname AS name, indexdef AS definition FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY indexname',
        [schema, table],
      )
      indexes = indexResult.rows.map(row => ({
        name: row.name,
        definition: row.definition,
        unique: /UNIQUE/i.test(row.definition),
      }))
    } catch {}
    return {
      columns: columns.rows.map(row => ({
        name: row.name,
        type: row.type,
        nullable: row.nullable,
        default: row.default_value,
        comment: row.comment ?? '',
        position: Number(row.position),
        key: keys.includes(row.name) ? 'PK' : '',
      })),
      indexes,
      comment: '',
    }
  })
}

export async function runQuery(profile, password, sql, options) {
  const started = Date.now()
  return withClient(profile, password, async (client) => {
    const timeout = Math.max(1000, Number(options?.timeoutMs) || 60000)
    let readOnlySession = false
    try { await client.query(`SET statement_timeout = ${timeout}`) } catch {}
    try { await client.query('BEGIN TRANSACTION READ ONLY'); readOnlySession = true } catch {}
    try {
      const result = await client.query({ text: sql, rowMode: 'array' })
      const fields = result.fields ?? []
      const all = result.rows ?? []
      const maxRows = Math.max(1, Number(options?.maxRows) || 1000)
      return {
        columns: fields.map(field => ({ name: field.name, type: pgTypeName(field.dataTypeID) })),
        rows: all.slice(0, maxRows).map(row => row.map(normalizeValue)),
        rowCount: all.length,
        truncated: all.length > maxRows,
        durationMs: Date.now() - started,
        readOnlySession,
        notice: result.command && result.command !== 'SELECT' ? `command=${result.command}` : '',
      }
    } finally {
      try { await client.query('ROLLBACK') } catch {}
    }
  })
}

export { errorMessage }
