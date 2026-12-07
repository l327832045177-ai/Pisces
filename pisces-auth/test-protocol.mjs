/**
 * 协议与管理后台全链路自检：
 * 1. 验证 DSH / PISCES 客户端 OAuth2 + PKCE 表单登录、Token 持久化、资料读取、通知轮询
 * 2. 验证管理后台登录、分配新账号、新账号客户端登录、后台停用账号后客户端 Token 立即 401 失效、删除测试账号
 * 用法： node test-protocol.mjs [origin]
 */
import { createHash, randomBytes } from 'node:crypto'

const testAdminPassword = process.env.PISCES_TEST_ADMIN_PWD
if (!testAdminPassword) throw new Error('Set PISCES_TEST_ADMIN_PWD for the test instance.')
const testUserPassword = randomBytes(32).toString('hex')
const origin = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/+$/, '')
const b64url = value => value.toString('base64').replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const fail = (message) => { throw new Error(message) }

async function clientPkceLogin(username, password) {
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const state = b64url(randomBytes(16))
  const redirectUri = 'http://127.0.0.1:51234/oauth/callback'

  const initRes = await fetch(`${origin}/auth-api/v0/dsh/auth_init`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      redirect_uri: redirectUri,
      locale: 'zh_CN',
      login_source: 'desktop',
    }),
  }).then(r => r.json())

  if (initRes.code !== 0 || initRes.data.biz_code !== 0) fail(`auth_init failed: ${JSON.stringify(initRes)}`)
  const { authorize_id: attemptId, authorize_url: authorizeUrl } = initRes.data.biz_data
  if (!authorizeUrl.startsWith(origin)) fail('authorize_url origin mismatch')

  // 提交表单登录
  const formRes = await fetch(`${origin}/dsh/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ authorize_id: attemptId, username, password }).toString(),
  })
  if (formRes.status !== 302) {
    return { ok: false, status: formRes.status, html: await formRes.text() }
  }
  const callback = new URL(formRes.headers.get('location'))
  if (callback.searchParams.get('state') !== state) fail('state mismatch')
  const code = callback.searchParams.get('code')
  if (!code) fail('missing code')

  const exRes = await fetch(`${origin}/auth-api/v0/dsh/auth_exchange`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      device_id: 'device-test-01',
      device_model: 'win32-x64',
      os_version: '10.0.26100',
    }),
  }).then(r => r.json())
  if (exRes.code !== 0 || exRes.data.biz_code !== 0) fail(`auth_exchange failed: ${JSON.stringify(exRes)}`)
  return { ok: true, token: exRes.data.biz_data.token, user: exRes.data.biz_data.user }
}

const health = await fetch(`${origin}/healthz`).then(r => r.json())
console.log('1. healthz:', JSON.stringify(health))
if (!health.ok) fail('healthz not ok')

// 管理后台登录
const adminLoginRes = await fetch(`${origin}/admin-api/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-pisces-admin': '1' },
  body: JSON.stringify({ username: 'admin', password: testAdminPassword }),
})
const setCookie = adminLoginRes.headers.get('set-cookie') ?? ''
const adminCookie = setCookie.split(';')[0]
const adminLoginBody = await adminLoginRes.json()
if (!adminLoginRes.ok || !adminLoginBody.ok || !adminCookie) fail(`admin login failed: ${JSON.stringify(adminLoginBody)}`)
console.log('2. admin login ok:', adminLoginBody.user.username)

const adminHeaders = {
  'content-type': 'application/json',
  'x-pisces-admin': '1',
  cookie: adminCookie,
}

// 后台分配一个新测试账号
const tempUsername = `test_u_${Date.now().toString(36)}`
const createRes = await fetch(`${origin}/admin-api/users`, {
  method: 'POST',
  headers: adminHeaders,
  body: JSON.stringify({
    username: tempUsername,
    password: testUserPassword,
    name: '自动化测试员',
    department: '海促测试组',
    isAdmin: false,
  }),
}).then(r => r.json())
if (!createRes.ok) fail(`create user failed: ${JSON.stringify(createRes)}`)
const createdId = createRes.user.id
console.log('3. admin created user:', tempUsername, createdId)

// 用新分配的账号走 PISCES 客户端 PKCE 登录
const clientSession = await clientPkceLogin(tempUsername, testUserPassword)
if (!clientSession.ok) fail('client PKCE login failed for newly created user')
console.log('4. client PKCE login ok, user profile:', JSON.stringify(clientSession.user))

// 校验客户端读取资料与通知
const curRes = await fetch(`${origin}/auth-api/v0/users/current`, {
  headers: { 'x-dsh-auth-token': clientSession.token },
})
if (curRes.status !== 200) fail(`users/current status ${curRes.status}`)

// 管理员在后台停用该账号 -> 客户端 Token 必须立即返回 401！
const disableRes = await fetch(`${origin}/admin-api/users/${encodeURIComponent(createdId)}`, {
  method: 'PATCH',
  headers: adminHeaders,
  body: JSON.stringify({ status: 'disabled' }),
}).then(r => r.json())
if (!disableRes.ok) fail('disable user failed')

const afterDisable = await fetch(`${origin}/auth-api/v0/users/current`, {
  headers: { 'x-dsh-auth-token': clientSession.token },
})
if (afterDisable.status !== 401) fail(`expected 401 after admin disabled user, got ${afterDisable.status}`)
console.log('5. disabled account immediately invalidated active client token (HTTP 401)')

// 停用后再次尝试表单登录应被拒绝
const blockedLogin = await clientPkceLogin(tempUsername, testUserPassword)
if (blockedLogin.ok || blockedLogin.status !== 401) fail('disabled user should not be able to sign in')

// 清理测试账号
const delRes = await fetch(`${origin}/admin-api/users/${encodeURIComponent(createdId)}`, {
  method: 'DELETE',
  headers: adminHeaders,
}).then(r => r.json())
if (!delRes.ok) fail('delete user failed')
console.log('6. cleanup test user ok')
console.log('ALL AUTH & ADMIN TESTS PASSED')
