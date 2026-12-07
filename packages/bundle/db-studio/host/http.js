/** JSON and event-stream API served under /dbstudio for the studio page. */
import { streamAnswer, buildSystemPrompt, buildContextBlock, buildUserTurn } from './chat.js'
import { ENGINE_LABELS } from './service.js'
import { errorMessage } from './util.js'

const MAX_BODY_BYTES = 2 * 1024 * 1024

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求内容过大。'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text) { resolve({}); return }
      try { resolve(JSON.parse(text)) } catch { reject(new Error('请求内容不是合法 JSON。')) }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, payload) {
  const text = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text),
  })
  res.end(text)
}

function modelRoute(ctx) {
  const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
  if (!selection?.provider || !selection?.model) return null
  return {
    provider: selection.provider,
    model: selection.model,
    reasoningEffort: selection.reasoningEffort ?? selection.reasoning,
  }
}

async function handleChat(ctx, studio, body, req, res) {
  const llm = ctx.get('llm')
  if (!llm) {
    sendJson(res, 200, { ok: false, error: '当前部署没有可用的模型服务，无法使用自然语言生成 SQL。' })
    return
  }
  const route = modelRoute(ctx)
  if (!route) {
    sendJson(res, 200, { ok: false, error: '还没有选择默认模型，请先在模型设置里选择一个模型。' })
    return
  }
  const profile = await studio.profile(body.profileId)
  const pinnedTables = Array.isArray(body.pinned) ? body.pinned : []
  const context = await studio.contextOf(body.profileId, pinnedTables.length > 0 ? pinnedTables : (body.tables ?? []))
  const system = `${buildSystemPrompt(profile)}\n\n${buildContextBlock({
    profile,
    detail: context.detail,
    activeSql: body.sql,
    pinned: pinnedTables.map(table => (table.schema ? `${table.schema}.${table.name}` : table.name)),
  })}`
  const turn = buildUserTurn(body.history, body.question)
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  const controller = new AbortController()
  req.on('close', () => { controller.abort() })
  const write = (payload) => {
    try { res.write(`data: ${JSON.stringify(payload)}\n\n`) } catch {}
  }
  write({ type: 'meta', model: `${route.provider}/${route.model}` })
  try {
    for await (const delta of streamAnswer(llm, route, { system, turn, signal: controller.signal })) {
      write({ type: 'delta', text: delta })
    }
    write({ type: 'done' })
  } catch (error) {
    write({ type: 'error', message: errorMessage(error) })
  } finally {
    try { res.end() } catch {}
  }
}

export function createHttpHandler(ctx, studio) {
  return async function handle(req, res) {
    let action = ''
    try {
      const url = new URL(req.url ?? '/', 'http://studio.local')
      action = url.pathname.replace(/^\/dbstudio\/?/, '').replace(/\/$/, '')
      if (req.method === 'GET' && (action === '' || action === 'ping')) {
        sendJson(res, 200, { ok: true, engines: ENGINE_LABELS })
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: '只支持 POST 请求。' })
        return
      }
      const body = await readBody(req)
      switch (action) {
        case 'profiles': {
          const profiles = await studio.store.list()
          sendJson(res, 200, { ok: true, profiles, engines: ENGINE_LABELS, model: modelRoute(ctx) })
          return
        }
        case 'profile/save': {
          const profile = await studio.store.save(body.profile ?? {}, body.password)
          sendJson(res, 200, { ok: true, profile })
          return
        }
        case 'profile/delete': {
          await studio.store.remove(String(body.id ?? ''))
          sendJson(res, 200, { ok: true })
          return
        }
        case 'profile/test': {
          if (body.profile && body.profile.engine) {
            const draft = { ...body.profile, id: body.profile.id ?? '__draft__' }
            let password = typeof body.password === 'string' ? body.password : ''
            if (!password && body.profile.id) password = await studio.store.getSecret(body.profile.id)
            const driver = studio.driver(draft)
            const info = await driver.test(draft, password)
            sendJson(res, 200, { ok: true, profile: draft, info })
          } else if (body.id) {
            const result = await studio.test(String(body.id))
            sendJson(res, 200, { ok: true, ...result })
          } else {
            sendJson(res, 200, { ok: false, error: '缺少连接参数。' })
          }
          return
        }
        case 'schemas': {
          const result = await studio.schemas(String(body.id ?? ''))
          sendJson(res, 200, { ok: true, ...result })
          return
        }
        case 'tables': {
          const result = await studio.tables(String(body.id ?? ''), body.schema ?? '')
          sendJson(res, 200, { ok: true, ...result })
          return
        }
        case 'describe': {
          const result = await studio.describe(String(body.id ?? ''), body.schema ?? '', String(body.table ?? ''))
          sendJson(res, 200, { ok: true, ...result })
          return
        }
        case 'query': {
          const result = await studio.query(String(body.id ?? ''), String(body.sql ?? ''), {
            maxRows: body.maxRows,
            timeoutMs: body.timeoutMs,
          })
          sendJson(res, 200, { ok: true, result })
          return
        }
        case 'files': {
          const files = await studio.listFiles(body.dir)
          sendJson(res, 200, { ok: true, files })
          return
        }
        case 'sheets': {
          const sheets = await studio.sheets(String(body.id ?? ''))
          sendJson(res, 200, { ok: true, sheets })
          return
        }
        case 'model': {
          sendJson(res, 200, { ok: true, model: modelRoute(ctx) })
          return
        }
        case 'chat': {
          await handleChat(ctx, studio, body, req, res)
          return
        }
        default:
          sendJson(res, 404, { ok: false, error: `未知接口：${action}` })
      }
    } catch (error) {
      if (!res.headersSent) sendJson(res, 200, { ok: false, error: errorMessage(error), readOnly: Boolean(error?.readOnly) })
      else { try { res.end() } catch {} }
    }
  }
}
