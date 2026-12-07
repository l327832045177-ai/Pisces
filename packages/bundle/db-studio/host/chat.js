/** Natural-language SQL assistance on top of the studio's schema context. */
import { ENGINE_LABELS } from './service.js'

const DIALECT = {
  postgres: 'PostgreSQL',
  kingbase: '人大金仓 KingbaseES（PostgreSQL 兼容语法）',
  mysql: 'MySQL 8（反引号标识符）',
  dm: '达梦 DM8（Oracle 兼容语法，分页可用 LIMIT）',
  excel: '本插件内置的表格 SQL：单表 SELECT，支持 WHERE / GROUP BY / HAVING / ORDER BY / LIMIT，支持 COUNT/SUM/AVG/MIN/MAX 与常用字符串函数，不支持 JOIN',
}

const MAX_PROMPT_CHARS = 24000

export function buildSystemPrompt(profile) {
  const dialect = DIALECT[profile.engine] ?? profile.engine
  return [
    '你是 PISCES 数据库工作室中的 SQL 助手。这个工作室是只读的：只能查看与查询，不能新增、修改、删除数据，也不能改表结构。',
    '',
    '必须遵守：',
    '1. 只生成查询语句（SELECT 或 WITH ... SELECT）。绝不生成 INSERT / UPDATE / DELETE / MERGE / DDL / 存储过程调用。',
    `2. 目标数据库方言：${dialect}。`,
    '3. 只能使用“可用表结构”里出现过的表和字段，不要臆造名称；不确定时先提问。',
    '4. 用户用 @ 提到的表是本次查询的重点，请优先使用这些表。',
    '5. 回答结构：先用一两句中文说明思路，然后给出一个 ```sql 代码块。除非用户要求，否则在查询末尾加上 LIMIT 控制返回行数。',
    '6. 如果问题与当前连接无关或缺少必要信息，直接说明并询问，不要编造表结构。',
  ].join('\n')
}

export function buildContextBlock({ profile, detail, activeSql, pinned }) {
  const lines = []
  lines.push(`当前连接：${profile.name}（${ENGINE_LABELS[profile.engine] ?? profile.engine}）`)
  if (profile.engine === 'excel') lines.push(`文件：${profile.file || '(未设置)'}`)
  else lines.push(`地址：${profile.host}:${profile.port}${profile.database ? ` / ${profile.database}` : ''}`)
  if (pinned && pinned.length > 0) lines.push(`用户 @ 指定的表：${pinned.join('、')}`)
  if (activeSql && activeSql.trim()) {
    lines.push('')
    lines.push('编辑器当前 SQL：')
    lines.push('```sql')
    lines.push(activeSql.trim().slice(0, 4000))
    lines.push('```')
  }
  lines.push('')
  lines.push('可用表结构：')
  if (!detail || detail.length === 0) {
    lines.push('（用户还没有在左侧选中或 @ 指定任何表；如需具体字段请先询问用户。）')
  }
  for (const table of detail ?? []) {
    const label = table.schema ? `${table.schema}.${table.table}` : table.table
    lines.push('')
    lines.push(`### ${label}${table.comment ? `  — ${table.comment}` : ''}`)
    if (table.error) {
      lines.push(`（读取结构失败：${table.error}）`)
      continue
    }
    for (const column of (table.columns ?? []).slice(0, 80)) {
      const notes = []
      if (column.key === 'PK') notes.push('主键')
      if (column.comment) notes.push(column.comment)
      if (column.nullable === false) notes.push('NOT NULL')
      lines.push(`- ${column.name} ${column.type}${notes.length > 0 ? `  -- ${notes.join('；')}` : ''}`)
    }
    if ((table.columns ?? []).length > 80) lines.push(`- …（另有 ${table.columns.length - 80} 个字段未列出）`)
  }
  const text = lines.join('\n')
  return text.length > MAX_PROMPT_CHARS ? `${text.slice(0, MAX_PROMPT_CHARS)}\n…（结构过长已截断）` : text
}

export function buildUserTurn(history, question) {
  const turns = (history ?? []).filter(message => message && message.content).slice(-8)
  const parts = []
  if (turns.length > 0) {
    parts.push('【对话记录】')
    for (const message of turns) {
      parts.push(`${message.role === 'user' ? '用户' : '助手'}：${String(message.content).slice(0, 4000)}`)
    }
    parts.push('')
  }
  parts.push('【当前问题】')
  parts.push(String(question ?? '').slice(0, 8000))
  return parts.join('\n')
}

export async function* streamAnswer(llm, selection, request) {
  const stream = llm.stream({
    provider: selection.provider,
    model: selection.model,
    reasoningEffort: selection.reasoningEffort,
    system: request.system,
    messages: [{ role: 'user', content: [{ type: 'text', text: request.turn }] }],
    signal: request.signal,
    temperature: 0.1,
  })
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') yield chunk.text
    else if (chunk.type === 'finish') {
      if (chunk.reason?.kind === 'error') throw new Error(chunk.reason.failure?.message ?? '模型调用失败')
      if (chunk.reason?.kind === 'aborted') throw new Error('模型调用已取消')
      return
    }
  }
}
