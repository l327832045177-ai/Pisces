/**
 * Spreadsheet driver.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { executeSheetQuery } from '../excel-sql.js'
import { normalizeValue } from '../util.js'

export const engineName = 'excel'

const workbookCache = new Map()
const SPREADSHEET_EXTENSIONS = new Set(['.xlsx', '.xlsm', '.csv'])

function cellValue(value) {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map(part => part.text ?? '').join('')
    if (value.text !== undefined) return value.text
    if (value.result !== undefined) return cellValue(value.result)
    if (value.error !== undefined) return String(value.error)
    if (value.hyperlink !== undefined) return value.text ?? value.hyperlink
    return JSON.stringify(value)
  }
  return value
}

function splitCsvLine(line, delimiter) {
  const cells = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i]
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') { cell += '"'; i += 1 } else quoted = false
      } else cell += c
      continue
    }
    if (c === '"') { quoted = true; continue }
    if (c === delimiter) { cells.push(cell); cell = ''; continue }
    cell += c
  }
  cells.push(cell)
  return cells
}

async function readCsvSheet(file) {
  const text = await fs.readFile(file, 'utf8')
  const lines = text.split(/\r?\n/).filter((line, index, all) => line.length > 0 || index < all.length - 1)
  const delimiter = (lines[0]?.split(';').length ?? 0) > (lines[0]?.split(',').length ?? 0) ? ';' : ','
  const matrix = lines.map(line => splitCsvLine(line, delimiter))
  return { sheetName: path.basename(file, path.extname(file)), matrix }
}

async function loadWorkbook(file) {
  const stats = await fs.stat(file)
  const key = `${file}|${stats.mtimeMs}|${stats.size}`
  const cached = workbookCache.get(key)
  if (cached) return cached
  const extension = path.extname(file).toLowerCase()
  let book
  if (extension === '.csv') {
    const csv = await readCsvSheet(file)
    book = { sheets: [{ name: csv.sheetName, matrix: csv.matrix }], loadedAt: Date.now() }
  } else if (extension === '.xls') {
    throw new Error('暂不支持旧版 .xls 二进制格式，请在 Excel 中另存为 .xlsx 后重试。')
  } else if (SPREADSHEET_EXTENSIONS.has(extension)) {
    const mod = await import('exceljs')
    const ExcelJS = mod.default ?? mod
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(file)
    const sheets = workbook.worksheets.map((worksheet) => {
      const matrix = []
      worksheet.eachRow({ includeEmpty: false }, (row) => {
        const values = Array.isArray(row.values) ? row.values.slice(1) : []
        matrix.push(values.map(cellValue))
      })
      return { name: worksheet.name, matrix }
    })
    book = { sheets, loadedAt: Date.now() }
  } else {
    throw new Error(`不支持的文件类型 ${extension || '(无扩展名)'}，请选择 .xlsx / .xlsm / .csv 文件。`)
  }
  workbookCache.set(key, book)
  for (const staleKey of workbookCache.keys()) {
    if (staleKey !== key && staleKey.startsWith(`${file}|`)) workbookCache.delete(staleKey)
  }
  return book
}

function tabulate(matrix) {
  if (!matrix || matrix.length === 0) return { columns: [], records: [] }
  const headerRow = matrix[0] ?? []
  const width = matrix.reduce((max, row) => Math.max(max, row.length), 0)
  const used = new Set()
  const names = []
  for (let index = 0; index < Math.max(width, headerRow.length); index += 1) {
    const raw = headerRow[index]
    let name = raw === null || raw === undefined || String(raw).trim() === '' ? `列${index + 1}` : String(raw).trim()
    if (used.has(name)) {
      let suffix = 2
      while (used.has(`${name}_${suffix}`)) suffix += 1
      name = `${name}_${suffix}`
    }
    used.add(name)
    names.push(name)
  }
  const records = []
  for (let index = 1; index < matrix.length; index += 1) {
    const row = matrix[index]
    const record = {}
    let empty = true
    names.forEach((name, column) => {
      const value = row[column]
      record[name] = value === undefined ? null : value
      if (record[name] !== null && record[name] !== '') empty = false
    })
    if (!empty) records.push(record)
  }
  const columns = names.map((name) => {
    const sample = records.slice(0, 200).map(record => record[name]).filter(value => value !== null && value !== '')
    const allNumber = sample.length > 0 && sample.every(value => typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))))
    const allDate = sample.length > 0 && sample.every(value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value))
    return { name, type: allNumber ? 'number' : (allDate ? 'date' : 'text') }
  })
  return { columns, records }
}

function requireFile(profile) {
  const file = String(profile.file ?? '').trim()
  if (!file) throw new Error('该连接还没有指定文件路径。')
  return file
}

async function sheetOf(profile, table) {
  const file = requireFile(profile)
  const book = await loadWorkbook(file)
  const wanted = String(table ?? profile.sheet ?? '').trim().toLowerCase()
  const sheet = book.sheets.find(entry => entry.name.toLowerCase() === wanted) ?? book.sheets[0]
  if (!sheet) throw new Error('工作簿中没有工作表。')
  return { file, sheet, book }
}

export async function test(profile) {
  const file = requireFile(profile)
  const book = await loadWorkbook(file)
  return {
    server: `${path.basename(file)} · ${book.sheets.length} 个工作表`,
    engine: 'excel',
    sheets: book.sheets.map(sheet => sheet.name),
  }
}

export async function listSchemas(profile) {
  const file = requireFile(profile)
  return [{ name: path.basename(file) }]
}

export async function listTables(profile) {
  const file = requireFile(profile)
  const book = await loadWorkbook(file)
  return book.sheets.map((sheet) => {
    const { records, columns } = tabulate(sheet.matrix)
    return { name: sheet.name, kind: 'table', comment: `${records.length} 行 · ${columns.length} 列` }
  })
}

export async function describeTable(profile, _password, _schema, table) {
  const { sheet } = await sheetOf(profile, table)
  const { records, columns } = tabulate(sheet.matrix)
  return {
    columns: columns.map((column, index) => ({
      name: column.name,
      type: column.type,
      nullable: true,
      default: null,
      comment: '',
      position: index + 1,
      key: '',
    })),
    indexes: [],
    comment: `${sheet.name} · ${records.length} 行`,
  }
}

export async function runQuery(profile, _password, sql, options) {
  const started = Date.now()
  const pattern = /(?:from|join)\s+("([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z0-9_$\u4e00-\u9fff]+))/i
  const match = pattern.exec(sql)
  const table = match ? (match[2] ?? match[3] ?? match[4] ?? match[5]) : ''
  if (!table) throw new Error('表格查询需要在 FROM 中写明工作表名称，例如：SELECT * FROM "Sheet1"。')
  const { sheet } = await sheetOf(profile, table)
  const { records, columns } = tabulate(sheet.matrix)
  const result = executeSheetQuery(records, columns, sql)
  const maxRows = Math.max(1, Number(options?.maxRows) || 1000)
  return {
    columns: result.columns,
    rows: result.rows.slice(0, maxRows).map(row => row.map(normalizeValue)),
    rowCount: result.rows.length,
    truncated: result.rows.length > maxRows,
    durationMs: Date.now() - started,
    readOnlySession: true,
    notice: `工作表 ${sheet.name}`,
  }
}

export async function listFiles(directory) {
  const dir = String(directory ?? '').trim()
  if (!dir) throw new Error('请先选择一个目录。')
  const entries = await fs.readdir(dir, { withFileTypes: true })
  return entries
    .filter(entry => entry.isFile() && SPREADSHEET_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
    .map(entry => ({ name: entry.name, path: path.join(dir, entry.name) }))
    .sort((left, right) => left.name.localeCompare(right.name, 'zh'))
}

export async function sheetNames(profile) {
  const book = await loadWorkbook(requireFile(profile))
  return book.sheets.map(sheet => sheet.name)
}
