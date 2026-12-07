/**
 * PISCES 统一登录认证与账号管理后台服务。
 *
 * 同时承载两部分能力：
 * 1. PISCES 客户端 OAuth2 + PKCE (S256) 登录授权与会话校验接口（兼容本地/公网 IP/HTTPS 反向代理）
 * 2. Web 账号管理后台（/admin）：分配账号、停用/启用、有效期控制、重置密码、查看并强制下线在线设备、审计日志
 *
 * 零第三方依赖，Node 20/22/24 直接运行：`node server.mjs`
 */
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PiscesAuthStore } from './store.mjs'
import { renderAdminHtml } from './admin-ui.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const configFile = join(here, 'config.json')
const fileConfig = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {}

const port = Number(process.env.PISCES_AUTH_PORT ?? fileConfig.port ?? 8787)
const listenHost = process.env.PISCES_AUTH_HOST ?? fileConfig.host ?? '0.0.0.0'
const configuredPublicOrigin = (process.env.PISCES_PUBLIC_ORIGIN ?? process.env.PISCES_AUTH_ORIGIN ?? fileConfig.publicOrigin ?? '').trim().replace(/\/+$/, '')
const autoUser = (process.env.PISCES_AUTH_AUTO_USER ?? '').trim()
const attemptTtlMs = 10 * 60 * 1000
const codeTtlMs = 2 * 60 * 1000
const adminSessionHours = Number(fileConfig.adminSessionHours ?? 12)
const ADMIN_COOKIE = 'pisces_admin_session'

const store = new PiscesAuthStore({
  dataDir: join(here, 'data'),
  legacyUsersFile: join(here, 'users.json'),
  tokenTtlDays: Number(process.env.PISCES_TOKEN_TTL_DAYS ?? fileConfig.tokenTtlDays ?? 30),
})

/** authorize_id -> { id, state, redirectUri, challenge, loginSource, locale, origin, expiresAt } */
const attempts = new Map()
/** code -> { userId, challenge, origin, expiresAt } */
const codes = new Map()

const sha256 = value => createHash('sha256').update(value).digest()
const base64url = value => value.toString('base64').replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const challengeMatches = (challenge, verifier) => base64url(sha256(verifier)) === challenge

function escHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

function clientIpOf(request) {
  const xff = request.headers['x-forwarded-for']
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim()
  return (request.socket?.remoteAddress ?? '').replace(/^::ffff:/, '')
}

/**
 * 动态识别当前请求的对外 Origin：
 * 优先使用显式配置的 publicOrigin；未配置时根据反向代理头或 Host 头自动推导，
 * 确保无论是本机 127.0.0.1:8787、局域网 IP 还是公司外网服务器 IP/域名，回调与授权页地址始终一致。
 */
function resolveRequestOrigin(request) {
  if (configuredPublicOrigin) return configuredPublicOrigin
  const xfProto = typeof request.headers['x-forwarded-proto'] === 'string'
    ? request.headers['x-forwarded-proto'].split(',')[0].trim()
    : ''
  const proto = xfProto === 'https' ? 'https' : 'http'
  const host = (typeof request.headers['x-forwarded-host'] === 'string' && request.headers['x-forwarded-host'].split(',')[0].trim())
    || request.headers.host
    || `127.0.0.1:${port}`
  return `${proto}://${host}`
}

function profileOf(user) {
  return {
    id: user.id,
    email: user.email || `${user.username}@pisces.local`,
    mobile: user.phone ?? '',
    id_profile: {
      name: user.name || user.username,
      picture: user.avatar ?? null,
    },
  }
}

function walletOf() {
  return {
    normal_wallets: [{ currency: 'CNY', balance: '0.00' }],
    bonus_wallets: [{ currency: 'CNY', balance: '0.00' }],
  }
}

function sendJson(response, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
    ...extraHeaders,
  })
  response.end(payload)
}

function ok(response, bizData) {
  sendJson(response, 200, { code: 0, data: { biz_code: 0, biz_data: bizData } })
}

function bizFail(response, bizCode, message) {
  sendJson(response, 200, { code: 0, data: { biz_code: bizCode, biz_data: { message } } })
}

function unauthorized(response) {
  sendJson(response, 401, { code: 40003, data: { biz_code: 40003, biz_data: { message: 'unauthorized' } } })
}

async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 1_000_000) throw new Error('body too large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function readForm(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 256_000) throw new Error('form too large')
    chunks.push(chunk)
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
}

function tokenOf(request) {
  const value = request.headers['x-dsh-auth-token']
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function parseCookies(request) {
  const header = request.headers.cookie
  if (typeof header !== 'string' || !header) return {}
  const out = {}
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim())
  }
  return out
}

function clientAuthPage(title, body, theme = 'dark') {
  const isLight = theme === 'light'
  return `<!doctype html>
<html lang="zh-CN" data-theme="${isLight ? 'light' : 'dark'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(title)}</title>
<style>
  :root { color-scheme: ${isLight ? 'light' : 'dark'}; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: ${isLight ? '#f1f7f9' : '#0f2533'};
    color: ${isLight ? '#0f172a' : '#e2e8f0'};
    font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    user-select: none;
  }
  .drag-bar { position: fixed; top: 0; left: 0; right: 0; height: 32px; -webkit-app-region: drag; }
  .card {
    width: min(92vw, 376px); padding: 28px 28px 26px; border-radius: 16px;
    background: ${isLight ? '#ffffff' : 'rgba(15, 23, 42, 0.78)'};
    border: 1px solid ${isLight ? '#dbe6ec' : 'rgba(148, 163, 184, 0.18)'};
    box-shadow: ${isLight ? '0 12px 36px rgba(15, 56, 73, 0.10)' : '0 20px 50px rgba(0, 0, 0, 0.40)'};
  }
  h1 { margin: 0 0 4px; font-size: 21px; font-weight: 700; letter-spacing: .4px; }
  p.sub { margin: 0 0 20px; font-size: 13px; color: ${isLight ? '#64748b' : '#94a3b8'}; }
  label { display: block; margin: 12px 0 6px; font-size: 12.5px; font-weight: 600; color: ${isLight ? '#334155' : '#cbd5e1'}; }
  input {
    width: 100%; padding: 10px 12px; border-radius: 9px;
    border: 1px solid ${isLight ? '#cbd5e1' : '#334155'};
    background: ${isLight ? '#f8fafc' : '#0b1522'};
    color: ${isLight ? '#0f172a' : '#f1f5f9'}; font-size: 14px; outline: none;
  }
  input:focus { border-color: #0ea5e9; box-shadow: 0 0 0 3px rgba(14,165,233,.18); }
  button {
    width: 100%; margin-top: 20px; padding: 11px; border: 0; border-radius: 9px; cursor: pointer;
    font-size: 14.5px; font-weight: 600; color: #ffffff;
    background: linear-gradient(135deg, #0284c7, #0ea5e9);
  }
  button:hover { filter: brightness(1.06); }
  .err {
    margin-top: 14px; padding: 9px 11px; border-radius: 8px; font-size: 12.5px;
    background: rgba(239, 68, 68, 0.14); color: ${isLight ? '#b91c1c' : '#fca5a5'};
    border: 1px solid rgba(239, 68, 68, 0.28);
  }
</style>
</head>
<body>
  <div class="drag-bar"></div>
  <div class="card">${body}</div>
</body>
</html>`
}

function authorizePage(attemptId, error, usernameValue = '', theme = 'dark') {
  return clientAuthPage('PISCES 账号登录', `
    <h1>PISCES</h1>
    <p class="sub">请使用单位分配的账号登录软件</p>
    <form method="post" action="./authorize">
      <input type="hidden" name="authorize_id" value="${escHtml(attemptId)}">
      <input type="hidden" name="theme" value="${escHtml(theme)}">
      <label for="username">登录账号</label>
      <input id="username" name="username" value="${escHtml(usernameValue)}" autocomplete="username" required autofocus>
      <label for="password">登录密码</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <button type="submit">登 录</button>
    </form>
    ${error ? `<div role="alert" class="err">${escHtml(error)}</div>` : ''}
  `, theme)
}

function completeAuthorization(response, attempt, user) {
  const code = randomBytes(32).toString('base64url')
  codes.set(code, {
    userId: user.id,
    challenge: attempt.challenge,
    origin: attempt.origin,
    expiresAt: Date.now() + codeTtlMs,
  })
  attempts.delete(attempt.id)
  const target = new URL(attempt.redirectUri)
  target.searchParams.set('code', code)
  target.searchParams.set('state', attempt.state)
  response.writeHead(302, { location: target.href, 'cache-control': 'no-store' })
  response.end()
}

function requireAdmin(request, response) {
  if (request.headers['x-pisces-admin'] !== '1') {
    sendJson(response, 403, { ok: false, error: '非法管理请求' })
    return null
  }
  const cookies = parseCookies(request)
  const admin = store.verifyAdminSession(cookies[ADMIN_COOKIE])
  if (!admin) {
    sendJson(response, 401, { ok: false, error: '管理员未登录或会话已过期' })
    return null
  }
  return admin
}

const server = createServer(async (request, response) => {
  const reqOrigin = resolveRequestOrigin(request)
  const url = new URL(request.url ?? '/', reqOrigin)
  const ip = clientIpOf(request)

  if (url.pathname !== '/healthz') {
    console.log(`[pisces-auth] ${request.method ?? ''} ${url.pathname} (${ip})`)
  }

  try {
    // ── 健康检查 ──
    if (request.method === 'GET' && url.pathname === '/healthz') {
      sendJson(response, 200, {
        ok: true,
        users: store.data.users.length,
        tokens: store.data.sessions.length,
      })
      return
    }

    // ── 根路径与无斜杠 /admin 统一使用相对路由跳 ./admin/，确保任意反向代理路径下相对请求稳定 ──
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/admin')) {
      response.writeHead(302, { location: './admin/' })
      response.end()
      return
    }

    // ── 管理后台页面（固定落在 .../admin/ 目录语义下，内部全部使用 ./api/... 相对路由） ──
    if (request.method === 'GET' && url.pathname === '/admin/') {
      const html = renderAdminHtml()
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      })
      response.end(html)
      return
    }

    // ── 管理后台 API（同时兼容相对路径 /admin/api/* 与旧路径 /admin-api/*） ──
    const adminApiPath = url.pathname.startsWith('/admin/api/')
      ? `/admin-api/${url.pathname.slice('/admin/api/'.length)}`
      : url.pathname.startsWith('/admin-api/')
        ? url.pathname
        : null

    if (adminApiPath !== null) {
      if (request.method === 'POST' && adminApiPath === '/admin-api/login') {
        const body = await readJson(request)
        const auth = store.authenticateUser(body.username, body.password, {
          ip,
          source: 'admin',
          requireAdmin: true,
        })
        if (!auth.ok) {
          sendJson(response, 401, { ok: false, error: auth.message })
          return
        }
        const sessionToken = store.issueAdminSession(auth.user.id, ip, adminSessionHours)
        const maxAge = Math.max(1, adminSessionHours) * 3600
        sendJson(response, 200, { ok: true, user: store.sanitizeUser(auth.user) }, {
          'set-cookie': `${ADMIN_COOKIE}=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`,
        })
        return
      }

      if (request.method === 'POST' && adminApiPath === '/admin-api/logout') {
        const cookies = parseCookies(request)
        store.revokeAdminSession(cookies[ADMIN_COOKIE])
        sendJson(response, 200, { ok: true }, {
          'set-cookie': `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
        })
        return
      }

      const admin = requireAdmin(request, response)
      if (!admin) return

      if (request.method === 'GET' && adminApiPath === '/admin-api/overview') {
        store.pruneExpired()
        sendJson(response, 200, {
          ok: true,
          me: store.sanitizeUser(admin),
          serverOrigin: reqOrigin,
          defaultAdminPwd: store.hasDefaultAdminPassword(),
          users: store.listUsers(),
          sessions: store.listSessions(),
          logs: store.data.auditLogs.slice(0, 200),
        })
        return
      }

      if (request.method === 'POST' && adminApiPath === '/admin-api/change-password') {
        const body = await readJson(request)
        store.resetUserPassword(admin.id, body.password, admin.username, ip)
        // 重新签发当前管理员后台 Cookie，避免改密后自己掉线
        const nextCookie = store.issueAdminSession(admin.id, ip, adminSessionHours)
        sendJson(response, 200, { ok: true }, {
          'set-cookie': `${ADMIN_COOKIE}=${encodeURIComponent(nextCookie)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(1, adminSessionHours) * 3600}`,
        })
        return
      }

      if (request.method === 'POST' && adminApiPath === '/admin-api/users') {
        const body = await readJson(request)
        try {
          const created = store.createUser(body, admin.username, ip)
          sendJson(response, 200, { ok: true, user: created })
        } catch (err) {
          sendJson(response, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
        }
        return
      }

      const resetMatch = adminApiPath.match(/^\/admin-api\/users\/([^/]+)\/reset-password$/)
      if (request.method === 'POST' && resetMatch) {
        const body = await readJson(request)
        try {
          const res = store.resetUserPassword(decodeURIComponent(resetMatch[1]), body.password, admin.username, ip)
          sendJson(response, 200, { ok: true, ...res })
        } catch (err) {
          sendJson(response, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
        }
        return
      }

      const revokeAllMatch = adminApiPath.match(/^\/admin-api\/users\/([^/]+)\/revoke-sessions$/)
      if (request.method === 'POST' && revokeAllMatch) {
        const count = store.revokeUserSessions(decodeURIComponent(revokeAllMatch[1]), admin.username, ip)
        sendJson(response, 200, { ok: true, count })
        return
      }

      const userMatch = adminApiPath.match(/^\/admin-api\/users\/([^/]+)$/)
      if (userMatch) {
        const targetId = decodeURIComponent(userMatch[1])
        if (request.method === 'PATCH') {
          const body = await readJson(request)
          try {
            const updated = store.updateUser(targetId, body, admin.username, ip)
            sendJson(response, 200, { ok: true, user: updated })
          } catch (err) {
            sendJson(response, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
          return
        }
        if (request.method === 'DELETE') {
          try {
            const res = store.deleteUser(targetId, admin.id, admin.username, ip)
            sendJson(response, 200, { ok: true, ...res })
          } catch (err) {
            sendJson(response, 400, { ok: false, error: err instanceof Error ? err.message : String(err) })
          }
          return
        }
      }

      const sesMatch = adminApiPath.match(/^\/admin-api\/sessions\/([^/]+)$/)
      if (request.method === 'DELETE' && sesMatch) {
        const removed = store.revokeSessionById(decodeURIComponent(sesMatch[1]), admin.username, ip)
        sendJson(response, 200, { ok: true, removed })
        return
      }

      sendJson(response, 404, { ok: false, error: '未知的管理接口' })
      return
    }

    // ── PISCES 客户端 OAuth2 + PKCE 登录与会话接口 ──
    if (request.method === 'GET' && url.pathname === '/dsh/authorize') {
      const attemptId = url.searchParams.get('authorize_id') ?? ''
      const theme = url.searchParams.get('theme') === 'light' ? 'light' : 'dark'
      const attempt = attempts.get(attemptId)
      if (attempt === undefined || attempt.expiresAt < Date.now()) {
        response.writeHead(410, { 'content-type': 'text/html; charset=utf-8' })
        response.end(clientAuthPage('链接已失效', '<h1>登录会话已过期</h1><p class="sub">请关闭此窗口并回到 PISCES 重新发起登录。</p>', theme))
        return
      }
      if (autoUser !== '') {
        const entry = store.getUserByUsername(autoUser)
        if (entry !== undefined && store.effectiveStatus(entry) === 'active') {
          completeAuthorization(response, attempt, entry)
          return
        }
      }
      const html = authorizePage(attemptId, undefined, '', theme)
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      response.end(html)
      return
    }

    if (request.method === 'POST' && url.pathname === '/dsh/authorize') {
      const form = await readForm(request)
      const attemptId = form.get('authorize_id') ?? ''
      const theme = form.get('theme') === 'light' ? 'light' : 'dark'
      const username = (form.get('username') ?? '').trim()
      const password = form.get('password') ?? ''
      const attempt = attempts.get(attemptId)
      if (attempt === undefined || attempt.expiresAt < Date.now()) {
        response.writeHead(410, { 'content-type': 'text/html; charset=utf-8' })
        response.end(clientAuthPage('链接已失效', '<h1>登录会话已过期</h1><p class="sub">请回到 PISCES 重新点击登录。</p>', theme))
        return
      }
      const auth = store.authenticateUser(username, password, { ip, source: 'client' })
      if (!auth.ok) {
        response.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        response.end(authorizePage(attemptId, auth.message, username, theme))
        return
      }
      completeAuthorization(response, attempt, auth.user)
      return
    }

    if (request.method === 'GET' && url.pathname === '/dsh/authorized') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      response.end(clientAuthPage('登录成功', '<h1>登录成功</h1><p class="sub">验证已完成，正在进入 PISCES 工作区…</p>'))
      return
    }

    if (request.method === 'POST' && url.pathname === '/auth-api/v0/dsh/auth_init') {
      const body = await readJson(request)
      if (typeof body.code_challenge !== 'string' || typeof body.state !== 'string' || typeof body.redirect_uri !== 'string') {
        bizFail(response, 40000, 'invalid auth_init request')
        return
      }
      const id = randomBytes(18).toString('base64url')
      const expiresAt = Date.now() + attemptTtlMs
      attempts.set(id, {
        id,
        state: body.state,
        redirectUri: body.redirect_uri,
        challenge: body.code_challenge,
        loginSource: body.login_source === 'desktop' ? 'desktop' : 'web',
        locale: body.locale === 'zh_CN' ? 'zh_CN' : 'en_US',
        origin: reqOrigin,
        expiresAt,
      })
      const authorizeUrl = new URL('/dsh/authorize', reqOrigin)
      authorizeUrl.searchParams.set('authorize_id', id)
      ok(response, {
        authorize_url: authorizeUrl.href,
        authorize_id: id,
        expires_in: Math.floor(attemptTtlMs / 1000),
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/auth-api/v0/dsh/auth_exchange') {
      const body = await readJson(request)
      const record = codes.get(body.code ?? '')
      if (record === undefined || record.expiresAt < Date.now()) {
        bizFail(response, 40001, '授权码无效或已过期')
        return
      }
      if (typeof body.code_verifier !== 'string' || !challengeMatches(record.challenge, body.code_verifier)) {
        bizFail(response, 40002, 'PKCE 校验失败')
        return
      }
      codes.delete(body.code)
      const user = store.getUserById(record.userId)
      if (!user || store.effectiveStatus(user) !== 'active') {
        bizFail(response, 40003, '账号不存在或已停用')
        return
      }
      const token = store.issueClientToken(user.id, {
        deviceId: body.device_id,
        deviceModel: body.device_model,
        osVersion: body.os_version,
        loginSource: 'desktop',
        ip,
      })
      if (!token) {
        bizFail(response, 40003, '签发令牌失败')
        return
      }
      ok(response, {
        token,
        authorized_url: new URL('/dsh/authorized', record.origin || reqOrigin).href,
        user: profileOf(user),
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/auth-api/v0/dsh/auth_cancel') {
      const body = await readJson(request)
      if (typeof body.authorize_id === 'string') attempts.delete(body.authorize_id)
      ok(response, {})
      return
    }

    if (request.method === 'POST' && url.pathname === '/auth-api/v0/users/logout') {
      const token = tokenOf(request)
      if (token !== undefined) store.revokeClientToken(token, ip)
      ok(response, {})
      return
    }

    if (request.method === 'GET' && url.pathname === '/auth-api/v0/users/current') {
      const user = store.verifyClientToken(tokenOf(request))
      if (!user) { unauthorized(response); return }
      ok(response, profileOf(user))
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/v0/users/get_user_summary') {
      const user = store.verifyClientToken(tokenOf(request))
      if (!user) { unauthorized(response); return }
      ok(response, walletOf())
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/v0/users/notifications/list') {
      const user = store.verifyClientToken(tokenOf(request))
      if (!user) { unauthorized(response); return }
      ok(response, { notifications: [], next_poll_after: 60 })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/v0/users/notifications/content') {
      const user = store.verifyClientToken(tokenOf(request))
      if (!user) { unauthorized(response); return }
      bizFail(response, 40400, 'notification not found')
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/v0/users/notifications/events') {
      const user = store.verifyClientToken(tokenOf(request))
      if (!user) { unauthorized(response); return }
      await readJson(request)
      ok(response, { acked: true })
      return
    }

    // 兼容客户端账户详情链接占位页
    if (request.method === 'GET' && (url.pathname === '/usage' || url.pathname === '/top_up')) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(clientAuthPage('PISCES 账号状态', '<h1>账号状态正常</h1><p class="sub">当前已连接 PISCES 统一认证中心。</p>'))
      return
    }

    sendJson(response, 404, { code: 40400, data: { biz_code: 40400, biz_data: { message: 'not found' } } })
  } catch (error) {
    console.error('[pisces-auth] request failed', request.method, url.pathname, error instanceof Error ? error.message : error)
    if (!response.headersSent) {
      sendJson(response, 500, { code: 50000, data: { biz_code: 50000, biz_data: { message: 'internal error' } } })
    } else {
      response.end()
    }
  }
})

const sweeper = setInterval(() => {
  const now = Date.now()
  for (const [id, attempt] of attempts) if (attempt.expiresAt < now) attempts.delete(id)
  for (const [code, record] of codes) if (record.expiresAt < now) codes.delete(code)
  store.pruneExpired()
}, 60_000)
sweeper.unref()

server.listen(port, listenHost, () => {
  const displayOrigin = configuredPublicOrigin || `http://127.0.0.1:${port}`
  console.log(`[pisces-auth] listening on ${listenHost}:${port}`)
  console.log(`[pisces-auth] 管理后台地址: ${displayOrigin}/admin (${store.data.users.length} users)`)
})
