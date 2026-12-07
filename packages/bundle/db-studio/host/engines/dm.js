/**
 * 达梦 DM8 driver.
 */
import dmdb from 'dmdb'
import { normalizeValue, stringLiteral, errorMessage } from '../util.js'

export const engineName = 'dm'

function connectString(profile) {
  const host = profile.host || '127.0.0.1'
  const port = Number(profile.port) || 5236
  const options = []
  if (profile.schema) options.push(`schema=${encodeURIComponent(profile.schema)}`)
  options.push('maxRows=20000')
  return `${host}:${port}${options.length > 0 ? `?${options.join('&')}` : ''}`
}

async function withConnection(profile, password, operation) {
  const connection = await dmdb.getConnection({
    user: profile.user || 'SYSDBA',
    password: password || '',
    connectString: connectString(profile),
    connectTimeout: Math.max(1000, Number(profile.connectTimeoutMs) || 15000),
  })
  try {
    return await operation(connection)
  } finally {
    try { await connection.close() } catch {}
  }
}

async function rows(connection, sql) {
  const result = await connection.execute(sql, [], { outFormat: dmdb.OUT_FORMAT_ARRAY })
  const meta = result.metaData ?? []
  const names = meta.map(entry => entry.name)
  return (result.rows ?? []).map((row) => {
    const object = {}
    names.forEach((name, index) => { object[name] = row[index] })
    return object
  })
}

const SYSTEM_OWNERS = "('SYS','SYSDBA','SYSSSO','SYSAUDITOR','SYSAUDIT','SYSJOB','CTISYS')"

export async function test(profile, password) {
  return withConnection(profile, password, async (connection) => {
    const result = await connection.execute(
      'SELECT BANNER AS BANNER FROM V$INSTANCE',
      [],
      { outFormat: dmdb.OUT_FORMAT_OBJECT },
    )
    const banner = result.rows?.[0]?.BANNER ?? result.rows?.[0]?.banner ?? ''
    return { server: String(banner), engine: 'dm' }
  })
}

export async function listSchemas(profile, password) {
  return withConnection(profile, password, async (connection) => {
    const list = await rows(connection,
      `SELECT DISTINCT OWNER AS NAME FROM ALL_TABLES WHERE OWNER NOT IN ${SYSTEM_OWNERS}
       UNION
       SELECT DISTINCT OWNER AS NAME FROM ALL_VIEWS WHERE OWNER NOT IN ${SYSTEM_OWNERS}
       ORDER BY 1`)
    return list.map(row => ({ name: row.NAME ?? row.name })).filter(row => row.name)
  })
}

export async function listTables(profile, password, schema) {
  return withConnection(profile, password, async (connection) => {
    const owner = stringLiteral(schema)
    const list = await rows(connection,
      `SELECT t.TABLE_NAME AS NAME, 'table' AS KIND, MAX(c.COMMENTS) AS COMMENT
         FROM ALL_TABLES t
         LEFT JOIN ALL_TAB_COMMENTS c ON c.OWNER = t.OWNER AND c.TABLE_NAME = t.TABLE_NAME
        WHERE t.OWNER = ${owner}
        GROUP BY t.TABLE_NAME
        UNION ALL
       SELECT v.VIEW_NAME AS NAME, 'view' AS KIND, MAX(c.COMMENTS) AS COMMENT
         FROM ALL_VIEWS v
         LEFT JOIN ALL_TAB_COMMENTS c ON c.OWNER = v.OWNER AND c.TABLE_NAME = v.VIEW_NAME
        WHERE v.OWNER = ${owner}
        GROUP BY v.VIEW_NAME
        ORDER BY 2, 1`)
    return list.map(row => ({
      name: row.NAME ?? row.name,
      kind: String(row.KIND ?? row.kind ?? 'table').toLowerCase() === 'view' ? 'view' : 'table',
      comment: row.COMMENT ?? row.comment ?? '',
    }))
  })
}

export async function describeTable(profile, password, schema, table) {
  return withConnection(profile, password, async (connection) => {
    const owner = stringLiteral(schema)
    const name = stringLiteral(table)
    const columnRows = await rows(connection,
      `SELECT c.COLUMN_NAME AS NAME, c.DATA_TYPE AS TYPE, c.NULLABLE AS NULLABLE,
              c.DATA_DEFAULT AS DEFAULT_VALUE, m.COMMENTS AS COMMENT, c.COLUMN_ID AS POSITION
         FROM ALL_TAB_COLUMNS c
         LEFT JOIN ALL_COL_COMMENTS m
                ON m.OWNER = c.OWNER AND m.TABLE_NAME = c.TABLE_NAME AND m.COLUMN_NAME = c.COLUMN_NAME
        WHERE c.OWNER = ${owner} AND c.TABLE_NAME = ${name}
        ORDER BY c.COLUMN_ID`)
    let keys = []
    try {
      const keyRows = await rows(connection,
        `SELECT cc.COLUMN_NAME AS NAME
           FROM ALL_CONSTRAINTS k
           JOIN ALL_CONS_COLUMNS cc ON cc.OWNER = k.OWNER AND cc.CONSTRAINT_NAME = k.CONSTRAINT_NAME
          WHERE k.OWNER = ${owner} AND k.TABLE_NAME = ${name} AND k.CONSTRAINT_TYPE = 'P'`)
      keys = keyRows.map(row => row.NAME ?? row.name)
    } catch {}
    let indexes = []
    try {
      const indexRows = await rows(connection,
        `SELECT i.INDEX_NAME AS INDEX_NAME, i.UNIQUENESS AS UNIQUENESS, ic.COLUMN_NAME AS COLUMN_NAME
           FROM ALL_INDEXES i
           JOIN ALL_IND_COLUMNS ic ON ic.INDEX_OWNER = i.OWNER AND ic.INDEX_NAME = i.INDEX_NAME
          WHERE i.TABLE_OWNER = ${owner} AND i.TABLE_NAME = ${name}
          ORDER BY i.INDEX_NAME, ic.COLUMN_POSITION`)
      const grouped = new Map()
      for (const row of indexRows) {
        const indexName = row.INDEX_NAME ?? row.index_name
        const entry = grouped.get(indexName) ?? { name: indexName, columns: [], unique: String(row.UNIQUENESS ?? '').toUpperCase() === 'UNIQUE' }
        entry.columns.push(row.COLUMN_NAME ?? row.column_name)
        grouped.set(indexName, entry)
      }
      indexes = [...grouped.values()].map(entry => ({
        name: entry.name,
        unique: entry.unique,
        columns: entry.columns,
        definition: `${entry.unique ? 'UNIQUE ' : ''}(${entry.columns.join(', ')})`,
      }))
    } catch {}
    return {
      columns: columnRows.map(row => ({
        name: row.NAME ?? row.name,
        type: String(row.TYPE ?? row.type ?? ''),
        nullable: String(row.NULLABLE ?? row.nullable ?? 'Y').toUpperCase() !== 'N',
        default: normalizeValue(row.DEFAULT_VALUE ?? row.default_value ?? null),
        comment: row.COMMENT ?? row.comment ?? '',
        position: Number(row.POSITION ?? row.position ?? 0),
        key: keys.includes(row.NAME ?? row.name) ? 'PK' : '',
      })),
      indexes,
      comment: '',
    }
  })
}

export async function runQuery(profile, password, sql, options) {
  const started = Date.now()
  return withConnection(profile, password, async (connection) => {
    const maxRows = Math.max(1, Number(options?.maxRows) || 1000)
    let readOnlySession = false
    try { await connection.execute('SET TRANSACTION READ ONLY'); readOnlySession = true } catch {}
    const result = await connection.execute(sql, [], {
      outFormat: dmdb.OUT_FORMAT_ARRAY,
      maxRows,
    })
    const meta = result.metaData ?? []
    const all = result.rows ?? []
    return {
      columns: meta.map(entry => ({ name: entry.name, type: String(entry.dbTypeName ?? entry.type ?? '') })),
      rows: all.slice(0, maxRows).map(row => (Array.isArray(row) ? row.map(normalizeValue) : [normalizeValue(row)])),
      rowCount: all.length,
      truncated: all.length >= maxRows,
      durationMs: Date.now() - started,
      readOnlySession,
      notice: '',
    }
  })
}

export { errorMessage }
