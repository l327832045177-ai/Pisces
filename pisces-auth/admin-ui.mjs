/**
 * PISCES 统一认证管理后台单页前端（零外部 CDN 依赖，内网/公网均可秒开）。
 */
export function renderAdminHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>PISCES 账号与登录管理后台</title>
  <style>
    :root {
      --bg: #f3f6fa;
      --surface: #ffffff;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --primary: #0284c7;
      --primary-hover: #0369a1;
      --danger: #dc2626;
      --danger-bg: #fef2f2;
      --success: #16a34a;
      --success-bg: #f0fdf4;
      --warn: #d97706;
      --warn-bg: #fffbeb;
      --shadow: 0 1px 3px rgba(15,23,42,.06), 0 8px 24px rgba(15,23,42,.04);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; background: var(--bg); color: var(--text);
      font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 14px; line-height: 1.5;
    }
    button, input, select { font: inherit; }
    .hidden { display: none !important; }

    /* 登录页 */
    .login-wrap {
      min-height: 100vh; display: grid; place-items: center; padding: 24px;
      background: radial-gradient(circle at 20% 20%, #0e7490 0%, #0f172a 65%);
    }
    .login-card {
      width: min(94vw, 410px); background: var(--surface); border-radius: 16px;
      padding: 36px 32px; box-shadow: 0 24px 60px rgba(0,0,0,.35);
    }
    .login-brand { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
    .login-logo {
      width: 34px; height: 34px; border-radius: 9px;
      background: linear-gradient(135deg, #06b6d4, #0284c7);
      color: #fff; font-weight: 800; display: grid; place-items: center; font-size: 17px;
    }
    .login-card h1 { margin: 0; font-size: 20px; }
    .login-sub { margin: 0 0 24px; color: var(--muted); font-size: 13px; }

    /* 顶部栏 */
    .topbar {
      background: #0f172a; color: #f8fafc; padding: 0 28px; height: 60px;
      display: flex; align-items: center; justify-content: space-between;
      position: sticky; top: 0; z-index: 20;
    }
    .topbar-left { display: flex; align-items: center; gap: 12px; }
    .topbar-title { font-size: 16px; font-weight: 700; letter-spacing: .3px; }
    .topbar-badge {
      font-size: 11px; padding: 2px 8px; border-radius: 999px;
      background: rgba(56,189,248,.18); color: #7dd3fc; border: 1px solid rgba(56,189,248,.35);
    }
    .topbar-right { display: flex; align-items: center; gap: 12px; font-size: 13px; color: #cbd5e1; }

    .container { max-width: 1280px; margin: 0 auto; padding: 24px 28px 60px; }

    .alert-banner {
      background: var(--warn-bg); border: 1px solid #fcd34d; color: #92400e;
      padding: 12px 16px; border-radius: 10px; margin-bottom: 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }

    /* 指标卡片 */
    .stats-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 16px; margin-bottom: 22px;
    }
    .stat-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
      padding: 18px 20px; box-shadow: var(--shadow);
    }
    .stat-label { font-size: 12.5px; color: var(--muted); margin-bottom: 6px; }
    .stat-value { font-size: 28px; font-weight: 700; color: var(--text); }
    .stat-hint { font-size: 12px; color: var(--muted); margin-top: 4px; }

    /* Tabs */
    .tabs {
      display: flex; gap: 6px; border-bottom: 1px solid var(--border); margin-bottom: 18px;
    }
    .tab-btn {
      background: transparent; border: none; padding: 10px 18px; cursor: pointer;
      color: var(--muted); font-weight: 600; border-bottom: 2px solid transparent;
      margin-bottom: -1px; transition: .15s;
    }
    .tab-btn:hover { color: var(--text); }
    .tab-btn.active { color: var(--primary); border-bottom-color: var(--primary); }

    /* 面板与工具栏 */
    .panel {
      background: var(--surface); border: 1px solid var(--border);
      border-radius: 12px; box-shadow: var(--shadow); overflow: hidden;
    }
    .toolbar {
      padding: 16px 20px; border-bottom: 1px solid var(--border);
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
    }
    .toolbar-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }

    /* 表单控件与按钮 */
    .input, .select {
      padding: 8px 12px; border: 1px solid #cbd5e1; border-radius: 8px;
      background: #fff; color: var(--text); outline: none; min-width: 180px;
    }
    .input:focus, .select:focus { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(2,132,199,.12); }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      padding: 8px 14px; border-radius: 8px; border: 1px solid transparent;
      font-weight: 600; font-size: 13px; cursor: pointer; transition: .15s; white-space: nowrap;
    }
    .btn-primary { background: var(--primary); color: #fff; }
    .btn-primary:hover { background: var(--primary-hover); }
    .btn-ghost { background: #fff; border-color: #cbd5e1; color: #334155; }
    .btn-ghost:hover { background: #f8fafc; }
    .btn-dark-ghost { background: rgba(255,255,255,.1); color: #f8fafc; border-color: rgba(255,255,255,.18); }
    .btn-dark-ghost:hover { background: rgba(255,255,255,.18); }
    .btn-danger { background: var(--danger-bg); color: var(--danger); border-color: #fecaca; }
    .btn-danger:hover { background: #fee2e2; }
    .btn-sm { padding: 5px 10px; font-size: 12px; border-radius: 6px; }

    /* 表格 */
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; text-align: left; }
    th {
      background: #f8fafc; color: #475569; font-weight: 600; font-size: 12.5px;
      padding: 11px 16px; border-bottom: 1px solid var(--border); white-space: nowrap;
    }
    td { padding: 12px 16px; border-bottom: 1px solid #f1f5f9; vertical-align: middle; }
    tr:last-child td { border-bottom: none; }
    tr:hover td { background: #fafcff; }
    .mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12.5px; }

    /* 徽章 */
    .tag {
      display: inline-flex; align-items: center; padding: 2px 9px; border-radius: 999px;
      font-size: 12px; font-weight: 600;
    }
    .tag-active { background: var(--success-bg); color: var(--success); }
    .tag-disabled { background: #f1f5f9; color: #64748b; }
    .tag-expired { background: var(--danger-bg); color: var(--danger); }
    .tag-admin { background: #eff6ff; color: #1d4ed8; }
    .tag-user { background: #f8fafc; color: #475569; border: 1px solid #e2e8f0; }

    .ops { display: flex; flex-wrap: wrap; gap: 6px; }

    /* 弹窗 */
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(15,23,42,.5);
      display: grid; place-items: center; padding: 20px; z-index: 50;
    }
    .modal {
      width: min(94vw, 500px); background: var(--surface); border-radius: 14px;
      box-shadow: 0 24px 60px rgba(0,0,0,.25); overflow: hidden;
    }
    .modal-header {
      padding: 18px 22px; border-bottom: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between;
    }
    .modal-header h3 { margin: 0; font-size: 16px; }
    .modal-body { padding: 20px 22px; display: grid; gap: 14px; }
    .modal-footer {
      padding: 14px 22px; background: #f8fafc; border-top: 1px solid var(--border);
      display: flex; justify-content: flex-end; gap: 10px;
    }
    .field label { display: block; font-size: 12.5px; font-weight: 600; color: #334155; margin-bottom: 5px; }
    .field .input, .field .select { width: 100%; }
    .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .pwd-row { display: flex; gap: 8px; }
    .pwd-row .input { flex: 1; }
    .err-msg { color: var(--danger); font-size: 13px; margin-top: 6px; }

    pre.code-box {
      background: #0f172a; color: #e2e8f0; padding: 14px 16px; border-radius: 8px;
      overflow-x: auto; font-size: 12.5px; line-height: 1.6; margin: 8px 0 0;
    }
    .toast {
      position: fixed; bottom: 24px; right: 24px; background: #0f172a; color: #fff;
      padding: 11px 18px; border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.25);
      font-size: 13.5px; z-index: 100;
    }
  </style>
</head>
<body>
  <!-- 登录视图 -->
  <div id="login-view" class="login-wrap hidden">
    <div class="login-card">
      <div class="login-brand">
        <div class="login-logo">P</div>
        <h1>PISCES 管理后台</h1>
      </div>
      <p class="login-sub">统一登录认证 · 账号分配与在线会话管理</p>
      <form id="login-form">
        <div class="field" style="margin-bottom:14px">
          <label for="login-user">管理员账号</label>
          <input id="login-user" class="input" autocomplete="username" required autofocus>
        </div>
        <div class="field" style="margin-bottom:18px">
          <label for="login-pwd">密码</label>
          <input id="login-pwd" class="input" type="password" autocomplete="current-password" required>
        </div>
        <button type="submit" class="btn btn-primary" style="width:100%;padding:11px">登录管理后台</button>
        <div id="login-err" class="err-msg hidden"></div>
      </form>
    </div>
  </div>

  <!-- 主控台视图 -->
  <div id="app-view" class="hidden">
    <header class="topbar">
      <div class="topbar-left">
        <div class="login-logo" style="width:28px;height:28px;font-size:14px">P</div>
        <span class="topbar-title">PISCES 账号与登录管理中心</span>
        <span class="topbar-badge">统一认证服务端</span>
      </div>
      <div class="topbar-right">
        <span id="current-admin"></span>
        <button class="btn btn-dark-ghost btn-sm" onclick="openSelfPwdModal()">修改我的密码</button>
        <button class="btn btn-dark-ghost btn-sm" onclick="logoutAdmin()">退出后台</button>
      </div>
    </header>

    <div class="container">
      <div id="default-pwd-banner" class="alert-banner hidden">
        <span>安全提醒：当前默认管理员账号 <b>admin</b> 仍在使用初始密码，部署到公司外网服务器前请务必修改！</span>
        <button class="btn btn-primary btn-sm" onclick="openSelfPwdModal()">立即修改密码</button>
      </div>

      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-label">已分配总账号数</div>
          <div class="stat-value" id="st-total">0</div>
          <div class="stat-hint" id="st-admins">含管理员 0 人</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">正常启用中账号</div>
          <div class="stat-value" id="st-active" style="color:var(--success)">0</div>
          <div class="stat-hint" id="st-disabled">停用/过期 0 人</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">当前在线 PISCES 客户端</div>
          <div class="stat-value" id="st-sessions" style="color:var(--primary)">0</div>
          <div class="stat-hint">重启认证服务不会中断在线状态</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">当前认证服务地址</div>
          <div class="stat-value mono" id="st-origin" style="font-size:16px;margin-top:6px;word-break:break-all">-</div>
          <div class="stat-hint">客户端凭此地址走统一登录</div>
        </div>
      </div>

      <nav class="tabs">
        <button class="tab-btn active" data-tab="users" onclick="switchTab('users')">账号分配与管理</button>
        <button class="tab-btn" data-tab="sessions" onclick="switchTab('sessions')">在线客户端设备</button>
        <button class="tab-btn" data-tab="logs" onclick="switchTab('logs')">登录与审计日志</button>
        <button class="tab-btn" data-tab="deploy" onclick="switchTab('deploy')">客户端打包与外网部署配置</button>
      </nav>

      <!-- Tab 1: 账号列表 -->
      <section id="tab-users" class="panel">
        <div class="toolbar">
          <div class="toolbar-filters">
            <input id="q-user" class="input" placeholder="搜索账号 / 姓名 / 部门..." oninput="renderUsers()">
            <select id="f-status" class="select" style="min-width:130px" onchange="renderUsers()">
              <option value="">全部状态</option>
              <option value="active">正常启用</option>
              <option value="disabled">已停用</option>
              <option value="expired">已过期</option>
            </select>
            <button class="btn btn-ghost" onclick="refreshAll()">刷新数据</button>
          </div>
          <button class="btn btn-primary" onclick="openCreateUserModal()">+ 分配新账号</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>登录账号</th>
                <th>姓名</th>
                <th>部门 / 备注</th>
                <th>角色</th>
                <th>状态</th>
                <th>在线设备</th>
                <th>有效期</th>
                <th>最近登录</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody id="users-tbody"></tbody>
          </table>
        </div>
      </section>

      <!-- Tab 2: 在线设备 -->
      <section id="tab-sessions" class="panel hidden">
        <div class="toolbar">
          <div style="font-weight:600">当前已登录 PISCES 客户端的活跃会话</div>
          <button class="btn btn-ghost" onclick="refreshAll()">刷新列表</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>登录账号</th>
                <th>姓名 / 部门</th>
                <th>客户端设备</th>
                <th>操作系统</th>
                <th>来源 IP</th>
                <th>登录时间</th>
                <th>最近活跃</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody id="sessions-tbody"></tbody>
          </table>
        </div>
      </section>

      <!-- Tab 3: 审计日志 -->
      <section id="tab-logs" class="panel hidden">
        <div class="toolbar">
          <div style="font-weight:600">最近 200 条登录与管理操作记录</div>
          <button class="btn btn-ghost" onclick="refreshAll()">刷新日志</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>操作人</th>
                <th>事件类型</th>
                <th>目标对象</th>
                <th>来源 IP</th>
                <th>详情说明</th>
              </tr>
            </thead>
            <tbody id="logs-tbody"></tbody>
          </table>
        </div>
      </section>

      <!-- Tab 4: 客户端与外网部署指南 -->
      <section id="tab-deploy" class="panel hidden" style="padding:22px 24px">
        <h3 style="margin:0 0 8px">1. PISCES 客户端打包与解压连接配置</h3>
        <p style="margin:0 0 12px;color:var(--muted)">
          PISCES 客户端启动时（无论本地开发、安装包安装还是便携压缩包解压即用），均自动读取
          <code>resources/pisces-auth-client.json</code>（或 <code>Pisces.exe</code> 同级目录的 <code>pisces-auth-client.json</code>）中的在线后台地址。
          当你把本后台部署到公司外网服务器后，只需将下面的配置写入该文件再打包（或直接替换解压包里的同名文件）即可：
        </p>
        <div style="display:flex;gap:10px;align-items:center;margin-bottom:8px">
          <label style="font-weight:600;font-size:13px">公司外网认证地址：</label>
          <input id="cfg-origin-input" class="input" style="min-width:320px" oninput="updateDeployPreview()">
          <button class="btn btn-primary btn-sm" onclick="copyClientConfig()">复制 JSON 配置</button>
          <button class="btn btn-ghost btn-sm" onclick="downloadClientConfig()">下载 pisces-auth-client.json</button>
        </div>
        <pre id="cfg-json-preview" class="code-box"></pre>

        <h3 style="margin:24px 0 8px">2. 外网服务器部署命令（零依赖，直接上传 pisces-auth 目录即可运行）</h3>
        <p style="margin:0 0 8px;color:var(--muted)">
          本后台不依赖任何第三方 npm 包，在装有 Node.js (&ge; 20) 的 Linux 或 Windows 服务器上直接运行，数据持久化保存在 <code>pisces-auth/data/store.json</code>：
        </p>
        <pre id="cfg-server-cmd" class="code-box"></pre>
      </section>
    </div>
  </div>

  <!-- 通用弹窗 -->
  <div id="modal-root" class="modal-backdrop hidden">
    <div class="modal">
      <div class="modal-header">
        <h3 id="modal-title">弹窗</h3>
        <button class="btn btn-ghost btn-sm" onclick="closeModal()">✕</button>
      </div>
      <div id="modal-body" class="modal-body"></div>
      <div id="modal-footer" class="modal-footer"></div>
    </div>
  </div>

  <div id="toast" class="toast hidden"></div>

  <script>
    let state = { me: null, users: [], sessions: [], logs: [], serverOrigin: location.origin, defaultAdminPwd: false }

    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]))
    }
    function fmtTime(iso) {
      if (!iso) return '-'
      const d = new Date(iso)
      if (isNaN(d)) return esc(iso)
      const pad = n => String(n).padStart(2, '0')
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
    }
    function fmtDateInput(iso) {
      if (!iso) return ''
      const d = new Date(iso)
      if (isNaN(d)) return ''
      return d.toISOString().slice(0, 10)
    }
    function showToast(msg) {
      const el = document.getElementById('toast')
      el.textContent = msg
      el.classList.remove('hidden')
      clearTimeout(window.__toastTimer)
      window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 2800)
    }

    async function copyText(text) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try { await navigator.clipboard.writeText(text); return } catch {}
      }
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      try { document.execCommand('copy') } catch {}
      document.body.removeChild(ta)
    }

    async function api(path, options = {}) {
      let clean = String(path || '')
      while (clean.startsWith('/')) clean = clean.slice(1)
      const relPath = clean.startsWith('./') ? clean : './' + clean
      const res = await fetch(relPath, {
        ...options,
        headers: { 'content-type': 'application/json', 'x-pisces-admin': '1', ...(options.headers || {}) },
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 401 && relPath !== './api/login') {
        showLoginView()
        throw new Error('登录状态已失效，请重新登录')
      }
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || ('请求失败 HTTP ' + res.status))
      }
      return data
    }

    function showLoginView() {
      document.getElementById('app-view').classList.add('hidden')
      document.getElementById('login-view').classList.remove('hidden')
    }
    function showAppView() {
      document.getElementById('login-view').classList.add('hidden')
      document.getElementById('app-view').classList.remove('hidden')
    }

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault()
      const errEl = document.getElementById('login-err')
      errEl.classList.add('hidden')
      try {
        await api('./api/login', {
          method: 'POST',
          body: JSON.stringify({
            username: document.getElementById('login-user').value.trim(),
            password: document.getElementById('login-pwd').value,
          }),
        })
        document.getElementById('login-pwd').value = ''
        await refreshAll()
        showAppView()
      } catch (err) {
        errEl.textContent = err.message
        errEl.classList.remove('hidden')
      }
    })

    async function logoutAdmin() {
      await api('./api/logout', { method: 'POST' }).catch(() => {})
      showLoginView()
    }

    function switchTab(tab) {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab))
      for (const name of ['users', 'sessions', 'logs', 'deploy']) {
        document.getElementById('tab-' + name).classList.toggle('hidden', name !== tab)
      }
    }

    async function refreshAll() {
      const data = await api('./api/overview')
      state = { ...state, ...data }
      document.getElementById('current-admin').textContent = '管理员：' + state.me.name + ' (' + state.me.username + ')'
      document.getElementById('default-pwd-banner').classList.toggle('hidden', !state.defaultAdminPwd)

      const activeCount = state.users.filter(u => u.effectiveStatus === 'active').length
      const adminCount = state.users.filter(u => u.isAdmin).length
      document.getElementById('st-total').textContent = state.users.length
      document.getElementById('st-admins').textContent = '含后台管理员 ' + adminCount + ' 人'
      document.getElementById('st-active').textContent = activeCount
      document.getElementById('st-disabled').textContent = '已停用/过期 ' + (state.users.length - activeCount) + ' 人'
      document.getElementById('st-sessions').textContent = state.sessions.length
      document.getElementById('st-origin').textContent = state.serverOrigin

      const originInput = document.getElementById('cfg-origin-input')
      if (!originInput.value) originInput.value = state.serverOrigin
      updateDeployPreview()

      renderUsers()
      renderSessions()
      renderLogs()
    }

    function renderUsers() {
      const q = document.getElementById('q-user').value.trim().toLowerCase()
      const status = document.getElementById('f-status').value
      const rows = state.users.filter(u => {
        if (status && u.effectiveStatus !== status) return false
        if (!q) return true
        return u.username.toLowerCase().includes(q) || u.name.toLowerCase().includes(q) || (u.department || '').toLowerCase().includes(q)
      })
      const tbody = document.getElementById('users-tbody')
      if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:32px">暂无匹配的账号记录</td></tr>'
        return
      }
      tbody.innerHTML = rows.map(u => {
        const stTag = u.effectiveStatus === 'active'
          ? '<span class="tag tag-active">启用中</span>'
          : u.effectiveStatus === 'expired'
            ? '<span class="tag tag-expired">已过期</span>'
            : '<span class="tag tag-disabled">已停用</span>'
        const roleTag = u.isAdmin
          ? '<span class="tag tag-admin">管理员</span>'
          : '<span class="tag tag-user">普通用户</span>'
        const toggleLabel = u.status === 'disabled' ? '启用' : '停用'
        return '<tr>'
          + '<td class="mono" style="font-weight:600">' + esc(u.username) + '</td>'
          + '<td>' + esc(u.name) + '</td>'
          + '<td style="color:var(--muted)">' + esc(u.department || '-') + '</td>'
          + '<td>' + roleTag + '</td>'
          + '<td>' + stTag + '</td>'
          + '<td>' + (u.onlineCount > 0 ? '<b style="color:var(--primary)">' + u.onlineCount + ' 台在线</b>' : '<span style="color:var(--muted)">离线</span>') + '</td>'
          + '<td class="mono">' + (u.expiresAt ? esc(u.expiresAt.slice(0, 10)) : '永久有效') + '</td>'
          + '<td style="font-size:12.5px;color:var(--muted)">' + fmtTime(u.lastLoginAt) + (u.lastLoginIp ? '<br><span class="mono">' + esc(u.lastLoginIp) + '</span>' : '') + '</td>'
          + '<td><div class="ops">'
          + '<button class="btn btn-ghost btn-sm" onclick="openEditUserModal(\\'' + u.id + '\\')">编辑</button>'
          + '<button class="btn btn-ghost btn-sm" onclick="openResetPwdModal(\\'' + u.id + '\\')">重置密码</button>'
          + '<button class="btn btn-ghost btn-sm" onclick="toggleUserStatus(\\'' + u.id + '\\')">' + toggleLabel + '</button>'
          + (u.onlineCount > 0 ? '<button class="btn btn-ghost btn-sm" onclick="kickUserAll(\\'' + u.id + '\\')">踢下线</button>' : '')
          + (u.id !== state.me.id ? '<button class="btn btn-danger btn-sm" onclick="removeUser(\\'' + u.id + '\\')">删除</button>' : '')
          + '</div></td></tr>'
      }).join('')
    }

    function renderSessions() {
      const tbody = document.getElementById('sessions-tbody')
      if (state.sessions.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:32px">当前没有在线的 PISCES 客户端设备</td></tr>'
        return
      }
      tbody.innerHTML = state.sessions.map(s => '<tr>'
        + '<td class="mono" style="font-weight:600">' + esc(s.username) + '</td>'
        + '<td>' + esc(s.name) + (s.department ? ' <span style="color:var(--muted)">(' + esc(s.department) + ')</span>' : '') + '</td>'
        + '<td class="mono">' + esc(s.deviceModel) + '</td>'
        + '<td class="mono">' + esc(s.osVersion) + '</td>'
        + '<td class="mono">' + esc(s.ip) + '</td>'
        + '<td>' + fmtTime(s.createdAt) + '</td>'
        + '<td>' + fmtTime(s.lastSeenAt) + '</td>'
        + '<td><button class="btn btn-danger btn-sm" onclick="kickSession(\\'' + s.id + '\\')">强制下线</button></td>'
        + '</tr>').join('')
    }

    function renderLogs() {
      const tbody = document.getElementById('logs-tbody')
      if (state.logs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:32px">暂无日志</td></tr>'
        return
      }
      tbody.innerHTML = state.logs.map(l => '<tr>'
        + '<td class="mono">' + fmtTime(l.time) + '</td>'
        + '<td class="mono">' + esc(l.actor) + '</td>'
        + '<td><span class="tag tag-user">' + esc(l.action) + '</span></td>'
        + '<td class="mono">' + esc(l.target || '-') + '</td>'
        + '<td class="mono">' + esc(l.ip || '-') + '</td>'
        + '<td>' + esc(l.detail) + '</td>'
        + '</tr>').join('')
    }

    function genRandomPwd() {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%'
      const arr = new Uint32Array(12)
      crypto.getRandomValues(arr)
      return Array.from(arr, n => chars[n % chars.length]).join('')
    }

    function openModal(title, bodyHtml, footerHtml) {
      document.getElementById('modal-title').textContent = title
      document.getElementById('modal-body').innerHTML = bodyHtml
      document.getElementById('modal-footer').innerHTML = footerHtml
      document.getElementById('modal-root').classList.remove('hidden')
    }
    function closeModal() {
      document.getElementById('modal-root').classList.add('hidden')
    }

    function openCreateUserModal() {
      const initPwd = genRandomPwd()
      openModal('分配新 PISCES 账号',
        '<div class="field-row">'
        + '  <div class="field"><label>登录账号（英文/工号）*</label><input id="m-username" class="input" placeholder="如 zhangsan"></div>'
        + '  <div class="field"><label>真实姓名 *</label><input id="m-name" class="input" placeholder="如 张三"></div>'
        + '</div>'
        + '<div class="field-row">'
        + '  <div class="field"><label>所属部门 / 备注</label><input id="m-dept" class="input" placeholder="如 预报室"></div>'
        + '  <div class="field"><label>账号到期日（留空永久）</label><input id="m-exp" type="date" class="input"></div>'
        + '</div>'
        + '<div class="field">'
        + '  <label>初始登录密码 *</label>'
        + '  <div class="pwd-row">'
        + '    <input id="m-pwd" class="input mono" value="' + esc(initPwd) + '">'
        + '    <button type="button" class="btn btn-ghost" onclick="document.getElementById(\\'m-pwd\\').value=genRandomPwd()">随机生成</button>'
        + '  </div>'
        + '</div>'
        + '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">'
        + '  <input id="m-admin" type="checkbox"> 同时授予本管理后台管理员权限'
        + '</label>'
        + '<div id="m-err" class="err-msg hidden"></div>',
        '<button class="btn btn-ghost" onclick="closeModal()">取消</button>'
        + '<button class="btn btn-primary" onclick="submitCreateUser(false)">创建账号</button>'
        + '<button class="btn btn-primary" onclick="submitCreateUser(true)">创建并复制账号通知</button>'
      )
    }

    async function submitCreateUser(copyInvite) {
      const errEl = document.getElementById('m-err')
      errEl.classList.add('hidden')
      const payload = {
        username: document.getElementById('m-username').value.trim(),
        name: document.getElementById('m-name').value.trim(),
        department: document.getElementById('m-dept').value.trim(),
        expiresAt: document.getElementById('m-exp').value ? (document.getElementById('m-exp').value + 'T23:59:59.999Z') : null,
        password: document.getElementById('m-pwd').value,
        isAdmin: document.getElementById('m-admin').checked,
      }
      try {
        await api('./api/users', { method: 'POST', body: JSON.stringify(payload) })
        if (copyInvite) {
          const text = '【PISCES 软件账号通知】\\n姓名：' + (payload.name || payload.username)
            + '\\n登录账号：' + payload.username
            + '\\n初始密码：' + payload.password
            + (payload.expiresAt ? '\\n有效期至：' + payload.expiresAt.slice(0, 10) : '')
          await copyText(text)
          showToast('账号已创建，通知内容已复制到剪贴板')
        } else {
          showToast('账号创建成功')
        }
        closeModal()
        await refreshAll()
      } catch (err) {
        errEl.textContent = err.message
        errEl.classList.remove('hidden')
      }
    }

    function openEditUserModal(id) {
      const u = state.users.find(x => x.id === id)
      if (!u) return
      openModal('编辑账号：' + u.username,
        '<div class="field-row">'
        + '  <div class="field"><label>真实姓名</label><input id="e-name" class="input" value="' + esc(u.name) + '"></div>'
        + '  <div class="field"><label>所属部门 / 备注</label><input id="e-dept" class="input" value="' + esc(u.department) + '"></div>'
        + '</div>'
        + '<div class="field-row">'
        + '  <div class="field"><label>账号状态</label><select id="e-status" class="select">'
        + '    <option value="active"' + (u.status === 'active' ? ' selected' : '') + '>正常启用</option>'
        + '    <option value="disabled"' + (u.status === 'disabled' ? ' selected' : '') + '>停用（禁止登录并踢下线）</option>'
        + '  </select></div>'
        + '  <div class="field"><label>到期日期（留空永久）</label><input id="e-exp" type="date" class="input" value="' + fmtDateInput(u.expiresAt) + '"></div>'
        + '</div>'
        + '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">'
        + '  <input id="e-admin" type="checkbox"' + (u.isAdmin ? ' checked' : '') + '> 允许登录本管理后台（管理员）'
        + '</label>'
        + '<div id="e-err" class="err-msg hidden"></div>',
        '<button class="btn btn-ghost" onclick="closeModal()">取消</button>'
        + '<button class="btn btn-primary" onclick="submitEditUser(\\'' + u.id + '\\')">保存修改</button>'
      )
    }

    async function submitEditUser(id) {
      const errEl = document.getElementById('e-err')
      errEl.classList.add('hidden')
      const expVal = document.getElementById('e-exp').value
      try {
        await api('./api/users/' + encodeURIComponent(id), {
          method: 'PATCH',
          body: JSON.stringify({
            name: document.getElementById('e-name').value.trim(),
            department: document.getElementById('e-dept').value.trim(),
            status: document.getElementById('e-status').value,
            expiresAt: expVal ? (expVal + 'T23:59:59.999Z') : null,
            isAdmin: document.getElementById('e-admin').checked,
          }),
        })
        closeModal()
        showToast('账号信息已更新')
        await refreshAll()
      } catch (err) {
        errEl.textContent = err.message
        errEl.classList.remove('hidden')
      }
    }

    function openResetPwdModal(id) {
      const u = state.users.find(x => x.id === id)
      if (!u) return
      const newPwd = genRandomPwd()
      openModal('重置密码：' + u.username + ' (' + u.name + ')',
        '<div class="field">'
        + '  <label>新密码（重置后该账号已登录客户端需用新密码重新登录）</label>'
        + '  <div class="pwd-row">'
        + '    <input id="r-pwd" class="input mono" value="' + esc(newPwd) + '">'
        + '    <button type="button" class="btn btn-ghost" onclick="document.getElementById(\\'r-pwd\\').value=genRandomPwd()">随机生成</button>'
        + '  </div>'
        + '</div>'
        + '<div id="r-err" class="err-msg hidden"></div>',
        '<button class="btn btn-ghost" onclick="closeModal()">取消</button>'
        + '<button class="btn btn-primary" onclick="submitResetPwd(\\'' + u.id + '\\', \\'' + esc(u.username) + '\\')">确认重置并复制新密码</button>'
      )
    }

    async function submitResetPwd(id, username) {
      const errEl = document.getElementById('r-err')
      errEl.classList.add('hidden')
      const newPassword = document.getElementById('r-pwd').value
      try {
        await api('./api/users/' + encodeURIComponent(id) + '/reset-password', {
          method: 'POST',
          body: JSON.stringify({ password: newPassword }),
        })
        await copyText('账号：' + username + '\\n新密码：' + newPassword)
        closeModal()
        showToast('密码已重置并复制到剪贴板')
        await refreshAll()
      } catch (err) {
        errEl.textContent = err.message
        errEl.classList.remove('hidden')
      }
    }

    function openSelfPwdModal() {
      openModal('修改当前管理员密码',
        '<div class="field"><label>新密码（至少 6 位）</label><input id="sp-pwd" type="password" class="input" placeholder="输入新密码"></div>'
        + '<div class="field"><label>确认新密码</label><input id="sp-pwd2" type="password" class="input" placeholder="再次输入新密码"></div>'
        + '<div id="sp-err" class="err-msg hidden"></div>',
        '<button class="btn btn-ghost" onclick="closeModal()">取消</button>'
        + '<button class="btn btn-primary" onclick="submitSelfPwd()">确认修改</button>'
      )
    }

    async function submitSelfPwd() {
      const errEl = document.getElementById('sp-err')
      errEl.classList.add('hidden')
      const p1 = document.getElementById('sp-pwd').value
      const p2 = document.getElementById('sp-pwd2').value
      if (p1.length < 6) { errEl.textContent = '管理员密码请至少设置 6 位'; errEl.classList.remove('hidden'); return }
      if (p1 !== p2) { errEl.textContent = '两次输入的密码不一致'; errEl.classList.remove('hidden'); return }
      try {
        await api('./api/change-password', { method: 'POST', body: JSON.stringify({ password: p1 }) })
        closeModal()
        showToast('管理员密码修改成功')
        await refreshAll()
      } catch (err) {
        errEl.textContent = err.message
        errEl.classList.remove('hidden')
      }
    }

    async function toggleUserStatus(id) {
      const u = state.users.find(x => x.id === id)
      if (!u) return
      const next = u.status === 'disabled' ? 'active' : 'disabled'
      if (next === 'disabled' && !confirm('确定停用账号 "' + u.username + '" 吗？停用后该账号在线客户端将立即下线。')) return
      try {
        await api('./api/users/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ status: next }) })
        showToast(next === 'active' ? '账号已启用' : '账号已停用')
        await refreshAll()
      } catch (err) { alert(err.message) }
    }

    async function kickUserAll(id) {
      const u = state.users.find(x => x.id === id)
      if (!u || !confirm('确定将 "' + u.username + '" 的全部在线客户端强制下线吗？')) return
      try {
        await api('./api/users/' + encodeURIComponent(id) + '/revoke-sessions', { method: 'POST' })
        showToast('已强制下线该账号全部设备')
        await refreshAll()
      } catch (err) { alert(err.message) }
    }

    async function removeUser(id) {
      const u = state.users.find(x => x.id === id)
      if (!u || !confirm('确定永久删除账号 "' + u.username + ' (' + u.name + ')" 吗？此操作不可恢复。')) return
      try {
        await api('./api/users/' + encodeURIComponent(id), { method: 'DELETE' })
        showToast('账号已删除')
        await refreshAll()
      } catch (err) { alert(err.message) }
    }

    async function kickSession(sessionId) {
      if (!confirm('确定强制下线该客户端设备吗？')) return
      try {
        await api('./api/sessions/' + encodeURIComponent(sessionId), { method: 'DELETE' })
        showToast('设备已下线')
        await refreshAll()
      } catch (err) { alert(err.message) }
    }

    function buildClientConfigJson() {
      const origin = (document.getElementById('cfg-origin-input').value.trim() || state.serverOrigin).replace(/\\/+$/, '')
      return JSON.stringify({ authOrigin: origin }, null, 2)
    }

    function updateDeployPreview() {
      const origin = (document.getElementById('cfg-origin-input').value.trim() || state.serverOrigin).replace(/\\/+$/, '')
      document.getElementById('cfg-json-preview').textContent = buildClientConfigJson()
      document.getElementById('cfg-server-cmd').textContent =
        '# 架构：内网服务器运行 pisces-auth + 外网服务器 Nginx 转发（公网屏蔽 /admin 管理后台）\\n'
        + '# 1. 内网服务器启动（config.json 中 publicOrigin 保持留空 ""）：\\n'
        + 'node /opt/pisces-auth/server.mjs\\n'
        + '# 内网管理后台访问：http://内网服务器IP:8787/admin/\\n\\n'
        + '# 2. 外网服务器 Nginx 转发配置（封禁公网访问管理后台，仅放行客户端登录接口）：\\n'
        + 'server {\\n'
        + '    listen 8787;\\n'
        + '    location ^~ /admin { return 403; }\\n'
        + '    location ^~ /admin-api/ { return 403; }\\n'
        + '    location / {\\n'
        + '        proxy_pass http://内网服务器IP:8787;\\n'
        + '        proxy_set_header Host $http_host;\\n'
        + '        proxy_set_header X-Real-IP $remote_addr;\\n'
        + '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\\n'
        + '        proxy_set_header X-Forwarded-Proto $scheme;\\n'
        + '    }\\n'
        + '}'
    }

    async function copyClientConfig() {
      await copyText(buildClientConfigJson())
      showToast('客户端 JSON 配置已复制')
    }

    function downloadClientConfig() {
      const blob = new Blob([buildClientConfigJson() + '\\n'], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'pisces-auth-client.json'
      a.click()
      URL.revokeObjectURL(a.href)
    }

    refreshAll().then(showAppView).catch(showLoginView)
  </script>
</body>
</html>`
}
