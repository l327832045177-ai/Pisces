/**
 * Read-only statement gate.
 */
const QUERY_STARTS = new Set(['select', 'with', 'explain', 'show', 'describe', 'desc', 'values', 'table'])
const CTE_BODY_STARTS = new Set(['select', 'values', 'table'])

function skeleton(sql) {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1
      out += ' '
      continue
    }
    if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2)
      i = end < 0 ? sql.length : end + 2
      out += ' '
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      i += 1
      while (i < sql.length) {
        if (sql[i] === c) {
          if (sql[i + 1] === c) { i += 2; continue }
          i += 1
          break
        }
        i += 1
      }
      out += c === "'" ? " '' " : ' ident '
      continue
    }
    out += c
    i += 1
  }
  return out
}

function splitStatements(text) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]
    if (c === '(') depth += 1
    else if (c === ')') depth = Math.max(0, depth - 1)
    else if (c === ';' && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  parts.push(text.slice(start))
  return parts.map(part => part.trim()).filter(part => part.length > 0)
}

const FORBIDDEN_TOP = [
  [/\binto\b/i, 'SELECT … INTO 会写出新表'],
  [/\bfor\s+(update|share|no\s+key\s+update)\b/i, 'FOR UPDATE 会锁定数据行'],
  [/\block\s+(table|row)\b/i, 'LOCK 会锁定数据行'],
]

function afterCteList(words) {
  let index = 1
  for (;;) {
    if (index >= words.length) return ''
    if (words[index] === 'recursive') { index += 1; continue }
    if (!/^[a-z_][a-z0-9_$]*$/.test(words[index])) return ''
    index += 1
    if (words[index] === '(') {
      let depth = 0
      while (index < words.length) {
        if (words[index] === '(') depth += 1
        else if (words[index] === ')') { depth -= 1; if (depth === 0) { index += 1; break } }
        index += 1
      }
    }
    if (words[index] !== 'as') return ''
    index += 1
    if (words[index] === 'not') index += 1
    if (words[index] === 'materialized') index += 1
    if (words[index] !== '(') return ''
    let depth = 0
    while (index < words.length) {
      if (words[index] === '(') depth += 1
      else if (words[index] === ')') { depth -= 1; if (depth === 0) { index += 1; break } }
      index += 1
    }
    if (words[index] === ',') { index += 1; continue }
    return words[index] ?? ''
  }
}

function words(text) {
  return text.toLowerCase().match(/[a-z_][a-z0-9_$]*|[(),]/g) ?? []
}

export function checkReadOnly(sql) {
  const text = String(sql ?? '').trim()
  if (!text) return { ok: false, message: 'SQL 为空。' }
  const bare = skeleton(text)
  let statements
  try {
    statements = splitStatements(text)
  } catch {
    return { ok: false, message: 'SQL 无法解析。' }
  }
  const skeletons = splitStatements(bare)
  if (statements.length === 0) return { ok: false, message: 'SQL 为空。' }
  if (statements.length > 1 || skeletons.length > 1) {
    return { ok: false, message: '本插件为只读查询，一次只能执行一条 SELECT 语句。' }
  }
  const statement = statements[0]
  const scanText = skeletons[0]
  const list = words(scanText)
  let start = ''
  for (const word of list) {
    if (word === '(' || word === ')' || word === ',' || word === ';') continue
    start = word
    break
  }
  if (!QUERY_STARTS.has(start)) {
    return {
      ok: false,
      message: `本插件仅支持查询，不能执行 ${start.toUpperCase() || '该'} 语句。支持 SELECT / WITH / EXPLAIN / SHOW / DESCRIBE。`,
    }
  }
  if (start === 'with') {
    const body = afterCteList(list)
    if (!CTE_BODY_STARTS.has(body)) {
      return { ok: false, message: '本插件仅支持查询，WITH 子句之后必须是 SELECT。' }
    }
  }
  if (start === 'explain') {
    const inner = statement.replace(/^\s*explain\s+(?:analyze\s+|verbose\s+|format\s*=\s*\w+\s+)*/i, '')
    const nested = checkReadOnly(inner)
    if (!nested.ok) return { ok: false, message: '本插件仅支持只读查询：EXPLAIN 之后必须是一条 SELECT 查询。' }
    return { ok: true, sql: statement }
  }
  for (const [pattern, reason] of FORBIDDEN_TOP) {
    if (pattern.test(scanText)) return { ok: false, message: `本插件仅支持只读查询：${reason}。` }
  }
  return { ok: true, sql: statement }
}

export function hasRowLimit(sql) {
  const bare = skeleton(sql)
  const wordsOnly = (bare.toLowerCase().match(/[a-z_]+/g) ?? [])
  return wordsOnly.includes('limit') || wordsOnly.includes('fetch') || wordsOnly.includes('rownum')
}

export function withRowCap(sql, maxRows) {
  const text = sql.trim().replace(/;\s*$/, '')
  if (hasRowLimit(text)) return text
  const head = (text.toLowerCase().match(/^[a-z]+/) ?? [''])[0]
  if (head !== 'select' && head !== 'with' && head !== '(') return text
  if (/^\s*select\s+(@@|current_|version\()/i.test(text) || /^\s*show\b/i.test(text)) return text
  return `${text} LIMIT ${Math.max(1, Math.min(50000, Number(maxRows) || 1000))}`
}
