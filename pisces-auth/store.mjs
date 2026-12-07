/**
 * PISCES 统一认证服务持久化存储层（零第三方依赖，兼容 Node 18/20/22/24，Linux/Windows 开箱即用）。
 *
 * - 密码使用 scrypt + 随机盐存储，自动平滑升级旧版 users.json 的明文 / sha256 密码
 * - 客户端 Token 仅落盘 SHA-256 摘要，服务重启不掉线，后台禁用/踢人即时生效
 * - 采用临时文件原子重命名写入 data/store.json，防止断电损坏
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const SCRYPT_KEYLEN = 64

export const sha256Hex = value => createHash('sha256').update(value).digest('hex')
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url')

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(String(password), salt, SCRYPT_KEYLEN).toString('hex')
  return `scrypt:${salt}:${derived}`
}

export function verifyPassword(stored, password) {
  const input = String(password ?? '')
  if (typeof stored !== 'string' || stored.length === 0) return { ok: false, needsUpgrade: false }
  if (stored.startsWith('scrypt:')) {
    const parts = stored.split(':')
    if (parts.length !== 3) return { ok: false, needsUpgrade: false }
    const [, salt, expectedHex] = parts
    if (!/^[a-f0-9]+$/i.test(expectedHex) || expectedHex.length !== SCRYPT_KEYLEN * 2) {
      return { ok: false, needsUpgrade: false }
    }
    const actual = scryptSync(input, salt, SCRYPT_KEYLEN)
    const expected = Buffer.from(expectedHex, 'hex')
    return { ok: timingSafeEqual(actual, expected), needsUpgrade: false }
  }
  // 兼容旧版 users.json（"sha256:<hex>" 或明文密码），首次验证通过后自动升级为 scrypt
  const expectedHex = stored.startsWith('sha256:') ? stored.slice(7) : sha256Hex(stored)
  if (!/^[a-f0-9]{64}$/i.test(expectedHex)) return { ok: false, needsUpgrade: false }
  const actualHex = sha256Hex(input)
  const matched = timingSafeEqual(Buffer.from(actualHex, 'hex'), Buffer.from(expectedHex, 'hex'))
  return { ok: matched, needsUpgrade: matched }
}

function writeAtomicJson(filePath, value) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  renameSync(tmp, filePath)
}

export class PiscesAuthStore {
  constructor({ dataDir, legacyUsersFile, tokenTtlDays = 30 }) {
    this.storeFile = join(dataDir, 'store.json')
    this.legacyUsersFile = legacyUsersFile
    this.tokenTtlMs = Math.max(1, Number(tokenTtlDays) || 30) * 24 * 60 * 60 * 1000
    this.adminSessions = new Map() // sessionTokenHash -> { userId, ip, createdAt, expiresAt }
    this.loginFailures = new Map() // key -> { count, resetAt }
    this.data = this.#loadOrMigrate()
    this.pruneExpired()
  }

  #loadOrMigrate() {
    if (existsSync(this.storeFile)) {
      const parsed = JSON.parse(readFileSync(this.storeFile, 'utf8'))
      return {
        version: 1,
        users: Array.isArray(parsed.users) ? parsed.users : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      }
    }
    const now = new Date().toISOString()
    const migrateUsers = existsSync(this.legacyUsersFile)
    const initialPassword = process.env.PISCES_INITIAL_ADMIN_PASSWORD
    if (!migrateUsers && !initialPassword) {
      throw new Error('Set PISCES_INITIAL_ADMIN_PASSWORD to initialize a new account store.')
    }
    const seedUsers = migrateUsers
      ? JSON.parse(readFileSync(this.legacyUsersFile, 'utf8'))
      : [{ username: 'admin', password: initialPassword, name: '系统管理员' }]

    const users = seedUsers.map((entry, idx) => {
      const rawPwd = String(entry.password ?? '')
      if (!rawPwd) throw new Error('A legacy user is missing a password.')
      const isDefaultAdmin = entry.username === 'admin' || idx === 0
      return {
        id: entry.id || `u_${randomBytes(6).toString('hex')}`,
        username: String(entry.username).trim(),
        usesBootstrapPassword: !migrateUsers,
        passwordHash: rawPwd.startsWith('scrypt:') ? rawPwd : hashPassword(rawPwd),
        name: String(entry.name || entry.username).trim(),
        department: String(entry.department ?? (isDefaultAdmin ? '系统管理' : '')).trim(),
        email: String(entry.email || `${entry.username}@pisces.local`).trim(),
        phone: String(entry.phone ?? '').trim(),
        avatar: entry.avatar ?? null,
        isAdmin: Boolean(entry.isAdmin ?? isDefaultAdmin),
        status: entry.status === 'disabled' ? 'disabled' : 'active',
        expiresAt: entry.expiresAt ?? null,
        createdAt: entry.createdAt ?? now,
        lastLoginAt: null,
        lastLoginIp: null,
        loginCount: 0,
      }
    })
    const initial = {
      version: 1,
      users,
      sessions: [],
      auditLogs: [{
        id: `log_${randomBytes(6).toString('hex')}`,
        time: now,
        actor: 'system',
        action: 'init',
        target: 'store',
        ip: '127.0.0.1',
        detail: `初始化认证存储，导入 ${users.length} 个账号`,
      }],
    }
    writeAtomicJson(this.storeFile, initial)
    return initial
  }

  save() {
    writeAtomicJson(this.storeFile, this.data)
  }

  pruneExpired() {
    const now = Date.now()
    const before = this.data.sessions.length
    this.data.sessions = this.data.sessions.filter(s => s.expiresAt > now)
    for (const [hash, s] of this.adminSessions) {
      if (s.expiresAt <= now) this.adminSessions.delete(hash)
    }
    for (const [key, f] of this.loginFailures) {
      if (f.resetAt <= now) this.loginFailures.delete(key)
    }
    if (this.data.sessions.length !== before) this.save()
  }

  isUserExpired(user) {
    if (!user.expiresAt) return false
    const ts = Date.parse(user.expiresAt)
    return Number.isFinite(ts) && ts < Date.now()
  }

  effectiveStatus(user) {
    if (user.status === 'disabled') return 'disabled'
    if (this.isUserExpired(user)) return 'expired'
    return 'active'
  }

  sanitizeUser(user) {
    const now = Date.now()
    const onlineCount = this.data.sessions.filter(s => s.userId === user.id && s.expiresAt > now).length
    return {
      id: user.id,
      username: user.username,
      name: user.name,
      department: user.department ?? '',
      email: user.email || `${user.username}@pisces.local`,
      phone: user.phone ?? '',
      isAdmin: Boolean(user.isAdmin),
      status: user.status,
      effectiveStatus: this.effectiveStatus(user),
      expiresAt: user.expiresAt ?? null,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt ?? null,
      lastLoginIp: user.lastLoginIp ?? null,
      loginCount: user.loginCount ?? 0,
      onlineCount,
    }
  }

  listUsers() {
    return this.data.users.map(u => this.sanitizeUser(u))
  }

  getUserById(id) {
    return this.data.users.find(u => u.id === id)
  }

  getUserByUsername(username) {
    const normalized = String(username ?? '').trim().toLowerCase()
    return this.data.users.find(u => u.username.toLowerCase() === normalized)
  }

  appendAudit({ actor = 'system', action, target = '', ip = '', detail = '' }) {
    this.data.auditLogs.unshift({
      id: `log_${randomBytes(6).toString('hex')}`,
      time: new Date().toISOString(),
      actor,
      action,
      target,
      ip,
      detail,
    })
    if (this.data.auditLogs.length > 500) this.data.auditLogs.length = 500
  }

  #checkRateLimit(key) {
    const now = Date.now()
    const entry = this.loginFailures.get(key)
    if (!entry || entry.resetAt <= now) return false
    return entry.count >= 8
  }

  #recordFailure(key) {
    const now = Date.now()
    const windowMs = 10 * 60 * 1000
    const entry = this.loginFailures.get(key)
    if (!entry || entry.resetAt <= now) {
      this.loginFailures.set(key, { count: 1, resetAt: now + windowMs })
    } else {
      entry.count += 1
    }
  }

  authenticateUser(username, password, { ip = '', source = 'client', requireAdmin = false } = {}) {
    const cleanUser = String(username ?? '').trim()
    const rateKey = `${ip}:${cleanUser.toLowerCase()}`
    if (this.#checkRateLimit(rateKey)) {
      this.appendAudit({ actor: cleanUser || 'unknown', action: `${source}_login_blocked`, target: cleanUser, ip, detail: '失败次数过多触发临时锁定' })
      this.save()
      return { ok: false, reason: 'rate_limited', message: '登录尝试过于频繁，请 10 分钟后再试' }
    }

    const user = this.getUserByUsername(cleanUser)
    if (!user) {
      this.#recordFailure(rateKey)
      this.appendAudit({ actor: cleanUser || 'unknown', action: `${source}_login_failed`, target: cleanUser, ip, detail: '账号不存在' })
      this.save()
      return { ok: false, reason: 'invalid_credentials', message: '用户名或密码不正确' }
    }

    const pwdCheck = verifyPassword(user.passwordHash, password)
    if (!pwdCheck.ok) {
      this.#recordFailure(rateKey)
      this.appendAudit({ actor: user.username, action: `${source}_login_failed`, target: user.username, ip, detail: '密码错误' })
      this.save()
      return { ok: false, reason: 'invalid_credentials', message: '用户名或密码不正确' }
    }

    if (user.status === 'disabled') {
      this.appendAudit({ actor: user.username, action: `${source}_login_denied`, target: user.username, ip, detail: '账号已停用' })
      this.save()
      return { ok: false, reason: 'disabled', message: '该账号已被管理员停用，请联系管理员' }
    }

    if (this.isUserExpired(user)) {
      this.appendAudit({ actor: user.username, action: `${source}_login_denied`, target: user.username, ip, detail: '账号已过有效期' })
      this.save()
      return { ok: false, reason: 'expired', message: '该账号已过有效期，请联系管理员续期' }
    }

    if (requireAdmin && !user.isAdmin) {
      this.appendAudit({ actor: user.username, action: 'admin_login_denied', target: user.username, ip, detail: '非管理员尝试登录后台' })
      this.save()
      return { ok: false, reason: 'forbidden', message: '该账号无后台管理权限' }
    }

    this.loginFailures.delete(rateKey)
    if (pwdCheck.needsUpgrade) {
      user.passwordHash = hashPassword(password)
    }
    user.lastLoginAt = new Date().toISOString()
    user.lastLoginIp = ip || null
    user.loginCount = (user.loginCount ?? 0) + 1
    this.appendAudit({
      actor: user.username,
      action: `${source}_login_ok`,
      target: user.username,
      ip,
      detail: source === 'admin' ? '登录管理后台成功' : '登录 PISCES 客户端成功',
    })
    this.save()
    return { ok: true, user }
  }

  #activeAdminCount(excludeId = null) {
    return this.data.users.filter(u => u.id !== excludeId && u.isAdmin && this.effectiveStatus(u) === 'active').length
  }

  createUser(input, actor = 'admin', ip = '') {
    const username = String(input.username ?? '').trim()
    if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(username)) {
      throw new Error('用户名需为 2~32 位字母、数字、下划线、点或短横线')
    }
    if (this.getUserByUsername(username)) {
      throw new Error(`账号 "${username}" 已存在`)
    }
    const password = String(input.password ?? '')
    if (password.length < 4 || password.length > 128) {
      throw new Error('密码长度需在 4~128 位之间')
    }
    const name = String(input.name ?? '').trim() || username
    const department = String(input.department ?? '').trim()
    const email = String(input.email ?? '').trim() || `${username}@pisces.local`
    const phone = String(input.phone ?? '').trim()
    const expiresAt = input.expiresAt ? new Date(input.expiresAt).toISOString() : null
    if (expiresAt && Number.isNaN(Date.parse(expiresAt))) {
      throw new Error('有效期日期格式不正确')
    }
    const user = {
      id: `u_${randomBytes(8).toString('hex')}`,
      username,
      passwordHash: hashPassword(password),
      name,
      department,
      email,
      phone,
      avatar: null,
      isAdmin: Boolean(input.isAdmin),
      status: input.status === 'disabled' ? 'disabled' : 'active',
      expiresAt,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
      lastLoginIp: null,
      loginCount: 0,
    }
    this.data.users.push(user)
    this.appendAudit({
      actor,
      action: 'user_create',
      target: user.username,
      ip,
      detail: `新建账号 ${user.username}（${user.name}${user.department ? ` / ${user.department}` : ''}）`,
    })
    this.save()
    return this.sanitizeUser(user)
  }

  updateUser(id, patch, actor = 'admin', ip = '') {
    const user = this.getUserById(id)
    if (!user) throw new Error('账号不存在')

    const nextIsAdmin = patch.isAdmin !== undefined ? Boolean(patch.isAdmin) : Boolean(user.isAdmin)
    const nextStatus = patch.status !== undefined ? (patch.status === 'disabled' ? 'disabled' : 'active') : user.status
    const nextExpiresAt = patch.expiresAt !== undefined
      ? (patch.expiresAt ? new Date(patch.expiresAt).toISOString() : null)
      : user.expiresAt
    if (nextExpiresAt && Number.isNaN(Date.parse(nextExpiresAt))) {
      throw new Error('有效期日期格式不正确')
    }

    const willBeActiveAdmin = nextIsAdmin && nextStatus === 'active' && (!nextExpiresAt || Date.parse(nextExpiresAt) > Date.now())
    if (user.isAdmin && !willBeActiveAdmin && this.#activeAdminCount(user.id) === 0) {
      throw new Error('系统至少需要保留 1 个启用中的管理员账号')
    }

    if (patch.name !== undefined) user.name = String(patch.name).trim() || user.username
    if (patch.department !== undefined) user.department = String(patch.department).trim()
    if (patch.email !== undefined) user.email = String(patch.email).trim() || `${user.username}@pisces.local`
    if (patch.phone !== undefined) user.phone = String(patch.phone).trim()
    user.isAdmin = nextIsAdmin
    user.status = nextStatus
    user.expiresAt = nextExpiresAt

    let revoked = 0
    if (this.effectiveStatus(user) !== 'active') {
      revoked = this.revokeUserSessions(user.id, null)
    }

    this.appendAudit({
      actor,
      action: 'user_update',
      target: user.username,
      ip,
      detail: `更新账号信息（状态:${user.status}，管理员:${user.isAdmin ? '是' : '否'}${revoked ? `，强制下线 ${revoked} 台设备` : ''}）`,
    })
    this.save()
    return this.sanitizeUser(user)
  }

  resetUserPassword(id, newPassword, actor = 'admin', ip = '') {
    const user = this.getUserById(id)
    if (!user) throw new Error('账号不存在')
    const pwd = String(newPassword ?? '')
    if (pwd.length < 4 || pwd.length > 128) {
      throw new Error('密码长度需在 4~128 位之间')
    }
    user.usesBootstrapPassword = false
    user.passwordHash = hashPassword(pwd)
    const revoked = this.revokeUserSessions(user.id, null)
    this.appendAudit({
      actor,
      action: 'user_reset_password',
      target: user.username,
      ip,
      detail: `重置密码并清理 ${revoked} 个客户端会话`,
    })
    this.save()
    return { user: this.sanitizeUser(user), revoked }
  }

  deleteUser(id, actorUserId, actor = 'admin', ip = '') {
    const idx = this.data.users.findIndex(u => u.id === id)
    if (idx === -1) throw new Error('账号不存在')
    const user = this.data.users[idx]
    if (user.id === actorUserId) throw new Error('不能删除当前正在登录的管理员账号')
    if (user.isAdmin && this.#activeAdminCount(user.id) === 0) {
      throw new Error('系统至少需要保留 1 个启用中的管理员账号')
    }
    this.data.users.splice(idx, 1)
    const revoked = this.revokeUserSessions(user.id, null)
    this.appendAudit({
      actor,
      action: 'user_delete',
      target: user.username,
      ip,
      detail: `删除账号 ${user.username}（${user.name}），下线 ${revoked} 台设备`,
    })
    this.save()
    return { deleted: true, revoked }
  }

  issueClientToken(userId, meta = {}) {
    const user = this.getUserById(userId)
    if (!user || this.effectiveStatus(user) !== 'active') return null
    const raw = randomToken(32)
    const now = Date.now()
    const session = {
      id: `ses_${randomBytes(8).toString('hex')}`,
      tokenHash: sha256Hex(raw),
      userId: user.id,
      deviceId: String(meta.deviceId ?? ''),
      deviceModel: String(meta.deviceModel ?? ''),
      osVersion: String(meta.osVersion ?? ''),
      loginSource: String(meta.loginSource ?? 'desktop'),
      ip: String(meta.ip ?? ''),
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + this.tokenTtlMs,
    }
    this.data.sessions.unshift(session)
    this.save()
    return raw
  }

  verifyClientToken(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.length === 0) return null
    const hash = sha256Hex(rawToken)
    const now = Date.now()
    const session = this.data.sessions.find(s => s.tokenHash === hash)
    if (!session) return null
    if (session.expiresAt <= now) {
      this.data.sessions = this.data.sessions.filter(s => s.id !== session.id)
      this.save()
      return null
    }
    const user = this.getUserById(session.userId)
    if (!user || this.effectiveStatus(user) !== 'active') {
      this.data.sessions = this.data.sessions.filter(s => s.id !== session.id)
      this.save()
      return null
    }
    // 每 5 分钟节流刷新一次活跃时间，避免高频写盘
    if (now - (session.lastSeenAt ?? 0) > 5 * 60 * 1000) {
      session.lastSeenAt = now
      this.save()
    }
    return user
  }

  revokeClientToken(rawToken, ip = '') {
    if (typeof rawToken !== 'string' || rawToken.length === 0) return false
    const hash = sha256Hex(rawToken)
    const idx = this.data.sessions.findIndex(s => s.tokenHash === hash)
    if (idx === -1) return false
    const [removed] = this.data.sessions.splice(idx, 1)
    const user = this.getUserById(removed.userId)
    this.appendAudit({
      actor: user?.username ?? removed.userId,
      action: 'client_logout',
      target: user?.username ?? removed.userId,
      ip,
      detail: '客户端主动退出登录',
    })
    this.save()
    return true
  }

  revokeSessionById(sessionId, actor = 'admin', ip = '') {
    const idx = this.data.sessions.findIndex(s => s.id === sessionId)
    if (idx === -1) return false
    const [removed] = this.data.sessions.splice(idx, 1)
    const user = this.getUserById(removed.userId)
    this.appendAudit({
      actor,
      action: 'session_kick',
      target: user?.username ?? removed.userId,
      ip,
      detail: `强制下线设备 ${removed.deviceModel || '未知设备'} (${removed.ip || '-'})`,
    })
    this.save()
    return true
  }

  revokeUserSessions(userId, auditActor = 'admin', ip = '') {
    const before = this.data.sessions.length
    this.data.sessions = this.data.sessions.filter(s => s.userId !== userId)
    const count = before - this.data.sessions.length
    for (const [hash, s] of this.adminSessions) {
      if (s.userId === userId) this.adminSessions.delete(hash)
    }
    if (auditActor) {
      const user = this.getUserById(userId)
      this.appendAudit({
        actor: auditActor,
        action: 'user_kick_all',
        target: user?.username ?? userId,
        ip,
        detail: `清理该账号全部在线设备（共 ${count} 台）`,
      })
      this.save()
    }
    return count
  }

  listSessions() {
    const now = Date.now()
    return this.data.sessions
      .filter(s => s.expiresAt > now)
      .map(s => {
        const user = this.getUserById(s.userId)
        return {
          id: s.id,
          userId: s.userId,
          username: user?.username ?? '(已删除)',
          name: user?.name ?? '-',
          department: user?.department ?? '',
          deviceId: s.deviceId,
          deviceModel: s.deviceModel || s.loginSource || 'desktop',
          osVersion: s.osVersion || '-',
          ip: s.ip || '-',
          createdAt: new Date(s.createdAt).toISOString(),
          lastSeenAt: new Date(s.lastSeenAt).toISOString(),
          expiresAt: new Date(s.expiresAt).toISOString(),
        }
      })
  }

  issueAdminSession(userId, ip = '', hours = 12) {
    const raw = randomToken(32)
    const now = Date.now()
    this.adminSessions.set(sha256Hex(raw), {
      userId,
      ip,
      createdAt: now,
      expiresAt: now + Math.max(1, Number(hours) || 12) * 3600 * 1000,
    })
    return raw
  }

  verifyAdminSession(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.length === 0) return null
    const hash = sha256Hex(rawToken)
    const session = this.adminSessions.get(hash)
    if (!session || session.expiresAt <= Date.now()) {
      this.adminSessions.delete(hash)
      return null
    }
    const user = this.getUserById(session.userId)
    if (!user || !user.isAdmin || this.effectiveStatus(user) !== 'active') {
      this.adminSessions.delete(hash)
      return null
    }
    return user
  }

  revokeAdminSession(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.length === 0) return
    this.adminSessions.delete(sha256Hex(rawToken))
  }

  hasDefaultAdminPassword() {
    const admin = this.getUserByUsername('admin')
    return admin?.usesBootstrapPassword === true
  }
}
