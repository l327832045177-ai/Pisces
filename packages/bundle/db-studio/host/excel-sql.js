/**
 * A small read-only SQL engine for spreadsheet sheets.
 */

const KEYWORDS = new Set([
  'select', 'distinct', 'from', 'where', 'group', 'by', 'having', 'order', 'limit', 'offset',
  'and', 'or', 'not', 'null', 'is', 'in', 'between', 'like', 'escape', 'asc', 'desc', 'as',
  'cast', 'true', 'false', 'count', 'sum', 'avg', 'min', 'max', 'all',
])

const AGGREGATES = new Set(['count', 'sum', 'avg', 'min', 'max'])

function lex(source) {
  const tokens = []
  let i = 0
  while (i < source.length) {
    const c = source[i]
    if (/\s/.test(c)) { i += 1; continue }
    if (c === '-' && source[i + 1] === '-') {
      while (i < source.length && source[i] !== '\n') i += 1
      continue
    }
    if (c === '/' && source[i + 1] === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    if (c === "'") {
      let text = ''
      i += 1
      while (i < source.length) {
        if (source[i] === "'") {
          if (source[i + 1] === "'") { text += "'"; i += 2; continue }
          i += 1
          break
        }
        text += source[i]; i += 1
      }
      tokens.push({ kind: 'literal', value: text })
      continue
    }
    if (c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c
      let text = ''
      i += 1
      while (i < source.length && source[i] !== close) { text += source[i]; i += 1 }
      i += 1
      tokens.push({ kind: 'ident', value: text, quoted: true })
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      let text = ''
      while (i < source.length && /[0-9.]/.test(source[i])) { text += source[i]; i += 1 }
      tokens.push({ kind: 'literal', value: Number(text) })
      continue
    }
    if (/[A-Za-z_\u4e00-\u9fff]/.test(c)) {
      let text = ''
      while (i < source.length && /[A-Za-z0-9_$\u4e00-\u9fff]/.test(source[i])) { text += source[i]; i += 1 }
      tokens.push({ kind: 'ident', value: text, quoted: false })
      continue
    }
    const pair = source.slice(i, i + 2)
    if (pair === '<=' || pair === '>=' || pair === '<>' || pair === '!=' || pair === '||' || pair === '==') {
      tokens.push({ kind: 'operator', value: pair })
      i += 2
      continue
    }
    if ('+-*/%=<>'.includes(c)) { tokens.push({ kind: 'operator', value: c }); i += 1; continue }
    if ('(),.;'.includes(c)) { tokens.push({ kind: 'punct', value: c }); i += 1; continue }
    throw new Error(`无法识别的字符：${c}`)
  }
  return tokens
}

class Parser {
  constructor(tokens) {
    this.tokens = tokens
    this.index = 0
  }

  peek(offset = 0) { return this.tokens[this.index + offset] }
  atEnd() { return this.index >= this.tokens.length }

  isWord(word, offset = 0) {
    const token = this.peek(offset)
    return Boolean(token) && token.kind === 'ident' && !token.quoted && token.value.toLowerCase() === word
  }

  eatWord(word) {
    if (!this.isWord(word)) return false
    this.index += 1
    return true
  }

  expectWord(word) {
    if (!this.eatWord(word)) throw new Error(`语法错误：期望 ${word.toUpperCase()}，实际是 ${this.describe()}`)
  }

  isPunct(value, offset = 0) {
    const token = this.peek(offset)
    return Boolean(token) && token.kind === 'punct' && token.value === value
  }

  eatPunct(value) {
    if (!this.isPunct(value)) return false
    this.index += 1
    return true
  }

  expectPunct(value) {
    if (!this.eatPunct(value)) throw new Error(`语法错误：期望 "${value}"，实际是 ${this.describe()}`)
  }

  describe() {
    const token = this.peek()
    return token ? `"${token.value}"` : '语句结尾'
  }

  parseStatement() {
    this.expectWord('select')
    const distinct = this.eatWord('distinct')
    const items = this.parseSelectItems()
    this.expectWord('from')
    const from = this.parseTableRef()
    const where = this.eatWord('where') ? this.parseExpression() : null
    let groupBy = []
    if (this.isWord('group')) { this.index += 1; this.expectWord('by'); groupBy = this.parseExpressionList() }
    const having = this.eatWord('having') ? this.parseExpression() : null
    let orderBy = []
    if (this.isWord('order')) {
      this.index += 1
      this.expectWord('by')
      orderBy = this.parseOrderList()
    }
    let limit = null
    let offset = 0
    if (this.eatWord('limit')) {
      limit = this.parseSignedNumber()
      if (this.isWord('offset')) { this.index += 1; offset = this.parseSignedNumber() }
      else if (this.isPunct(',')) {
        this.index += 1
        offset = limit
        limit = this.parseSignedNumber()
      }
    } else if (this.isWord('offset')) {
      this.index += 1
      offset = this.parseSignedNumber()
    }
    if (!this.atEnd()) throw new Error(`语法错误：无法解析 ${this.describe()}`)
    return { distinct, items, from, where, groupBy, having, orderBy, limit, offset }
  }

  parseSignedNumber() {
    const token = this.peek()
    if (!token || token.kind !== 'literal' || typeof token.value !== 'number') {
      throw new Error(`语法错误：LIMIT/OFFSET 需要数字，实际是 ${this.describe()}`)
    }
    this.index += 1
    return Number(token.value)
  }

  parseSelectItems() {
    const items = []
    for (;;) {
      const expr = this.parseExpression()
      let alias = ''
      if (this.eatWord('as')) {
        const token = this.peek()
        if (!token || token.kind !== 'ident') throw new Error('语法错误：AS 之后需要别名')
        alias = token.value
        this.index += 1
      } else if (this.peek()?.kind === 'ident' && !KEYWORDS.has(this.peek().value.toLowerCase())) {
        alias = this.peek().value
        this.index += 1
      }
      items.push({ expr, alias })
      if (!this.eatPunct(',')) break
    }
    return items
  }

  parseTableRef() {
    const token = this.peek()
    if (!token || token.kind !== 'ident') throw new Error('语法错误：FROM 之后需要表名')
    this.index += 1
    let name = token.value
    if (this.isPunct('.')) {
      this.index += 1
      const second = this.peek()
      if (!second || second.kind !== 'ident') throw new Error('语法错误：表名不完整')
      name = second.value
      this.index += 1
    }
    if (this.isWord('join') || this.isPunct(',')) {
      throw new Error('表格数据查询暂不支持 JOIN，请分表查询。')
    }
    return { name }
  }

  parseExpressionList() {
    const list = [this.parseExpression()]
    while (this.eatPunct(',')) list.push(this.parseExpression())
    return list
  }

  parseOrderList() {
    const list = []
    for (;;) {
      const expr = this.parseExpression()
      let direction = 'asc'
      if (this.eatWord('desc')) direction = 'desc'
      else this.eatWord('asc')
      list.push({ expr, direction })
      if (!this.eatPunct(',')) break
    }
    return list
  }

  parseExpression() { return this.parseOr() }

  parseOr() {
    let left = this.parseAnd()
    while (this.isWord('or')) {
      this.index += 1
      left = { kind: 'binary', op: 'or', left, right: this.parseAnd() }
    }
    return left
  }

  parseAnd() {
    let left = this.parseNot()
    while (this.isWord('and')) {
      this.index += 1
      left = { kind: 'binary', op: 'and', left, right: this.parseNot() }
    }
    return left
  }

  parseNot() {
    if (this.isWord('not')) {
      this.index += 1
      return { kind: 'unary', op: 'not', operand: this.parseNot() }
    }
    return this.parseComparison()
  }

  parseComparison() {
    let left = this.parseAdditive()
    for (;;) {
      const token = this.peek()
      if (token?.kind === 'operator' && ['=', '==', '<>', '!=', '<', '<=', '>', '>='].includes(token.value)) {
        this.index += 1
        const op = token.value === '==' ? '=' : (token.value === '!=' ? '<>' : token.value)
        left = { kind: 'binary', op, left, right: this.parseAdditive() }
        continue
      }
      const negated = this.isWord('not') && ['in', 'like', 'between'].some(word => this.isWord(word, 1))
      if (negated) this.index += 1
      if (this.isWord('is')) {
        this.index += 1
        const notNull = this.eatWord('not')
        this.expectWord('null')
        left = { kind: 'isnull', operand: left, negated: notNull }
        continue
      }
      if (this.isWord('in')) {
        this.index += 1
        this.expectPunct('(')
        const list = []
        if (!this.isPunct(')')) {
          list.push(this.parseExpression())
          while (this.eatPunct(',')) list.push(this.parseExpression())
        }
        this.expectPunct(')')
        left = { kind: 'in', operand: left, list, negated }
        continue
      }
      if (this.isWord('between')) {
        this.index += 1
        const low = this.parseAdditive()
        this.expectWord('and')
        const high = this.parseAdditive()
        left = { kind: 'between', operand: left, low, high, negated }
        continue
      }
      if (this.isWord('like')) {
        this.index += 1
        const pattern = this.parseAdditive()
        let escape = null
        if (this.eatWord('escape')) escape = this.parseAdditive()
        left = { kind: 'like', operand: left, pattern, escape, negated }
        continue
      }
      if (negated) this.index -= 1
      return left
    }
  }

  parseAdditive() {
    let left = this.parseMultiplicative()
    for (;;) {
      const token = this.peek()
      if (token?.kind === 'operator' && ['+', '-', '||'].includes(token.value)) {
        this.index += 1
        left = { kind: 'binary', op: token.value, left, right: this.parseMultiplicative() }
        continue
      }
      return left
    }
  }

  parseMultiplicative() {
    let left = this.parseUnary()
    for (;;) {
      const token = this.peek()
      if (token?.kind === 'operator' && ['*', '/', '%'].includes(token.value)) {
        this.index += 1
        left = { kind: 'binary', op: token.value, left, right: this.parseUnary() }
        continue
      }
      return left
    }
  }

  parseUnary() {
    const token = this.peek()
    if (token?.kind === 'operator' && ['-', '+'].includes(token.value)) {
      this.index += 1
      return { kind: 'unary', op: token.value, operand: this.parseUnary() }
    }
    if (this.isWord('not')) {
      this.index += 1
      return { kind: 'unary', op: 'not', operand: this.parseUnary() }
    }
    return this.parsePrimary()
  }

  parsePrimary() {
    const token = this.peek()
    if (!token) throw new Error('语法错误：表达式不完整')
    if (token.kind === 'literal') { this.index += 1; return { kind: 'literal', value: token.value } }
    if (token.kind === 'punct' && token.value === '(') {
      this.index += 1
      const inner = this.parseExpression()
      this.expectPunct(')')
      return inner
    }
    if (token.kind === 'operator' && token.value === '*') { this.index += 1; return { kind: 'star' } }
    if (token.kind !== 'ident') throw new Error(`语法错误：无法解析 ${this.describe()}`)
    const name = token.value
    const lower = name.toLowerCase()
    if (!token.quoted) {
      if (lower === 'true') { this.index += 1; return { kind: 'literal', value: true } }
      if (lower === 'false') { this.index += 1; return { kind: 'literal', value: false } }
      if (lower === 'null') { this.index += 1; return { kind: 'literal', value: null } }
      if (lower === 'cast') {
        this.index += 1
        this.expectPunct('(')
        const operand = this.parseExpression()
        this.expectWord('as')
        let type = ''
        while (this.peek() && !this.isPunct(')')) {
          type += String(this.peek().value).toLowerCase()
          this.index += 1
        }
        this.expectPunct(')')
        return { kind: 'cast', operand, type }
      }
    }
    if (this.isPunct('(', 1)) {
      this.index += 1
      this.expectPunct('(')
      const distinct = this.eatWord('distinct')
      const args = []
      if (!this.isPunct(')')) {
        args.push(this.parseExpression())
        while (this.eatPunct(',')) args.push(this.parseExpression())
      }
      this.expectPunct(')')
      return { kind: 'call', name: lower, args, distinct }
    }
    this.index += 1
    let table = ''
    let column = name
    if (this.isPunct('.')) {
      this.index += 1
      const second = this.peek()
      if (!second || second.kind !== 'ident') throw new Error('语法错误：列名不完整')
      table = name
      column = second.value
      this.index += 1
    }
    return { kind: 'column', table, name: column }
  }
}

function isAggregateNode(node) {
  if (!node || typeof node !== 'object') return false
  if (node.kind === 'call' && AGGREGATES.has(node.name)) return true
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      if (value.some(isAggregateNode)) return true
    } else if (value && typeof value === 'object' && isAggregateNode(value)) return true
  }
  return false
}

function numeric(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'boolean') return value ? 1 : 0
  const parsed = Number(String(value).trim())
  return Number.isFinite(parsed) ? parsed : null
}

function truthy(value) {
  if (value === null || value === undefined) return false
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  return Boolean(value)
}

function compare(left, right) {
  if (left === null || left === undefined || right === null || right === undefined) return null
  if (typeof left === 'number' && typeof right === 'number') return left < right ? -1 : (left > right ? 1 : 0)
  const leftNumber = numeric(left)
  const rightNumber = numeric(right)
  const leftLooksNumeric = typeof left === 'number' || (typeof left === 'string' && String(left).trim() !== '' && leftNumber !== null)
  const rightLooksNumeric = typeof right === 'number' || (typeof right === 'string' && String(right).trim() !== '' && rightNumber !== null)
  if (leftLooksNumeric && rightLooksNumeric) return leftNumber < rightNumber ? -1 : (leftNumber > rightNumber ? 1 : 0)
  if (left instanceof Date && right instanceof Date) return left.getTime() - right.getTime()
  const leftText = String(left)
  const rightText = String(right)
  return leftText < rightText ? -1 : (leftText > rightText ? 1 : 0)
}

function likeToRegExp(pattern, escape) {
  let text = ''
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i]
    if (escape && c === escape) { i += 1; text += pattern[i]?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') ?? ''; continue }
    if (c === '%') { text += '[\\s\\S]*'; continue }
    if (c === '_') { text += '[\\s\\S]'; continue }
    text += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${text}$`, 'i')
}

const STRING_FUNCTIONS = {
  upper: value => (value === null || value === undefined ? null : String(value).toUpperCase()),
  lower: value => (value === null || value === undefined ? null : String(value).toLowerCase()),
  trim: value => (value === null || value === undefined ? null : String(value).trim()),
  length: value => (value === null || value === undefined ? null : String(value).length),
  len: value => (value === null || value === undefined ? null : String(value).length),
  abs: value => { const number = numeric(value); return number === null ? null : Math.abs(number) },
  round: (value, digits) => { const number = numeric(value); return number === null ? null : Number(number.toFixed(digits === null || digits === undefined ? 0 : numeric(digits) ?? 0)) },
  ceil: value => { const number = numeric(value); return number === null ? null : Math.ceil(number) },
  floor: value => { const number = numeric(value); return number === null ? null : Math.floor(number) },
  substr: (value, start, length) => {
    if (value === null || value === undefined) return null
    const text = String(value)
    const from = Math.max(0, (numeric(start) ?? 1) - 1)
    const count = length === undefined || length === null ? undefined : numeric(length) ?? undefined
    return count === undefined ? text.slice(from) : text.slice(from, from + count)
  },
  substring: (value, start, length) => STRING_FUNCTIONS.substr(value, start, length),
  replace: (value, from, to) => (value === null || value === undefined ? null : String(value).split(String(from ?? '')).join(String(to ?? ''))),
  concat: (...args) => args.map(value => (value === null || value === undefined ? '' : String(value))).join(''),
  ifnull: (value, fallback) => (value === null || value === undefined ? fallback : value),
  coalesce: (...args) => args.find(value => value !== null && value !== undefined) ?? null,
  nullif: (left, right) => (compare(left, right) === 0 ? null : left),
  now: () => new Date().toISOString(),
  date: value => { const date = value instanceof Date ? value : new Date(value); return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10) },
}

function evaluate(node, row, group) {
  switch (node.kind) {
    case 'literal': return node.value
    case 'star': return 1
    case 'column': {
      if (!row) return null
      const key = row.__lookup?.get(node.name.toLowerCase()) ?? node.name
      return row[key] ?? null
    }
    case 'cast': {
      const value = evaluate(node.operand, row, group)
      if (node.type.includes('int') || node.type.includes('number') || node.type.includes('decimal') || node.type.includes('double') || node.type.includes('real')) return numeric(value)
      if (node.type.includes('char') || node.type.includes('text') || node.type.includes('var')) return value === null ? null : String(value)
      return value
    }
    case 'unary': {
      if (node.op === 'not') return !truthy(evaluate(node.operand, row, group))
      const value = numeric(evaluate(node.operand, row, group))
      return value === null ? null : (node.op === '-' ? -value : value)
    }
    case 'binary': {
      if (node.op === 'and') return truthy(evaluate(node.left, row, group)) && truthy(evaluate(node.right, row, group))
      if (node.op === 'or') return truthy(evaluate(node.left, row, group)) || truthy(evaluate(node.right, row, group))
      const left = evaluate(node.left, row, group)
      const right = evaluate(node.right, row, group)
      if (node.op === '||') return `${left ?? ''}${right ?? ''}`
      if (['+', '-', '*', '/', '%'].includes(node.op)) {
        const a = numeric(left)
        const b = numeric(right)
        if (a === null || b === null) return null
        if (node.op === '+') return a + b
        if (node.op === '-') return a - b
        if (node.op === '*') return a * b
        if (node.op === '/') return b === 0 ? null : a / b
        return b === 0 ? null : a % b
      }
      const order = compare(left, right)
      if (order === null) return null
      if (node.op === '=') return order === 0
      if (node.op === '<>') return order !== 0
      if (node.op === '<') return order < 0
      if (node.op === '<=') return order <= 0
      if (node.op === '>') return order > 0
      if (node.op === '>=') return order >= 0
      return null
    }
    case 'isnull': {
      const value = evaluate(node.operand, row, group)
      const isNull = value === null || value === undefined
      return node.negated ? !isNull : isNull
    }
    case 'in': {
      const value = evaluate(node.operand, row, group)
      const found = node.list.some(item => compare(value, evaluate(item, row, group)) === 0)
      return node.negated ? !found : found
    }
    case 'between': {
      const value = evaluate(node.operand, row, group)
      const low = compare(value, evaluate(node.low, row, group))
      const high = compare(value, evaluate(node.high, row, group))
      const inside = low !== null && high !== null && low >= 0 && high <= 0
      return node.negated ? !inside : inside
    }
    case 'like': {
      const value = evaluate(node.operand, row, group)
      if (value === null || value === undefined) return null
      const pattern = String(evaluate(node.pattern, row, group) ?? '')
      const escape = node.escape ? String(evaluate(node.escape, row, group) ?? '') : null
      const matched = likeToRegExp(pattern, escape).test(String(value))
      return node.negated ? !matched : matched
    }
    case 'call': return evaluateCall(node, row, group)
    default: return null
  }
}

function evaluateCall(node, row, group) {
  const rows = group ?? (row ? [row] : [])
  switch (node.name) {
    case 'count': {
      if (node.args.length === 1 && node.args[0].kind === 'star') return rows.length
      const values = rows.map(item => evaluate(node.args[0], item, null)).filter(value => value !== null && value !== undefined)
      return node.distinct ? new Set(values.map(value => String(value))).size : values.length
    }
    case 'sum': {
      const values = rows.map(item => numeric(evaluate(node.args[0], item, null))).filter(value => value !== null)
      return values.length === 0 ? null : values.reduce((total, value) => total + value, 0)
    }
    case 'avg': {
      const values = rows.map(item => numeric(evaluate(node.args[0], item, null))).filter(value => value !== null)
      return values.length === 0 ? null : values.reduce((total, value) => total + value, 0) / values.length
    }
    case 'min': {
      const values = rows.map(item => evaluate(node.args[0], item, null)).filter(value => value !== null && value !== undefined)
      if (values.length === 0) return null
      return values.reduce((best, value) => (compare(value, best) < 0 ? value : best))
    }
    case 'max': {
      const values = rows.map(item => evaluate(node.args[0], item, null)).filter(value => value !== null && value !== undefined)
      if (values.length === 0) return null
      return values.reduce((best, value) => (compare(value, best) > 0 ? value : best))
    }
    default: break
  }
  const implementation = STRING_FUNCTIONS[node.name]
  if (!implementation) throw new Error(`表格查询不支持函数 ${node.name.toUpperCase()}()`)
  const args = node.args.map(arg => evaluate(arg, row, group))
  return implementation(...args)
}

function expressionLabel(expr) {
  if (expr.kind === 'column') return expr.name
  if (expr.kind === 'call') return `${expr.name}(${expr.args.map(expressionLabel).join(',')})`
  if (expr.kind === 'literal') return String(expr.value)
  if (expr.kind === 'binary') return `${expressionLabel(expr.left)}${expr.op}${expressionLabel(expr.right)}`
  return 'expr'
}

function prepareRows(records, columns) {
  const lookup = new Map()
  for (const column of columns) lookup.set(String(column.name).toLowerCase(), column.name)
  return records.map((record) => {
    const row = { ...record }
    row.__lookup = lookup
    return row
  })
}

export function executeSheetQuery(records, columns, sql) {
  const parser = new Parser(lex(sql))
  const plan = parser.parseStatement()
  const rows = prepareRows(records, columns)
  const filtered = plan.where ? rows.filter(row => truthy(evaluate(plan.where, row, null))) : rows
  const grouped = plan.groupBy.length > 0 || isAggregateNode(plan.items.map(item => item.expr)) || (plan.having && isAggregateNode(plan.having))
  const expanded = []
  for (let index = 0; index < plan.items.length; index += 1) {
    const item = plan.items[index]
    if (item.expr.kind === 'star') {
      for (const column of columns) expanded.push({ name: column.name, source: { kind: 'column', table: '', name: column.name } })
      continue
    }
    expanded.push({ name: item.alias || expressionLabel(item.expr), source: item.expr })
  }

  let output = []
  if (grouped) {
    const groups = new Map()
    if (plan.groupBy.length === 0) {
      groups.set('__all__', { representative: filtered[0] ?? null, rows: filtered })
    } else {
      for (const row of filtered) {
        const key = JSON.stringify(plan.groupBy.map(expr => evaluate(expr, row, null)))
        const bucket = groups.get(key)
        if (bucket) bucket.rows.push(row)
        else groups.set(key, { representative: row, rows: [row] })
      }
    }
    for (const group of groups.values()) {
      if (plan.having && !truthy(evaluate(plan.having, group.representative, group.rows))) continue
      output.push({
        representative: group.representative,
        group: group.rows,
        values: expanded.map(item => evaluate(item.source, group.representative, group.rows)),
      })
    }
  } else {
    for (const row of filtered) {
      output.push({ representative: row, group: [row], values: expanded.map(item => evaluate(item.source, row, null)) })
    }
  }

  if (plan.distinct) {
    const seen = new Set()
    output = output.filter((entry) => {
      const key = JSON.stringify(entry.values)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  if (plan.orderBy.length > 0) {
    const decorated = output.map(entry => ({ entry, keys: plan.orderBy.map((order) => {
      const aliasIndex = expanded.findIndex(column => column.name.toLowerCase() === expressionLabel(order.expr).toLowerCase())
      if (order.expr.kind === 'column' && aliasIndex >= 0) return entry.values[aliasIndex]
      return evaluate(order.expr, entry.representative, entry.group)
    }) }))
    decorated.sort((left, right) => {
      for (let index = 0; index < plan.orderBy.length; index += 1) {
        const direction = plan.orderBy[index].direction === 'desc' ? -1 : 1
        const order = compare(left.keys[index] ?? null, right.keys[index] ?? null)
        if (order === null) continue
        if (order !== 0) return order * direction
      }
      return 0
    })
    output = decorated.map(item => item.entry)
  }

  const start = Math.max(0, plan.offset ?? 0)
  const end = plan.limit === null || plan.limit === undefined ? undefined : start + Math.max(0, plan.limit)
  const sliced = output.slice(start, end)

  return {
    columns: expanded.map((column, index) => {
      const values = sliced.map(entry => entry.values[index])
      const type = values.every(value => value === null || typeof value === 'number') ? 'number'
        : values.every(value => value === null || value === true || value === false) ? 'boolean'
          : 'text'
      return { name: column.name, type }
    }),
    rows: sliced.map(entry => entry.values.map(value => (value === undefined ? null : value))),
    rowCount: sliced.length,
  }
}
