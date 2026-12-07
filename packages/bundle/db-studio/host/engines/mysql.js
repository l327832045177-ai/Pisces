/** MySQL driver, also used for MySQL-compatible endpoints (MariaDB, TDSQL). */
import mysql from 'mysql2/promise'
import { normalizeValue, mysqlTypeName, quoteIdent, errorMessage } from '../util.js'

export const engineName = 'mysql'

function connectionOptions(profile, password) {
  return {
    host: profile.host || '127.0.0.1',
    port: Number(profile.port) || 3306,
    user: profile.user || undefined,
    password: password || undefined,
    database: profile.database || undefined,
    charset: profile.charset || 'utf8mb4',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    decimalNumbers: false,
    multipleStatements: false,
    connectTimeout: Math.max(1000, Number(profile.connectTimeoutMs) || 15000),
    ssl: profile.ssl ? { rejectUnauthorized: false } : undefined,
  }
}

async function withClient(profile, password, operation) {
  const connection = await mysql.createConnection(connectionOptions(profile, password))
  try {
    return await operation(connection)
  } finally {
    try { await connection.end() } catch {}
  }
}

const SYSTEM_SCHEMAS = "('information_schema','performance_schema','mysql','sys')"

export async function test(profile, password) {
  return withClient(profile, password, async (connection) => {
    const [rows] = await connection.query('SELECT VERSION() AS version')
    return { server: String(rows?.[0]?.version ?? ''), engine: 'mysql' }
  })
}

export async function listSchemas(profile, password) {
  return withClient(profile, password, async (connection) => {
    const [rows] = await connection.query(
      `SELECT schema_name AS name FROM information_schema.schemata
        WHERE schema_name NOT IN ${SYSTEM_SCHEMAS}
        ORDER BY schema_name`,
    )
    return rows.map(row => ({ name: row.name }))
  })
}

export async function listTables(profile, password, schema) {
  return withClient(profile, password, async (connection) => {
    const [rows] = await connection.query(
      `SELECT table_name AS name,
              CASE WHEN table_type = 'VIEW' THEN 'view' ELSE 'table' END AS kind,
              table_comment AS comment
         FROM information_schema.tables
        WHERE table_schema = ?
        ORDER BY table_name`,
      [schema],
    )
    return rows.map(row => ({ name: row.name, kind: row.kind, comment: row.comment ?? '' }))
  })
}

export async function describeTable(profile, password, schema, table) {
  return withClient(profile, password, async (connection) => {
    const [rows] = await connection.query(
      `SELECT column_name AS name, column_type AS type, is_nullable AS nullable,
              column_default AS default_value, column_comment AS comment,
              column_key AS key_kind, ordinal_position AS position
         FROM information_schema.columns
        WHERE table_schema = ? AND table_name = ?
        ORDER BY ordinal_position`,
      [schema, table],
    )
    let indexes = []
    try {
      const [indexRows] = await connection.query(
        `SHOW INDEX FROM ${quoteIdent('mysql', schema)}.${quoteIdent('mysql', table)}`,
      )
      const grouped = new Map()
      for (const row of indexRows) {
        const entry = grouped.get(row.Key_name) ?? { name: row.Key_name, columns: [], unique: row.Non_unique === 0 }
        entry.columns.push(row.Column_name)
        grouped.set(row.Key_name, entry)
      }
      indexes = [...grouped.values()].map(entry => ({
        name: entry.name,
        unique: entry.unique,
        columns: entry.columns,
        definition: `${entry.unique ? 'UNIQUE ' : ''}(${entry.columns.join(', ')})`,
      }))
    } catch {}
    let comment = ''
    try {
      const [tableRows] = await connection.query(
        'SELECT table_comment AS comment FROM information_schema.tables WHERE table_schema = ? AND table_name = ?',
        [schema, table],
      )
      comment = tableRows?.[0]?.comment ?? ''
    } catch {}
    return {
      columns: rows.map(row => ({
        name: row.name,
        type: row.type,
        nullable: String(row.nullable).toUpperCase() === 'YES',
        default: normalizeValue(row.default_value),
        comment: row.comment ?? '',
        position: Number(row.position),
        key: row.key_kind === 'PRI' ? 'PK' : (row.key_kind === 'MUL' ? 'IX' : (row.key_kind ?? '')),
      })),
      indexes,
      comment,
    }
  })
}

export async function runQuery(profile, password, sql, options) {
  const started = Date.now()
  return withClient(profile, password, async (connection) => {
    const timeout = Math.max(1000, Number(options?.timeoutMs) || 60000)
    const maxRows = Math.max(1, Number(options?.maxRows) || 1000)
    let readOnlySession = false
    try { await connection.query(`SET SESSION MAX_EXECUTION_TIME = ${timeout}`) } catch {}
    try { await connection.query('START TRANSACTION READ ONLY'); readOnlySession = true } catch {}
    try {
      const [rows, fields] = await connection.query({ sql, rowsAsArray: true })
      const list = Array.isArray(rows) ? rows : []
      return {
        columns: (fields ?? []).map(field => ({ name: field.name, type: mysqlTypeName(field.columnType) })),
        rows: list.slice(0, maxRows).map(row => row.map(normalizeValue)),
        rowCount: list.length,
        truncated: list.length > maxRows,
        durationMs: Date.now() - started,
        readOnlySession,
        notice: '',
      }
    } finally {
      try { await connection.query('ROLLBACK') } catch {}
    }
  })
}

export { errorMessage }
