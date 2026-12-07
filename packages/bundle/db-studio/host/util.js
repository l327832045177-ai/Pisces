/** Shared value and type helpers for every studio driver. */

const OID_TYPES = {
  16: 'bool', 17: 'bytea', 18: 'char', 19: 'name', 20: 'int8', 21: 'int2', 23: 'int4',
  25: 'text', 26: 'oid', 114: 'json', 142: 'xml', 700: 'float4', 701: 'float8',
  790: 'money', 1042: 'char', 1043: 'varchar', 1082: 'date', 1083: 'time',
  1114: 'timestamp', 1184: 'timestamptz', 1186: 'interval', 1266: 'timetz',
  1700: 'numeric', 2950: 'uuid', 3802: 'jsonb',
}

const MYSQL_TYPES = {
  0: 'decimal', 1: 'tinyint', 2: 'smallint', 3: 'int', 4: 'float', 5: 'double',
  7: 'timestamp', 8: 'bigint', 9: 'mediumint', 10: 'date', 11: 'time', 12: 'datetime',
  13: 'year', 15: 'varchar', 16: 'bit', 245: 'json', 246: 'decimal', 247: 'enum',
  248: 'set', 249: 'blob', 250: 'mediumblob', 251: 'longblob', 252: 'text',
  253: 'varchar', 254: 'char', 255: 'geometry',
}

export function pgTypeName(oid) {
  return OID_TYPES[oid] ?? `oid:${oid}`
}

export function mysqlTypeName(id) {
  return MYSQL_TYPES[id] ?? `type:${id}`
}

export function normalizeValue(value) {
  if (value === null || value === undefined) return null
  const type = typeof value
  if (type === 'string' || type === 'boolean') return value
  if (type === 'number') return Number.isFinite(value) ? value : String(value)
  if (type === 'bigint') return value.toString()
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  if (Buffer.isBuffer(value)) return value.length > 256 ? `0x${value.subarray(0, 256).toString('hex')}…` : `0x${value.toString('hex')}`
  if (Array.isArray(value)) return value.map(normalizeValue)
  try { return JSON.parse(JSON.stringify(value)) } catch { return String(value) }
}

export function quoteIdent(engine, name) {
  if (engine === 'mysql') return `\`${String(name).replace(/`/g, '``')}\``
  return `"${String(name).replace(/"/g, '""')}"`
}

export function stringLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

export function qualified(engine, schema, table) {
  return schema ? `${quoteIdent(engine, schema)}.${quoteIdent(engine, table)}` : quoteIdent(engine, table)
}

const HINTS = [
  [/ECONNREFUSED/i, '连接被拒绝：请确认主机与端口正确、数据库已启动，且监听地址允许远程连接。'],
  [/ETIMEDOUT|timeout|time out/i, '连接超时：请检查网络、防火墙或 VPN。'],
  [/ENOTFOUND|getaddrinfo|EAI_AGAIN/i, '主机名无法解析：请检查主机名或 DNS 设置。'],
  [/ECONNRESET|EPIPE/i, '连接被重置：请检查服务端的连接限制、SSL 设置或代理。'],
  [/password|authentication|28P01|28000|1045|口令|not authorized/i, '认证失败：请检查用户名、密码与该账号的登录权限。'],
  [/database .* does not exist|3D000|1049/i, '目标数据库不存在：请检查“数据库”一栏。'],
  [/permission denied|42501|1142/i, '权限不足：该账号没有读取该对象的权限。'],
  [/relation .* does not exist|42P01|1146|table or view does not exist/i, '对象不存在：请检查模式与表名是否正确。'],
]

export function errorMessage(error) {
  if (!error) return '未知错误'
  const code = error.code ? `[${error.code}] ` : ''
  const message = `${code}${error.message ?? String(error)}`
  const text = `${error.code ?? ''} ${error.message ?? ''}`
  const hint = HINTS.find(([pattern]) => pattern.test(text))
  return hint ? `${message}\n${hint[1]}` : message
}
