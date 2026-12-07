/**
 * Agent-facing tools over the same studio service the panel uses.
 */
import { errorMessage } from './util.js'
import { ENGINE_LABELS } from './service.js'

const MAX_PRINT_ROWS = 80

function text() {
  return { schema: { type: 'string' }, render: (_args, content) => [{ type: 'text', text: content }] }
}

async function resolveProfile(studio, wanted) {
  const profiles = await studio.store.list()
  if (profiles.length === 0) {
    throw new Error('数据库工作室里还没有连接。请让用户在左侧「数据库工作室」面板中新建并保存一个连接。')
  }
  const key = String(wanted ?? '').trim()
  if (!key) {
    if (profiles.length === 1) return profiles[0]
    throw new Error(`有 ${profiles.length} 个连接，请用 connection 指定一个：${profiles.map(p => p.name).join('、')}`)
  }
  const lower = key.toLowerCase()
  const found = profiles.find(p => p.id === key)
    ?? profiles.find(p => p.name.toLowerCase() === lower)
    ?? profiles.find(p => p.name.toLowerCase().includes(lower))
  if (!found) throw new Error(`找不到连接「${key}」。可用连接：${profiles.map(p => p.name).join('、')}`)
  return found
}

function describeProfile(profile) {
  const engine = ENGINE_LABELS[profile.engine] ?? profile.engine
  if (profile.engine === 'excel') return `${profile.name} [${engine}] 文件 ${profile.file || '(未设置)'}`
  const database = profile.database ? `/${profile.database}` : ''
  return `${profile.name} [${engine}] ${profile.host}:${profile.port}${database}`
}

function renderTable(columns, rows) {
  if (columns.length === 0) return '(无列)'
  const head = columns.map(column => column.name)
  const widths = head.map((name, index) => Math.max(
    name.length,
    ...rows.slice(0, MAX_PRINT_ROWS).map(row => (row[index] === null || row[index] === undefined ? 4 : String(row[index]).length)),
  ))
  const line = values => values.map((value, index) => String(value ?? 'NULL').padEnd(widths[index])).join(' | ')
  const output = [line(head), widths.map(width => '-'.repeat(width)).join('-+-')]
  for (const row of rows.slice(0, MAX_PRINT_ROWS)) output.push(line(row))
  return output.join('\n')
}

export function inspectTool(studio) {
  return {
    name: 'db_studio_inspect',
    description: 'Read the database connections saved in the PISCES database studio and their structure. Read-only. Actions: connections lists saved connections; schemas lists schemas or databases of one connection; tables lists tables and views with their comments (omit schema to scan every schema, and pass keyword to match a name or comment); describe lists one table\'s columns with type, nullability, primary key and comment (use it before writing SQL). Excel connections expose their worksheets as tables.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['connections', 'schemas', 'tables', 'describe'],
          description: 'Which part of the structure to read.',
        },
        connection: { type: 'string', description: 'Connection name or id. Omit when only one connection is saved.' },
        schema: { type: 'string', description: 'Schema, database, or workbook name. Required for describe; optional for tables, which scans every schema when omitted.' },
        table: { type: 'string', description: 'Table, view, or worksheet name; required for describe.' },
        keyword: { type: 'string', description: 'For tables: keep only names or comments containing this text (case-insensitive). Use it to find a table by what it stores, e.g. 站位.' },
      },
      required: ['action'],
    },
    output: text(),
    isConcurrencySafe: () => true,
    async execute(args) {
      const action = String(args?.action ?? '')
      if (action === 'connections') {
        const profiles = await studio.store.list()
        if (profiles.length === 0) return '还没有保存任何连接。请让用户在「数据库工作室」面板中新建连接。'
        return profiles.map(profile => `- ${describeProfile(profile)}  (id ${profile.id})`).join('\n')
      }
      const profile = await resolveProfile(studio, args?.connection)
      const password = await studio.store.getSecret(profile.id)
      const driver = studio.driver(profile)
      const schemas = await driver.listSchemas(profile, password)
      if (action === 'schemas') {
        return `${describeProfile(profile)}\n\n` + schemas.map(entry => `- ${entry.name}`).join('\n')
      }
      if (action === 'tables') {
        return listTables(profile, driver, password, schemas, args)
      }
      if (action === 'describe') {
        const schema = String(args?.schema ?? '').trim() || (schemas.length === 1 ? schemas[0].name : '')
        if (!schema) throw new Error(`describe 需要 schema，可选：${schemas.map(entry => entry.name).join('、')}`)
        const table = String(args?.table ?? '').trim()
        if (!table) throw new Error('请用 table 指定表名。')
        const detail = await studio.describe(profile.id, schema, table)
        const lines = [`${describeProfile(profile)} · ${schema}.${table}`]
        if (detail.comment) lines.push(`表备注：${detail.comment}`)
        lines.push('')
        for (const column of detail.columns) {
          const notes = [column.type]
          if (column.key === 'PK') notes.push('主键')
          if (column.nullable === false) notes.push('NOT NULL')
          if (column.comment) notes.push(column.comment)
          lines.push(`- ${column.name}: ${notes.join(' · ')}`)
        }
        if (detail.indexes.length > 0) {
          lines.push('', '索引：')
          for (const index of detail.indexes) lines.push(`- ${index.name}${index.unique ? ' (唯一)' : ''}: ${index.definition ?? (index.columns ?? []).join(', ')}`)
        }
        return lines.join('\n')
      }
      throw new Error(`未知 action：${action}`)
    },
  }
}

const SCHEMA_SCAN_LIMIT = 20
const TABLE_PRINT_LIMIT = 400

async function listTables(profile, driver, password, schemas, args) {
  const wanted = String(args?.schema ?? '').trim()
  const keyword = String(args?.keyword ?? '').trim().toLowerCase()
  const targets = wanted
    ? schemas.filter(entry => entry.name === wanted || entry.name.toLowerCase() === wanted.toLowerCase())
    : schemas.slice(0, SCHEMA_SCAN_LIMIT)
  if (targets.length === 0) {
    throw new Error(`没有名为「${wanted}」的模式。可选：${schemas.map(entry => entry.name).join('、')}`)
  }
  const matched = []
  let scanned = 0
  let totalTables = 0
  for (const entry of targets) {
    const tables = await driver.listTables(profile, password, entry.name)
    scanned += 1
    totalTables += tables.length
    const keep = keyword
      ? tables.filter(table => table.name.toLowerCase().includes(keyword) || String(table.comment ?? '').toLowerCase().includes(keyword))
      : tables
    if (keep.length > 0) matched.push({ schema: entry.name, tables: keep, total: tables.length })
  }
  const header = [
    describeProfile(profile),
    keyword
      ? `在 ${scanned} 个模式中按「${keyword}」匹配到 ${matched.reduce((sum, group) => sum + group.tables.length, 0)} 张表（扫描 ${totalTables} 张）`
      : `${scanned} 个模式，共 ${totalTables} 张表`,
  ]
  if (!wanted && schemas.length > SCHEMA_SCAN_LIMIT) header.push(`只扫描了前 ${SCHEMA_SCAN_LIMIT} 个模式；可用 schema 指定其余模式。`)
  if (matched.length === 0) {
    header.push('', keyword ? `没有名称或备注包含「${keyword}」的表。可以换一个关键词，或不带 keyword 查看全部表名。` : '没有表。')
    return header.join('\n')
  }
  const body = []
  let printed = 0
  for (const group of matched) {
    body.push('', `## ${group.schema}`)
    for (const table of group.tables) {
      if (printed >= TABLE_PRINT_LIMIT) { body.push('- …（还有更多表未列出，可用 keyword 收窄）'); break }
      body.push(`- ${table.name}${table.kind === 'view' ? ' (视图)' : ''}${table.comment ? `  — ${table.comment}` : ''}`)
      printed += 1
    }
  }
  return [...header, ...body].join('\n')
}

export function queryTool(studio) {
  return {
    name: 'db_studio_query',
    description: 'Run one read-only SQL query against a connection saved in the PISCES database studio. Only SELECT / WITH … SELECT / EXPLAIN / SHOW statements are accepted; the statement is also run inside a read-only transaction, so it cannot modify data or schema. Read the structure with db_studio_inspect first. Excel connections use the studio\'s built-in single-table SELECT subset.',
    parameters: {
      type: 'object',
      properties: {
        sql: { type: 'string', description: 'One read-only statement.' },
        connection: { type: 'string', description: 'Connection name or id. Omit when only one connection is saved.' },
        maxRows: { type: 'integer', description: 'Row cap, 1-1000. Defaults to the studio setting (usually 1000).' },
      },
      required: ['sql'],
    },
    output: text(),
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const sql = String(args?.sql ?? '').trim()
      if (!sql) throw new Error('sql 不能为空。')
      const profile = await resolveProfile(studio, args?.connection)
      exec?.signal?.throwIfAborted?.()
      const result = await studio.query(profile.id, sql, { maxRows: Number(args?.maxRows) || undefined })
      exec?.signal?.throwIfAborted?.()
      const header = `${describeProfile(profile)} · ${result.rowCount} 行 · ${result.durationMs} ms · ${result.readOnlySession ? '只读事务' : '仅语句校验'}`
      const table = renderTable(result.columns, result.rows)
      const notes = [`执行：${result.executedSql}`]
      if (result.rows.length > MAX_PRINT_ROWS) notes.push(`仅显示前 ${MAX_PRINT_ROWS} 行，共 ${result.rows.length} 行。`)
      if (result.truncated) notes.push('结果已被行数上限截断，可加 LIMIT 或提高 maxRows。')
      return [header, '', table, '', ...notes].join('\n')
    },
  }
}

export function guarded(definition) {
  return {
    ...definition,
    async execute(args, exec) {
      try {
        return await definition.execute(args, exec)
      } catch (error) {
        throw new Error(errorMessage(error))
      }
    },
  }
}
