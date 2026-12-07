window.__ModuleLoader__.load({
  id: '@deepseek-ai/dsh-db-studio',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const PANEL_ID = 'dbstudio'
    const API = '/dbstudio'

    let ctxPicker = null
    const MAX_RENDER_ROWS = 300

    const STRINGS = {
      'panel.name': { zh: '数据库工作室', en: 'Database studio' },
      'tree.title': { zh: '连接', en: 'Connections' },
      'tree.new': { zh: '新建连接', en: 'New connection' },
      'tree.refresh': { zh: '刷新', en: 'Refresh' },
      'tree.empty': { zh: '还没有连接。点击“新建连接”添加 PostgreSQL、MySQL、达梦、人大金仓或 Excel 文件。', en: 'No connection yet. Add PostgreSQL, MySQL, DM, Kingbase, or a spreadsheet.' },
      'tree.search': { zh: '搜索表…', en: 'Search tables…' },
      'tree.noTables': { zh: '没有表', en: 'No tables' },
      'tree.query': { zh: '查询', en: 'Query' },
      'tree.structure': { zh: '结构', en: 'Columns' },
      'tree.edit': { zh: '编辑连接', en: 'Edit connection' },
      'tree.delete': { zh: '删除连接', en: 'Delete connection' },
      'tree.loading': { zh: '加载中…', en: 'Loading…' },
      'tab.query': { zh: '查询', en: 'Query' },
      'tab.data': { zh: '数据', en: 'Data' },
      'tab.structure': { zh: '结构', en: 'Columns' },
      'tab.new': { zh: '新建查询', en: 'New query' },
      'tab.close': { zh: '关闭', en: 'Close' },
      'tab.welcome': { zh: '选择一个表，或新建查询开始。', en: 'Pick a table, or start a new query.' },
      'tab.welcomeHint': { zh: '只读：仅支持 SELECT 查询，不能新增、修改、删除数据或表结构。', en: 'Read-only: SELECT queries only. No inserts, updates, deletes, or DDL.' },
      'editor.run': { zh: '执行（Ctrl+Enter）', en: 'Run (Ctrl+Enter)' },
      'editor.clear': { zh: '清空', en: 'Clear' },
      'editor.maxRows': { zh: '行数上限', en: 'Row limit' },
      'editor.placeholder': { zh: '在此编写 SELECT 查询…', en: 'Write a SELECT query…' },
      'editor.export': { zh: '导出 CSV', en: 'Export CSV' },
      'editor.comments': { zh: '注释', en: 'Comments' },
      'editor.commentsHint': { zh: '在结果表头显示字段注释', en: 'Show column comments in the result header' },
      'editor.openStructure': { zh: '打开字段与注释', en: 'Open columns and comments' },
      'editor.copy': { zh: '复制结果', en: 'Copy result' },
      'result.empty': { zh: '没有返回行。', en: 'No rows returned.' },
      'result.rows': { zh: '行', en: 'rows' },
      'result.ms': { zh: '毫秒', en: 'ms' },
      'result.truncated': { zh: '结果已截断，可提高行数上限或加 LIMIT。', en: 'Result truncated; raise the limit or add LIMIT.' },
      'result.showAll': { zh: '仅显示前 {n} 行', en: 'Showing the first {n} rows' },
      'result.null': { zh: 'NULL', en: 'NULL' },
      'structure.columns': { zh: '字段', en: 'Columns' },
      'structure.indexes': { zh: '索引', en: 'Indexes' },
      'structure.name': { zh: '名称', en: 'Name' },
      'structure.type': { zh: '类型', en: 'Type' },
      'structure.nullable': { zh: '可空', en: 'Nullable' },
      'structure.default': { zh: '默认值', en: 'Default' },
      'structure.comment': { zh: '备注', en: 'Comment' },
      'structure.key': { zh: '键', en: 'Key' },
      'structure.definition': { zh: '定义', en: 'Definition' },
      'chat.title': { zh: 'SQL 助手', en: 'SQL assistant' },
      'chat.clear': { zh: '清空对话', en: 'Clear chat' },
      'chat.placeholder': { zh: '用中文描述要查什么，输入 @ 选择表…', en: 'Describe the query in words; type @ to pick a table…' },
      'chat.send': { zh: '发送', en: 'Send' },
      'chat.stop': { zh: '停止', en: 'Stop' },
      'chat.noModel': { zh: '未选择模型', en: 'No model selected' },
      'chat.noModelHint': { zh: '请先在模型设置中选择默认模型', en: 'Choose a default model in Settings first' },
      'chat.noModelPlaceholder': { zh: '未配置默认模型，暂时无法生成 SQL', en: 'No default model configured yet' },
      'chat.context': { zh: '上下文', en: 'Context' },
      'chat.noContext': { zh: '未选择表：请先在左侧选择表，或在输入框用 @ 指定。', en: 'No table selected: pick one on the left, or use @ here.' },
      'chat.insert': { zh: '插入编辑器', en: 'Insert' },
      'chat.copy': { zh: '复制', en: 'Copy' },
      'chat.run': { zh: '执行', en: 'Run' },
      'chat.thinking': { zh: '正在生成…', en: 'Thinking…' },
      'chat.welcome': { zh: '告诉我你想查什么，我会结合当前表的结构、字段与备注生成 SQL。', en: 'Tell me what you need; I write SQL from the current table structure, columns, and comments.' },
      'chat.mentionEmpty': { zh: '没有匹配的表', en: 'No matching table' },
      'chat.removeContext': { zh: '从上下文移除', en: 'Remove from context' },
      'chat.inContext': { zh: '已加入助手上下文（再次单击移除）', en: 'In the assistant context (click again to remove)' },
      'editor.empty': { zh: '请先输入一条 SELECT 查询。', en: 'Type a SELECT query first.' },
      'form.newTitle': { zh: '新建连接', en: 'New connection' },
      'form.editTitle': { zh: '编辑连接', en: 'Edit connection' },
      'form.sectionConn': { zh: '连接', en: 'Connection' },
      'form.sectionServer': { zh: '服务器', en: 'Server' },
      'form.sectionDatabase': { zh: '数据库', en: 'Database' },
      'form.sectionFile': { zh: '文件', en: 'File' },
      'form.hintServer': { zh: '默认端口 {port}；主机不可达时先确认数据库监听地址与防火墙。', en: 'Default port {port}; if unreachable, check the listen address and firewall.' },
      'form.hintExcel': { zh: '选择一个 .xlsx / .xlsm / .csv 文件，每个工作表就是一张可查询的表。', en: 'Pick a .xlsx / .xlsm / .csv file; each sheet becomes a queryable table.' },
      'form.noFiles': { zh: '这个目录里没有表格文件。', en: 'No spreadsheet files in that folder.' },
      'form.saved': { zh: '连接已保存', en: 'Connection saved' },
      'form.readOnlyNote': { zh: '只读浏览，不会修改数据。', en: 'Read-only browsing; no data is modified.' },
      'form.name': { zh: '连接名称', en: 'Name' },
      'form.engine': { zh: '类型', en: 'Type' },
      'form.host': { zh: '主机', en: 'Host' },
      'form.port': { zh: '端口', en: 'Port' },
      'form.user': { zh: '用户名', en: 'User' },
      'form.password': { zh: '密码', en: 'Password' },
      'form.passwordKeep': { zh: '留空表示不修改', en: 'Leave blank to keep' },
      'form.database': { zh: '数据库', en: 'Database' },
      'form.schema': { zh: '默认模式', en: 'Default schema' },
      'form.file': { zh: '文件路径', en: 'File path' },
      'form.browse': { zh: '选择目录', en: 'Browse' },
      'form.files': { zh: '目录中的表格文件', en: 'Spreadsheets in this folder' },
      'form.ssl': { zh: '使用 SSL', en: 'Use SSL' },
      'form.test': { zh: '测试连接', en: 'Test connection' },
      'form.save': { zh: '保存', en: 'Save' },
      'form.cancel': { zh: '取消', en: 'Cancel' },
      'form.testing': { zh: '测试中…', en: 'Testing…' },
      'form.ok': { zh: '连接成功', en: 'Connected' },
      'form.failed': { zh: '连接失败', en: 'Failed' },
      'common.delete': { zh: '删除', en: 'Delete' },
      'common.confirmDelete': { zh: '确定删除连接“{name}”吗？', en: 'Delete connection “{name}”?' },
      'common.error': { zh: '出错了', en: 'Something went wrong' },
      'common.readOnly': { zh: '只读模式：仅支持 SELECT 查询。', en: 'Read-only: SELECT queries only.' },
      'common.copied': { zh: '已复制', en: 'Copied' },
      'common.copyFailed': { zh: '复制失败，请手动选择文本', en: 'Copy failed; select the text manually' },
      'common.retry': { zh: '重试', en: 'Retry' },
      'status.sessionReadOnly': { zh: '会话只读', en: 'Read-only session' },
      'status.statementOnly': { zh: '仅语句校验', en: 'Statement check only' },
      'status.sessionReadOnlyHint': { zh: '本次查询在数据库的只读事务中执行。', en: 'This query ran inside a read-only transaction.' },
      'status.statementOnlyHint': { zh: '数据库拒绝了只读事务，本次仅由语句校验保护。', en: 'The database refused a read-only transaction; only the statement check applied.' },
      'chat.loadingTables': { zh: '正在加载表…', en: 'Loading tables…' },
      'chat.noTables': { zh: '这个连接还没有可用表，请先在左侧展开连接。', en: 'No tables loaded yet; expand the connection on the left first.' },
      'result.moreRows': { zh: '显示更多', en: 'Show more' },
      'result.sortHint': { zh: '点击按这一列排序', en: 'Click to sort by this column' },
      'engine.postgres': { zh: 'PostgreSQL', en: 'PostgreSQL' },
      'engine.kingbase': { zh: '人大金仓', en: 'KingbaseES' },
      'engine.mysql': { zh: 'MySQL', en: 'MySQL' },
      'engine.dm': { zh: '达梦', en: 'DM' },
      'engine.excel': { zh: 'Excel 表', en: 'Spreadsheet' },
      'chat.model': { zh: '模型', en: 'Model' },
    }

    function nest(flat) {
      const out = {}
      for (const key of Object.keys(flat)) {
        const parts = key.split('.')
        let node = out
        for (let index = 0; index < parts.length; index += 1) {
          const part = parts[index]
          if (index === parts.length - 1) node[part] = flat[key]
          else node = node[part] ?? (node[part] = {})
        }
      }
      return out
    }

    function dictionary(locale) {
      const flat = {}
      for (const key of Object.keys(STRINGS)) flat[key] = STRINGS[key][locale] ?? STRINGS[key].en
      return nest(flat)
    }

    let activeLocale = 'zh'

    function tr(key, values) {
      const entry = STRINGS[key]
      let text = entry ? (entry[activeLocale] ?? entry.en) : key
      if (values) {
        for (const name of Object.keys(values)) text = text.replace(`{${name}}`, String(values[name]))
      }
      return text
    }

    function engineLabel(engine) {
      return tr(`engine.${engine}`)
    }

    async function api(action, body) {
      const response = await fetch(`${API}/${action}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      const text = await response.text()
      let data
      try { data = JSON.parse(text) } catch { data = { ok: false, error: text.slice(0, 300) || `HTTP ${response.status}` } }
      if (!response.ok) throw new Error(data.error ?? `HTTP ${response.status}`)
      if (data.ok === false) throw new Error(data.error ?? '请求失败')
      return data
    }

    async function streamChat(payload, handlers, signal) {
      const response = await fetch(`${API}/chat`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      })
      const type = response.headers.get('content-type') ?? ''
      if (!type.includes('text/event-stream')) {
        const text = await response.text()
        let message = text.slice(0, 300)
        try { message = JSON.parse(text).error ?? message } catch {}
        throw new Error(message || `HTTP ${response.status}`)
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let index
        while ((index = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, index)
          buffer = buffer.slice(index + 2)
          const line = frame.split('\n').find(item => item.startsWith('data: '))
          if (!line) continue
          let event
          try { event = JSON.parse(line.slice(6)) } catch { continue }
          if (event.type === 'delta') handlers.onDelta?.(event.text)
          else if (event.type === 'error') handlers.onError?.(event.message)
          else if (event.type === 'done') handlers.onDone?.()
        }
      }
    }

    const listeners = new Set()
    let nextId = 1

    const state = {
      ready: false,
      loading: true,
      error: '',
      profiles: [],
      model: null,
      connections: {},
      tabs: [],
      activeTab: '',
      expanded: {},
      mentions: [],
      search: '',
      chatWidth: 380,
      dialog: null,
      toast: '',
      chat: {
        messages: [],
        draft: '',
        busy: false,
        error: '',
        abort: null,
        showMentions: false,
        mentionQuery: '',
        mentionIndex: 0,
        loadingTables: false,
      },
    }

    function notify() {
      for (const listener of listeners) listener()
    }

    function usePage() {
      const [, bump] = useState(0)
      useEffect(() => {
        const listener = () => bump(value => value + 1)
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      }, [])
      return state
    }

    let toastTimer = null
    function toast(message) {
      state.toast = message
      notify()
      if (toastTimer) clearTimeout(toastTimer)
      toastTimer = setTimeout(() => { state.toast = ''; notify() }, 2600)
    }

    function openNewDialog() {
      state.dialog = { mode: 'new', draft: { engine: 'postgres', port: 5432 }, testing: false, message: '' }
      notify()
    }

    async function loadProfiles() {
      state.loading = true
      notify()
      try {
        const data = await api('profiles', {})
        state.profiles = data.profiles ?? []
        state.model = data.model ?? null
        state.error = ''
      } catch (error) {
        state.error = error.message
      } finally {
        state.loading = false
        state.ready = true
        notify()
      }
    }

    async function refreshAll() {
      await loadProfiles()
      for (const id of Object.keys(state.connections)) {
        if (state.expanded[id]) await loadConnection(id, true)
      }
    }

    function connectionState(id) {
      const current = state.connections[id]
      if (current) return current
      const created = { status: 'idle', schemas: [], error: '', expandedSchemas: {}, tables: {} }
      state.connections[id] = created
      return created
    }

    async function loadConnection(id, force) {
      const connection = connectionState(id)
      if (connection.status === 'loading') return
      if (connection.status === 'ready' && !force) return
      connection.status = 'loading'
      connection.error = ''
      notify()
      try {
        const schemas = await api('schemas', { id })
        connection.schemas = (schemas.schemas ?? []).map(entry => ({ name: entry.name, tables: null, loading: false }))
        connection.status = 'ready'
        if (connection.schemas.length === 1) await loadTables(id, connection.schemas[0].name, force)
      } catch (error) {
        connection.status = 'error'
        connection.error = error.message
      }
      notify()
    }

    async function loadTables(id, schema, force) {
      const connection = connectionState(id)
      const entry = connection.schemas.find(item => item.name === schema)
      if (!entry) return
      if (entry.tables && !force) return
      entry.loading = true
      entry.error = ''
      notify()
      try {
        const data = await api('tables', { id, schema })
        entry.tables = data.tables ?? []
      } catch (error) {
        entry.tables = []
        entry.error = error.message
      } finally {
        entry.loading = false
        notify()
      }
    }

    function findConnection(id) {
      return state.connections[id] ?? { schemas: [] }
    }

    function ensureTablesLoaded(id) {
      if (!id) return Promise.resolve()
      const connection = connectionState(id)
      if (connection.ensuring) return connection.ensuring
      connection.ensuring = (async () => {
        try {
          if (connection.status !== 'ready') await loadConnection(id)
          for (const schema of findConnection(id).schemas ?? []) {
            if (!schema.tables) await loadTables(id, schema.name)
          }
        } catch {} finally {
          delete connection.ensuring
        }
      })()
      return connection.ensuring
    }

    function allTables(id) {
      const connection = findConnection(id)
      const out = []
      for (const schema of connection.schemas ?? []) {
        for (const table of schema.tables ?? []) out.push({ schema: schema.name, name: table.name, kind: table.kind, comment: table.comment })
      }
      return out
    }

    function tabTitle(tab) {
      if (tab.kind === 'query') return tab.title || tr('tab.query')
      return tab.table || tab.title
    }

    function openTab(tab) {
      const existing = state.tabs.find(item => item.kind === tab.kind && item.profileId === tab.profileId && item.schema === tab.schema && item.table === tab.table && (tab.kind !== 'query' || item.id === tab.id))
      if (existing && tab.kind !== 'query') {
        state.activeTab = existing.id
        notify()
        return existing
      }
      const created = {
        id: `t${nextId++}`,
        kind: tab.kind,
        title: tab.title ?? '',
        profileId: tab.profileId,
        schema: tab.schema ?? '',
        table: tab.table ?? '',
        sql: tab.sql ?? '',
        rows: null,
        columns: null,
        error: '',
        running: false,
        durationMs: 0,
        rowCount: 0,
        truncated: false,
        detail: null,
        comments: null,
        tableComment: '',
        showComments: true,
        limit: 200,
      }
      state.tabs = [...state.tabs, created]
      state.activeTab = created.id
      notify()
      return created
    }

    function patchTab(id, patch) {
      const index = state.tabs.findIndex(tab => tab.id === id)
      if (index < 0) return
      state.tabs = state.tabs.map(tab => (tab.id === id ? { ...tab, ...patch } : tab))
      notify()
    }

    function closeTab(id) {
      const index = state.tabs.findIndex(tab => tab.id === id)
      if (index < 0) return
      state.tabs = state.tabs.filter(tab => tab.id !== id)
      if (state.activeTab === id) {
        const next = state.tabs[Math.max(0, index - 1)] ?? state.tabs[0]
        state.activeTab = next ? next.id : ''
      }
      notify()
    }

    function activeTab() {
      return state.tabs.find(tab => tab.id === state.activeTab) ?? null
    }

    function openTableData(profileId, schema, table) {
      const engine = state.profiles.find(item => item.id === profileId)?.engine
      const quote = name => (engine === 'mysql' ? `\`${String(name).replace(/`/g, '``')}\`` : `"${String(name).replace(/"/g, '""')}"`)
      const qualified = engine === 'excel' ? quote(table) : `${schema ? `${quote(schema)}.` : ''}${quote(table)}`
      const tab = openTab({ kind: 'data', profileId, schema, table, sql: `SELECT * FROM ${qualified}` })
      void loadColumnMeta(tab.id)
      void runQuery(tab.id, { silent: true })
      return tab
    }

    async function loadColumnMeta(id) {
      const tab = state.tabs.find(item => item.id === id)
      if (!tab || !tab.table) return
      try {
        const data = await api('describe', { id: tab.profileId, schema: tab.schema, table: tab.table })
        const comments = {}
        for (const column of data.columns ?? []) {
          if (column.comment) comments[column.name] = column.comment
        }
        patchTab(id, { comments, tableComment: data.comment ?? '' })
      } catch {}
    }

    function openTableStructure(profileId, schema, table) {
      const tab = openTab({ kind: 'structure', profileId, schema, table })
      void loadStructure(tab.id)
      return tab
    }

    async function loadStructure(id) {
      const tab = state.tabs.find(item => item.id === id)
      if (!tab) return
      patchTab(id, { error: '', detail: null })
      try {
        const data = await api('describe', { id: tab.profileId, schema: tab.schema, table: tab.table })
        patchTab(id, { detail: data })
      } catch (error) {
        patchTab(id, { error: error.message })
      }
    }

    async function runQuery(id, options = {}) {
      const tab = state.tabs.find(item => item.id === id)
      if (!tab || tab.running) return
      const sql = String(tab.sql ?? '').trim()
      if (!sql) {
        patchTab(id, { error: tr('editor.empty') })
        return
      }
      patchTab(id, { running: true, error: '' })
      try {
        const data = await api('query', { id: tab.profileId, sql, maxRows: tab.limit })
        const result = data.result ?? {}
        patchTab(id, {
          running: false,
          columns: result.columns ?? [],
          rows: result.rows ?? [],
          rowCount: result.rowCount ?? 0,
          truncated: Boolean(result.truncated),
          durationMs: result.durationMs ?? 0,
          readOnlySession: Boolean(result.readOnlySession),
          sort: null,
          renderCap: MAX_RENDER_ROWS,
          error: '',
        })
      } catch (error) {
        patchTab(id, { running: false, rows: null, columns: null, error: error.message })
        if (!options.silent) toast(error.message)
      }
    }

    function contextTables() {
      const tab = activeTab()
      const tables = []
      if (tab && tab.table) tables.push({ schema: tab.schema, name: tab.table })
      for (const mention of state.mentions) {
        if (!tables.some(item => item.name === mention.name && item.schema === mention.schema)) tables.push(mention)
      }
      return tables
    }

    async function sendChat() {
      const question = state.chat.draft.trim()
      if (!question || state.chat.busy) return
      const tab = activeTab()
      const profileId = tab?.profileId ?? state.profiles[0]?.id
      if (!profileId) {
        toast(tr('tree.empty'))
        return
      }
      const history = state.chat.messages.map(message => ({ role: message.role, content: message.text }))
      state.chat.messages = [...state.chat.messages, { id: `m${nextId++}`, role: 'user', text: question }]
      const assistantId = `m${nextId++}`
      state.chat.messages = [...state.chat.messages, { id: assistantId, role: 'assistant', text: '', streaming: true }]
      state.chat.draft = ''
      state.chat.busy = true
      state.chat.error = ''
      state.chat.showMentions = false
      notify()
      const controller = new AbortController()
      state.chat.abort = controller
      const append = (text) => {
        state.chat.messages = state.chat.messages.map(message => (message.id === assistantId ? { ...message, text: message.text + text } : message))
        notify()
      }
      try {
        await streamChat({
          profileId,
          tables: contextTables(),
          pinned: contextTables(),
          sql: tab?.sql ?? '',
          question,
          history,
        }, {
          onDelta: append,
          onError: (message) => { state.chat.error = message },
        }, controller.signal)
      } catch (error) {
        if (error.name !== 'AbortError') state.chat.error = error.message
      } finally {
        state.chat.busy = false
        state.chat.abort = null
        state.chat.messages = state.chat.messages.map(message => (message.id === assistantId ? { ...message, streaming: false } : message))
        notify()
      }
    }

    function stopChat() {
      state.chat.abort?.abort()
      state.chat.abort = null
      state.chat.busy = false
      notify()
    }

    function insertSql(text) {
      const tab = activeTab()
      const profileId = tab?.profileId ?? state.profiles[0]?.id
      if (!tab || tab.kind === 'structure') {
        if (!profileId) { toast(tr('tree.empty')); return }
        openTab({ kind: 'query', profileId, sql: text })
        toast(tr('chat.insert'))
        return
      }
      patchTab(tab.id, { sql: text })
      toast(tr('chat.insert'))
    }

    const KEYWORDS = new Set(('select from where group by having order limit offset and or not null is in between like ' +
      'as asc desc distinct join left right inner outer on union all case when then else end count sum avg min max ' +
      'with cast exists true false interval over partition').split(' '))

    function tokenizeSql(text) {
      const out = []
      let i = 0
      while (i < text.length) {
        const c = text[i]
        if (/\s/.test(c)) {
          let run = ''
          while (i < text.length && /\s/.test(text[i])) { run += text[i]; i += 1 }
          out.push(['plain', run])
          continue
        }
        if (c === '-' && text[i + 1] === '-') {
          let run = ''
          while (i < text.length && text[i] !== '\n') { run += text[i]; i += 1 }
          out.push(['comment', run])
          continue
        }
        if (c === '/' && text[i + 1] === '*') {
          let run = '/*'
          i += 2
          while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) { run += text[i]; i += 1 }
          run += '*/'
          i += 2
          out.push(['comment', run])
          continue
        }
        if (c === "'") {
          let run = "'"
          i += 1
          while (i < text.length) {
            run += text[i]
            if (text[i] === "'" && text[i + 1] === "'") { run += text[i + 1]; i += 2; continue }
            if (text[i] === "'") { i += 1; break }
            i += 1
          }
          out.push(['string', run])
          continue
        }
        if (c === '"' || c === '`' || c === '[') {
          const close = c === '[' ? ']' : c
          let run = c
          i += 1
          while (i < text.length) { run += text[i]; if (text[i] === close) { i += 1; break } i += 1 }
          out.push(['ident', run])
          continue
        }
        if (/[0-9]/.test(c)) {
          let run = ''
          while (i < text.length && /[0-9.]/.test(text[i])) { run += text[i]; i += 1 }
          out.push(['number', run])
          continue
        }
        if (/[A-Za-z_\u4e00-\u9fff]/.test(c)) {
          let run = ''
          while (i < text.length && /[A-Za-z0-9_$\u4e00-\u9fff]/.test(text[i])) { run += text[i]; i += 1 }
          out.push([KEYWORDS.has(run.toLowerCase()) ? 'keyword' : 'plain', run])
          continue
        }
        out.push(['operator', c])
        i += 1
      }
      return out
    }

    const HL_CLASS = {
      keyword: { color: 'var(--dbs-accent, #4d6bfe)', fontWeight: 600 },
      string: { color: 'var(--dbs-string, #1a9c5b)' },
      number: { color: 'var(--dbs-number, #c27c0e)' },
      comment: { color: 'var(--dsw-alias-label-secondary)', fontStyle: 'italic' },
      ident: { color: 'var(--dbs-ident, #9a5bd6)' },
      operator: { color: 'var(--dsw-alias-label-secondary)' },
      plain: {},
    }

    function Highlighted({ text }) {
      const tokens = useMemo(() => tokenizeSql(text), [text])
      return h(React.Fragment, null, tokens.map((token, index) => h('span', { key: index, style: HL_CLASS[token[0]] ?? {} }, token[1])))
    }

    const CSS = `
.dbs-root{--dbs-accent:#3f5ce0;--dbs-string:#137a45;--dbs-number:#a35f00;--dbs-ident:#7b3fbe;
  display:flex;box-sizing:border-box;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;padding-top:var(--dsh-frame-top-clearance,0px);padding-left:var(--dsh-frame-leading-clearance,0px)}
body[data-ds-dark-theme] .dbs-root{--dbs-accent:#8aa4ff;--dbs-string:#63d29b;--dbs-number:#e6b567;--dbs-ident:#c6a0ff}
.dbs-col{display:flex;flex-direction:column;min-height:0;min-width:0}
.dbs-side{width:264px;flex:0 0 auto;border-right:1px solid var(--dsw-alias-border-l1);background:var(--dsw-specific-sidebar-fill,var(--dsw-alias-bg-layer-1));display:flex;flex-direction:column;min-height:0}
.dbs-work{flex:1 1 auto;min-width:0}
.dbs-chat{border-left:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;min-height:0;flex:0 0 auto}
.dbs-grip{width:5px;cursor:col-resize;flex:0 0 auto;background:transparent;border-left:1px solid var(--dsw-alias-border-l1)}
.dbs-grip:hover{background:var(--dsw-alias-border-l1)}
.dbs-head{display:flex;align-items:center;gap:6px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);flex:0 0 auto}
.dbs-title{font-weight:600;font-size:13px;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dbs-btn{appearance:none;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:5px 10px;font-size:12px;cursor:pointer;line-height:1.5;white-space:nowrap}
.dbs-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dbs-btn:disabled{opacity:.45;cursor:default}
.dbs-btn.primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));border-color:transparent;color:var(--dsw-alias-label-primary-foreground,#fff)}
.dbs-btn.primary:hover{filter:brightness(.94)}
.dbs-btn.ghost{border-color:transparent;background:transparent}
.dbs-btn.ghost:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dbs-btn.small{padding:2px 6px;font-size:11px}
.dbs-input{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 9px;font-size:13px;font-family:inherit}
.dbs-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.dbs-scroll{overflow:auto;min-height:0}
.dbs-conn{display:flex;align-items:center;gap:6px;padding:6px 10px;cursor:pointer;border-radius:6px;margin:1px 6px}
.dbs-conn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dbs-conn.active{background:var(--dsw-alias-interactive-bg-active)}
.dbs-caret{width:12px;flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-size:10px}
.dbs-badge{font-size:10px;padding:1px 5px;border-radius:5px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);flex:0 0 auto}
.dbs-name{flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dbs-dot{width:6px;height:6px;border-radius:50%;flex:0 0 auto;background:var(--dsw-alias-state-idle-primary)}
.dbs-dot.ok{background:var(--dsw-alias-state-success-primary)}
.dbs-dot.err{background:var(--dsw-alias-state-error-primary)}
.dbs-row{display:flex;align-items:center;gap:6px;padding:4px 10px 4px 22px;border-radius:6px;margin:0 6px;cursor:pointer;font-size:12px}
.dbs-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dbs-row.selected{background:var(--dsw-alias-interactive-bg-active)}
.dbs-row .dbs-actions{display:flex;gap:2px;opacity:.55}
.dbs-row:hover .dbs-actions{opacity:1}
.dbs-col-name{font-family:var(--dbs-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11px;color:var(--dsw-alias-label-secondary)}
.dbs-tabs{display:flex;align-items:center;gap:2px;border-bottom:1px solid var(--dsw-alias-border-l1);padding:4px 6px;overflow-x:auto;flex:0 0 auto}
.dbs-tab{display:flex;align-items:center;gap:6px;padding:4px 8px;border-radius:7px;cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;max-width:220px}
.dbs-tab:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dbs-tab.active{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font-weight:600}
.dbs-tab span.label{overflow:hidden;text-overflow:ellipsis}
.dbs-tab .close{border:none;background:transparent;color:inherit;cursor:pointer;font-size:13px;line-height:1;padding:0 2px;opacity:.6}
.dbs-tab .close:hover{opacity:1}
.dbs-toolbar{display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);flex:0 0 auto;flex-wrap:wrap}
.dbs-editor{position:relative;flex:0 0 auto;height:190px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}
.dbs-hl,.dbs-ta{position:absolute;inset:0;margin:0;padding:10px 12px;font-family:var(--dbs-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:12.5px;line-height:1.6;white-space:pre;overflow:auto;tab-size:2;border:0}
.dbs-hl{pointer-events:none;color:var(--dsw-alias-label-primary)}
.dbs-ta{resize:none;background:transparent;color:transparent;-webkit-text-fill-color:transparent;caret-color:var(--dsw-alias-label-primary);outline:none}
.dbs-ta::placeholder{color:var(--dsw-alias-label-secondary);opacity:1;-webkit-text-fill-color:var(--dsw-alias-label-secondary)}
.dbs-hl{overflow:hidden}
.dbs-ta::selection{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 28%,transparent)}
.dbs-grid{flex:1 1 auto;overflow:auto;min-height:0}
.dbs-table{border-collapse:separate;border-spacing:0;font-size:12px;min-width:100%}
.dbs-table th{position:sticky;top:0;z-index:3;background:var(--dsw-alias-bg-layer-1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 92%,var(--dsw-alias-label-primary));text-align:left;padding:5px 9px;border-bottom:1px solid var(--dsw-alias-border-l3);border-right:1px solid var(--dsw-alias-border-l1);font-weight:600;white-space:nowrap}
.dbs-table th.sortable{cursor:pointer;user-select:none}
.dbs-table th.sortable:hover{background:var(--dsw-alias-bg-layer-1);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 82%,var(--dsw-alias-label-primary))}
.dbs-table th .t{font-weight:400;font-size:10px;color:var(--dsw-alias-label-secondary);margin-left:5px}
.dbs-table th .sort{font-weight:400;font-size:10px;margin-left:4px;color:var(--dsw-alias-brand-primary)}
.dbs-th-line{display:inline-flex;align-items:baseline}
.dbs-th-comment{display:block;font-weight:400;font-size:10.5px;line-height:1.45;color:var(--dsw-alias-label-secondary);max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dbs-table td{padding:4px 9px;border-bottom:1px solid var(--dsw-alias-border-l1);border-right:1px solid var(--dsw-alias-border-l1);white-space:nowrap;max-width:380px;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.dbs-table tr:hover td{background:var(--dsw-alias-bg-layer-2)}
.dbs-table td.n{text-align:right}
.dbs-table td.null{color:var(--dsw-alias-label-secondary);font-style:italic}
.dbs-status{display:flex;align-items:center;gap:10px;padding:4px 10px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11.5px;color:var(--dsw-alias-label-secondary);flex:0 0 auto;min-height:26px}
.dbs-status .err{color:var(--dsw-alias-state-error-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dbs-status .ok{color:var(--dsw-alias-state-success-primary)}
.dbs-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;height:100%;color:var(--dsw-alias-label-secondary);padding:32px;text-align:center}
.dbs-chat-body{flex:1 1 auto;overflow:auto;padding:10px 12px;display:flex;flex-direction:column;gap:10px;min-height:0}
.dbs-msg{display:flex;flex-direction:column;gap:4px;max-width:100%}
.dbs-msg .who{font-size:11px;color:var(--dsw-alias-label-secondary)}
.dbs-msg.user .bubble{background:var(--dsw-alias-bg-layer-2);border-radius:10px;padding:7px 10px;white-space:pre-wrap;word-break:break-word;align-self:flex-start}
.dbs-msg.assistant .bubble{white-space:pre-wrap;word-break:break-word;line-height:1.65}
.dbs-code{margin:6px 0;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;overflow:hidden;background:var(--dsw-alias-bg-base)}
.dbs-code pre{margin:0;padding:8px 10px;overflow:auto;font-family:var(--dbs-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:12px;line-height:1.55}
.dbs-code .bar{display:flex;gap:4px;justify-content:flex-end;padding:4px 6px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.dbs-chat-in{flex:0 0 auto;border-top:1px solid var(--dsw-alias-border-l1);padding:8px;display:flex;flex-direction:column;gap:6px;position:relative}
.dbs-chat-in textarea{width:100%;box-sizing:border-box;min-height:62px;max-height:160px;resize:vertical;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:7px 8px;font-size:12.5px;font-family:inherit;outline:none}
.dbs-chat-in textarea:focus{border-color:var(--dsw-alias-brand-primary)}
.dbs-chips{display:flex;flex-wrap:wrap;gap:4px}
.dbs-chip{display:inline-flex;align-items:center;gap:4px;font-size:11px;padding:2px 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.dbs-chip button{border:none;background:transparent;color:inherit;cursor:pointer;padding:0;font-size:11px}
.dbs-mentions{position:absolute;bottom:100%;left:8px;right:8px;margin-bottom:4px;max-height:230px;overflow:auto;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:9px;box-shadow:0 10px 28px rgba(0,0,0,.18);z-index:20;padding:4px}
.dbs-mentions .item{padding:5px 8px;border-radius:6px;cursor:pointer;font-size:12px;display:flex;gap:6px;align-items:baseline}
.dbs-mentions .item.active,.dbs-mentions .item:hover{background:var(--dsw-alias-bg-layer-2)}
.dbs-mentions .item .s{color:var(--dsw-alias-label-secondary);font-size:10.5px}
.dbs-actions-row{display:flex;gap:6px;align-items:center}
.dbs-dialog-mask{position:fixed;inset:0;background:rgba(16,20,30,.42);backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;z-index:1200;padding:24px}
.dbs-dialog{width:620px;max-width:100%;max-height:86vh;display:flex;flex-direction:column;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;box-shadow:0 28px 70px rgba(0,0,0,.30);overflow:hidden}
.dbs-dialog .hd{padding:14px 16px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);display:flex;align-items:center;gap:8px}
.dbs-dialog-title{flex:1 1 auto;font-size:14px;font-weight:600;letter-spacing:.01em}
.dbs-dialog .bd{padding:6px 16px 16px;overflow:auto}
.dbs-dialog .ft{padding:12px 16px;border-top:1px solid var(--dsw-alias-border-l1);display:flex;gap:8px;align-items:center;background:var(--dsw-alias-bg-layer-1)}
.dbs-form{display:flex;flex-direction:column;gap:10px}
.dbs-section{display:flex;align-items:center;gap:10px;margin:10px 0 0;font-size:11px;letter-spacing:.08em;color:var(--dsw-alias-label-secondary);text-transform:uppercase}
.dbs-section::after{content:"";flex:1 1 auto;height:1px;background:var(--dsw-alias-border-l1)}
.dbs-frow{display:grid;gap:12px;align-items:end}
.dbs-frow.c2{grid-template-columns:1fr 1fr}
.dbs-frow.c-2-1{grid-template-columns:1fr 160px}
.dbs-frow.c-1-a{grid-template-columns:1fr auto}
.dbs-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.dbs-field>label{font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.dbs-hint{font-size:11.5px;color:var(--dsw-alias-label-secondary);line-height:1.5}
.dbs-check{display:flex;align-items:center;gap:8px;font-size:12.5px;margin-top:4px;cursor:pointer;color:var(--dsw-alias-label-primary)}
.dbs-note{margin-top:12px;font-size:12px;line-height:1.55;white-space:pre-wrap;padding:9px 11px;border-radius:9px;background:var(--dsw-alias-bg-layer-2)}
.dbs-note.ok{color:var(--dsw-alias-state-success-primary)}
.dbs-note.err{color:var(--dsw-alias-state-error-primary)}
.dbs-iconbtn{border:none;background:transparent;color:var(--dsw-alias-label-secondary);font-size:17px;line-height:1;padding:3px 7px;border-radius:7px;cursor:pointer}
.dbs-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dbs-btn.danger{border-color:transparent;background:transparent;color:var(--dsw-alias-state-error-primary)}
.dbs-btn.danger:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}
.dbs-filelist{display:flex;flex-direction:column;gap:1px;max-height:168px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:4px;background:var(--dsw-alias-bg-base)}
.dbs-filelist button{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-primary);text-align:left;padding:5px 8px;border-radius:6px;font-size:12px;cursor:pointer;font-family:inherit}
.dbs-filelist button:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dbs-filelist button.on{background:var(--dsw-alias-interactive-bg-active);font-weight:600}
@media (max-width:560px){.dbs-frow.c2,.dbs-frow.c-2-1,.dbs-frow.c-1-a{grid-template-columns:1fr}}
.dbs-toast{position:fixed;left:50%;bottom:32px;transform:translateX(-50%);background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:9px;padding:8px 14px;font-size:12.5px;box-shadow:0 12px 30px rgba(0,0,0,.2);z-index:1400;max-width:70vw}
.dbs-kv{display:flex;gap:6px;align-items:center;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dbs-loading{padding:10px 14px;color:var(--dsw-alias-label-secondary);font-size:12px}
.dbs-io{display:flex;align-items:center;gap:4px}
.dbs-io input[type=number]{width:70px}
`

    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        ctxPicker = () => ctx.uiWorkspace.pickDirectory()
        const dictionaries = {
          zh: dictionary('zh'),
          en: dictionary('en'),
        }
        for (const locale of ['ja', 'es', 'fr', 'de', 'ru', 'pt']) dictionaries[locale] = dictionary('en')
        ctx.effect(() => ctx.locale.register('dbstudio', dictionaries), 'db-studio: dictionaries')
        const readLocale = () => {
          try {
            const snapshot = ctx.locale.getLocale?.()
            const id = snapshot?.active ?? snapshot?.id ?? snapshot?.locale ?? 'zh'
            activeLocale = String(id).startsWith('zh') ? 'zh' : 'en'
          } catch { activeLocale = 'zh' }
        }
        readLocale()
        ctx.effect(() => ctx.locale.subscribe(() => { readLocale(); notify() }), 'db-studio: locale')

        ctx.effect(() => {
          void loadProfiles()
          return () => {}
        }, 'db-studio: initial load')

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: 'dbstudio',
        }, StudioPage))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 5,
          label: () => tr('panel.name'),
          locale: 'dbstudio',
        }, PanelIcon))
      },
    }

    function PanelIcon() {
      return h('svg', { viewBox: '0 0 20 20', width: 18, height: 18, 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
        h('ellipse', { cx: 10, cy: 5, rx: 6, ry: 2.4 }),
        h('path', { d: 'M4 5v5c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4V5' }),
        h('path', { d: 'M4 10v5c0 1.3 2.7 2.4 6 2.4s6-1.1 6-2.4v-5' }))
    }

    function StudioPage() {
      const snapshot = usePage()
      const tab = snapshot.tabs.find(item => item.id === snapshot.activeTab) ?? null
      const currentProfile = tab ? snapshot.profiles.find(item => item.id === tab.profileId) : null

      useEffect(() => {
        if (!state.ready) void loadProfiles()
      }, [])

      const resize = useCallback((event) => {
        event.preventDefault()
        const startX = event.clientX
        const startWidth = state.chatWidth
        const move = (moveEvent) => {
          const next = Math.min(640, Math.max(280, startWidth - (moveEvent.clientX - startX)))
          state.chatWidth = next
          notify()
        }
        const up = () => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      }, [])

      return h('div', { className: 'dbs-root' },
        h('style', null, CSS),
        h('aside', { className: 'dbs-side' }, h(ConnectionTree, { page: snapshot })),
        h('section', { className: 'dbs-col dbs-work' }, h(WorkArea, { page: snapshot, tab, profile: currentProfile })),
        h('div', { className: 'dbs-grip', onMouseDown: resize, role: 'separator', 'aria-orientation': 'vertical', title: tr('chat.title') }),
        h('aside', { className: 'dbs-chat', style: { width: `${snapshot.chatWidth}px` } }, h(ChatPanel, { page: snapshot, tab, profile: currentProfile })),
        snapshot.dialog ? h(ProfileDialog, { page: snapshot, dialog: snapshot.dialog }) : null,
        snapshot.toast ? h('div', { className: 'dbs-toast' }, snapshot.toast) : null,
      )
    }

    function ConnectionTree({ page }) {
      return h(React.Fragment, null,
        h('div', { className: 'dbs-head' },
          h('div', { className: 'dbs-title' }, tr('tree.title')),
          h('button', { className: 'dbs-btn small', onClick: openNewDialog, title: tr('tree.new'), 'aria-label': tr('tree.new') }, '+'),
          h('button', { className: 'dbs-btn small ghost', onClick: () => { void refreshAll() }, title: tr('tree.refresh'), 'aria-label': tr('tree.refresh') }, '⟳'),
        ),
        h('div', { style: { padding: '6px 10px 4px' } },
          h('input', {
            className: 'dbs-input',
            placeholder: tr('tree.search'),
            value: page.search,
            onChange: (event) => { state.search = event.target.value; notify() },
          }),
        ),
        h('div', { className: 'dbs-scroll', style: { flex: '1 1 auto', paddingBottom: '10px' } },
          page.loading && page.profiles.length === 0 ? h('div', { className: 'dbs-loading' }, tr('tree.loading')) : null,
          page.error ? h('div', { className: 'dbs-loading', style: { color: 'var(--dsw-alias-state-error-primary)' } }, page.error) : null,
          !page.loading && page.profiles.length === 0
            ? h('div', { className: 'dbs-loading' },
              h('div', { style: { lineHeight: 1.7, marginBottom: '10px' } }, tr('tree.empty')),
              h('button', { className: 'dbs-btn primary', onClick: openNewDialog }, `+ ${tr('tree.new')}`))
            : null,
          page.profiles.map(profile => h(ConnectionNode, { key: profile.id, profile, page })),
        ),
      )
    }

    function ConnectionNode({ profile, page }) {
      const connection = page.connections[profile.id]
      const expanded = Boolean(page.expanded[profile.id])
      const status = connection?.status ?? 'idle'
      const toggle = () => {
        state.expanded[profile.id] = !expanded
        notify()
        if (!expanded) void loadConnection(profile.id, status === 'error')
      }
      const lower = page.search.trim().toLowerCase()
      return h('div', null,
        h('div', {
          className: `dbs-conn${expanded ? ' active' : ''}`,
          onClick: toggle,
        },
          h('span', { className: 'dbs-caret' }, expanded ? '▾' : '▸'),
          h('span', { className: `dbs-dot${status === 'ready' ? ' ok' : (status === 'error' ? ' err' : '')}` }),
          h('span', { className: 'dbs-name', title: `${profile.host || profile.file || ''}` }, profile.name),
          h('span', { className: 'dbs-badge' }, engineLabel(profile.engine)),
          h('span', { className: 'dbs-actions' },
            h('button', { className: 'dbs-btn small ghost', title: tr('tree.edit'), onClick: (event) => { event.stopPropagation(); state.dialog = { mode: 'edit', draft: { ...profile }, testing: false, message: '' }; notify() } }, '✎'),
          ),
        ),
        expanded
          ? h('div', null,
            status === 'loading' ? h('div', { className: 'dbs-loading' }, tr('tree.loading')) : null,
            status === 'error'
              ? h('div', { className: 'dbs-loading', style: { color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' } },
                h('div', null, connection?.error),
                h('button', { className: 'dbs-btn small', style: { marginTop: '6px' }, onClick: () => { void loadConnection(profile.id, true) } }, tr('common.retry')))
              : null,
            (connection?.schemas ?? []).map(schema => h(SchemaNode, { key: `${profile.id}:${schema.name}`, profile, schema, page, filter: lower })),
          )
          : null,
      )
    }

    function SchemaNode({ profile, schema, page, filter }) {
      const connection = page.connections[profile.id]
      const expanded = connection?.expandedSchemas?.[schema.name] !== false
      const tables = (schema.tables ?? []).filter(table => !filter || table.name.toLowerCase().includes(filter) || String(table.comment ?? '').toLowerCase().includes(filter))
      return h('div', null,
        h('div', {
          className: 'dbs-row',
          style: { paddingLeft: '16px', fontWeight: 600 },
          onClick: () => {
            connection.expandedSchemas[schema.name] = !expanded
            notify()
            if (!expanded && !schema.tables) void loadTables(profile.id, schema.name)
          },
        },
          h('span', { className: 'dbs-caret' }, expanded ? '▾' : '▸'),
          h('span', { className: 'dbs-name' }, schema.name),
        ),
        expanded
          ? (schema.loading
            ? h('div', { className: 'dbs-loading' }, tr('tree.loading'))
            : (schema.error
              ? h('div', { className: 'dbs-loading', style: { paddingLeft: '34px', color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' } },
                h('div', null, schema.error),
                h('button', { className: 'dbs-btn small', style: { marginTop: '4px' }, onClick: () => { void loadTables(profile.id, schema.name, true) } }, tr('common.retry')))
              : (tables.length === 0
                ? h('div', { className: 'dbs-loading', style: { paddingLeft: '34px' } }, tr('tree.noTables'))
                : tables.map(table => h(TableRow, { key: `${schema.name}:${table.name}`, profile, schema: schema.name, table, page })))))
          : null,
      )
    }

    function TableRow({ profile, schema, table, page }) {
      const tab = page.tabs.find(item => item.id === page.activeTab)
      const inTab = tab && tab.profileId === profile.id && tab.schema === schema && tab.table === table.name
      const inContext = page.mentions.some(item => item.name === table.name && item.schema === schema)
      return h('div', {
        className: `dbs-row${inTab || inContext ? ' selected' : ''}`,
        title: `${table.comment || table.name}${inContext ? `\n${tr('chat.inContext')}` : ''}`,
        onClick: () => {
          state.mentions = inContext
            ? state.mentions.filter(item => !(item.name === table.name && item.schema === schema))
            : [...state.mentions, { schema, name: table.name }]
          notify()
        },
        onDoubleClick: () => openTableData(profile.id, schema, table.name),
      },
        h('span', { className: 'dbs-dot', style: { background: table.kind === 'view' ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)' } }),
        h('span', { className: 'dbs-name' }, table.name),
        h('span', { className: 'dbs-actions' },
          h('button', { className: 'dbs-btn small ghost', title: tr('tree.query'), onClick: (event) => { event.stopPropagation(); openTableData(profile.id, schema, table.name) } }, '▶'),
          h('button', { className: 'dbs-btn small ghost', title: tr('tree.structure'), onClick: (event) => { event.stopPropagation(); openTableStructure(profile.id, schema, table.name) } }, '≡'),
        ),
      )
    }

    function WorkArea({ page, tab, profile }) {
      return h('div', { className: 'dbs-col', style: { height: '100%' } },
        h('div', { className: 'dbs-tabs' },
          page.tabs.map(item => h('div', {
            key: item.id,
            className: `dbs-tab${item.id === page.activeTab ? ' active' : ''}`,
            onClick: () => { state.activeTab = item.id; notify() },
            title: tabTitle(item),
          },
            h('span', { className: 'label' }, `${item.kind === 'query' ? '⌘ ' : (item.kind === 'data' ? '▦ ' : '≡ ')}${tabTitle(item)}`),
            h('button', { className: 'close', onClick: (event) => { event.stopPropagation(); closeTab(item.id) }, title: tr('tab.close') }, '×'),
          )),
          h('button', {
            className: 'dbs-btn small ghost',
            title: tr('tab.new'),
            onClick: () => {
              const profileId = profile?.id ?? tab?.profileId ?? page.profiles[0]?.id
              if (!profileId) { toast(tr('tree.empty')); return }
              openTab({ kind: 'query', profileId, sql: '', title: '' })
            },
          }, '+'),
        ),
        tab
          ? (tab.kind === 'structure' ? h(StructureView, { tab, profile }) : h(QueryView, { tab, profile }))
          : h('div', { className: 'dbs-empty' },
            h('div', { style: { fontSize: '14px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, tr('tab.welcome')),
            h('div', null, tr('tab.welcomeHint'))),
        h(StatusBar, { tab }),
      )
    }

    function QueryView({ tab, profile }) {
      const editorRef = useRef(null)
      const highlightRef = useRef(null)
      useEffect(() => {
        if (editorRef.current && highlightRef.current) {
          highlightRef.current.scrollTop = editorRef.current.scrollTop
          highlightRef.current.scrollLeft = editorRef.current.scrollLeft
        }
      }, [tab.sql])
      const onKeyDown = (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault()
          void runQuery(tab.id)
        }
        if (event.key === 'Tab' && !event.shiftKey) {
          event.preventDefault()
          const target = event.target
          const start = target.selectionStart
          const value = `${tab.sql.slice(0, start)}  ${tab.sql.slice(target.selectionEnd)}`
          patchTab(tab.id, { sql: value })
          requestAnimationFrame(() => { target.selectionStart = target.selectionEnd = start + 2 })
        }
      }
      return h('div', { className: 'dbs-col', style: { flex: '1 1 auto', minHeight: 0 } },
        h('div', { className: 'dbs-toolbar' },
          h('button', { className: 'dbs-btn primary', disabled: tab.running, onClick: () => { void runQuery(tab.id) } }, tab.running ? '…' : `▶ ${tr('editor.run')}`),
          h('div', { className: 'dbs-io' },
            h('span', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' } }, tr('editor.maxRows')),
            h('input', {
              className: 'dbs-input',
              type: 'number',
              value: tab.limit,
              min: 1,
              max: 50000,
              onChange: (event) => patchTab(tab.id, { limit: Math.max(1, Math.min(50000, Number(event.target.value) || 200)) }),
            }),
          ),
          h('div', { style: { flex: '1 1 auto' } }),
          tab.table
            ? h('button', {
              className: 'dbs-btn small ghost',
              title: tr('editor.openStructure'),
              onClick: () => openTableStructure(tab.profileId, tab.schema, tab.table),
            }, `≡ ${tr('tree.structure')}`)
            : null,
          h('button', {
            className: 'dbs-btn small ghost',
            'aria-pressed': tab.showComments === false ? 'false' : 'true',
            style: tab.showComments === false ? { opacity: 0.55 } : undefined,
            title: tr('editor.commentsHint'),
            onClick: () => patchTab(tab.id, { showComments: tab.showComments === false }),
          }, tr('editor.comments')),
          h('span', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' } }, `${profile ? profile.name : ''}${profile?.engine === 'excel' ? '' : (profile?.database ? ` / ${profile.database}` : '')}`),
          h('button', { className: 'dbs-btn small ghost', disabled: !tab.rows, onClick: () => { void copyWithToast(toCsv(tab)) } }, tr('editor.copy')),
          h('button', { className: 'dbs-btn small ghost', disabled: !tab.rows, onClick: () => downloadCsv(tab) }, tr('editor.export')),
          h('button', { className: 'dbs-btn small ghost', onClick: () => patchTab(tab.id, { sql: '' }) }, tr('editor.clear')),
        ),
        h('div', { className: 'dbs-editor' },
          h('pre', { className: 'dbs-hl', ref: highlightRef, 'aria-hidden': true },
            h(Highlighted, { text: `${tab.sql}\n` }),
          ),
          h('textarea', {
            className: 'dbs-ta',
            ref: editorRef,
            spellCheck: false,
            placeholder: tr('editor.placeholder'),
            value: tab.sql,
            onChange: (event) => patchTab(tab.id, { sql: event.target.value }),
            onKeyDown,
            onScroll: (event) => {
              if (!highlightRef.current) return
              highlightRef.current.scrollTop = event.target.scrollTop
              highlightRef.current.scrollLeft = event.target.scrollLeft
            },
          }),
        ),
        h(ResultGrid, { tab }),
      )
    }

    function StructureView({ tab, profile }) {
      const detail = tab.detail
      return h('div', { className: 'dbs-col', style: { flex: '1 1 auto', minHeight: 0 } },
        h('div', { className: 'dbs-toolbar' },
          h('span', { style: { fontWeight: 600 } }, `${tab.schema ? `${tab.schema}.` : ''}${tab.table}`),
          detail?.comment ? h('span', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' } }, `· ${detail.comment}`) : null,
          h('span', { style: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)' } }, profile ? profile.name : ''),
          h('div', { style: { flex: '1 1 auto' } }),
          h('button', { className: 'dbs-btn small ghost', onClick: () => { void loadStructure(tab.id) } }, tr('tree.refresh')),
        ),
        h('div', { className: 'dbs-grid' },
          !detail && !tab.error ? h('div', { className: 'dbs-loading' }, tr('tree.loading')) : null,
          tab.error ? h('div', { className: 'dbs-loading', style: { color: 'var(--dsw-alias-state-error-primary)' } }, tab.error) : null,
          detail ? h('div', { style: { padding: '10px 12px' } },
            h('div', { style: { fontWeight: 600, marginBottom: 6 } }, `${tr('structure.columns')} (${detail.columns?.length ?? 0})`),
            h('table', { className: 'dbs-table' },
              h('thead', null, h('tr', null,
                h('th', null, tr('structure.name')),
                h('th', null, tr('structure.type')),
                h('th', null, tr('structure.nullable')),
                h('th', null, tr('structure.default')),
                h('th', null, tr('structure.key')),
                h('th', null, tr('structure.comment')),
              )),
              h('tbody', null, (detail.columns ?? []).map((column, index) => h('tr', { key: index },
                h('td', null, column.name),
                h('td', null, column.type),
                h('td', null, column.nullable ? '✓' : ''),
                h('td', null, column.default === null || column.default === undefined ? '' : String(column.default)),
                h('td', null, column.key ?? ''),
                h('td', { title: column.comment ?? '' }, column.comment || '—'),
              ))),
            ),
            (detail.indexes ?? []).length > 0
              ? h('div', { style: { marginTop: 14 } },
                h('div', { style: { fontWeight: 600, marginBottom: 6 } }, tr('structure.indexes')),
                h('table', { className: 'dbs-table' },
                  h('thead', null, h('tr', null, h('th', null, tr('structure.name')), h('th', null, tr('structure.definition')))),
                  h('tbody', null, detail.indexes.map((index, position) => h('tr', { key: position },
                    h('td', null, index.name),
                    h('td', null, index.definition ?? (index.columns ?? []).join(', ')),
                  ))),
                ),
              )
              : null,
          ) : null,
        ),
      )
    }

    function ResultGrid({ tab }) {
      const cap = tab.renderCap ?? MAX_RENDER_ROWS
      const table = useMemo(() => {
        if (!tab.columns || !tab.rows || tab.rows.length === 0) return null
        let rows = tab.rows
        if (tab.sort && tab.sort.index >= 0) {
          const direction = tab.sort.dir === 'desc' ? -1 : 1
          rows = [...rows].sort((left, right) => compareCells(left[tab.sort.index], right[tab.sort.index]) * direction)
        }
        rows = rows.slice(0, cap)
        return h('table', { className: 'dbs-table' },
          h('thead', null, h('tr', null, tab.columns.map((column, index) => {
            const comment = tab.comments?.[column.name]
            return h('th', {
              key: index,
              className: 'sortable',
              onClick: () => {
                const current = tab.sort
                const dir = current && current.index === index && current.dir === 'asc' ? 'desc' : 'asc'
                patchTab(tab.id, { sort: { index, dir } })
              },
              title: `${column.name} · ${column.type}${comment ? `\n${comment}` : ''}\n${tr('result.sortHint')}`,
            },
              h('span', { className: 'dbs-th-line' },
                column.name,
                h('span', { className: 't' }, column.type),
                tab.sort && tab.sort.index === index ? h('span', { className: 'sort' }, tab.sort.dir === 'desc' ? '▼' : '▲') : null,
              ),
              comment && tab.showComments !== false
                ? h('span', { className: 'dbs-th-comment' }, comment)
                : null,
            )
          }))),
          h('tbody', null, rows.map((row, rowIndex) => h('tr', { key: rowIndex },
            row.map((cell, cellIndex) => {
              const numeric = typeof cell === 'number'
              return h('td', {
                key: cellIndex,
                className: `${numeric ? 'n' : ''}${cell === null ? ' null' : ''}`,
                title: cell === null ? '' : String(cell),
              }, cell === null ? tr('result.null') : (typeof cell === 'object' ? JSON.stringify(cell) : String(cell)))
            }),
          ))),
        )
      }, [tab.columns, tab.rows, tab.sort, tab.comments, tab.showComments, cap, tab.id])

      if (tab.error) {
        return h('div', { className: 'dbs-empty', style: { color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap', textAlign: 'left', alignItems: 'flex-start' } },
          h('div', { style: { fontWeight: 600 } }, tr('common.error')),
          h('div', null, tab.error),
        )
      }
      if (!table) {
        return h('div', { className: 'dbs-empty' }, h('div', null, tab.running ? tr('tree.loading') : tr('result.empty')))
      }
      return h('div', { className: 'dbs-col', style: { flex: '1 1 auto', minHeight: 0 } },
        h('div', { className: 'dbs-grid' }, table),
        tab.rows.length > cap
          ? h('div', { className: 'dbs-status' },
            h('span', null, tr('result.showAll', { n: cap })),
            h('button', {
              className: 'dbs-btn small',
              onClick: () => patchTab(tab.id, { renderCap: Math.min(tab.rows.length, cap + 300) }),
            }, tr('result.moreRows')))
          : null,
      )
    }

    function compareCells(left, right) {
      if (left === null || left === undefined) return right === null || right === undefined ? 0 : 1
      if (right === null || right === undefined) return -1
      const leftNumber = Number(left)
      const rightNumber = Number(right)
      const numeric = String(left).trim() !== '' && String(right).trim() !== '' && Number.isFinite(leftNumber) && Number.isFinite(rightNumber)
      if (numeric) return leftNumber - rightNumber
      return String(left).localeCompare(String(right), undefined, { numeric: true })
    }

    function StatusBar({ tab }) {
      if (!tab) return h('div', { className: 'dbs-status' }, tr('common.readOnly'))
      return h('div', { className: 'dbs-status' },
        tab.error ? h('span', { className: 'err' }, tab.error) : null,
        !tab.error && tab.columns ? h('span', { className: 'ok' }, `${tab.rowCount} ${tr('result.rows')} · ${tab.durationMs} ${tr('result.ms')}`) : null,
        tab.truncated ? h('span', null, tr('result.truncated')) : null,
        h('div', { style: { flex: '1 1 auto' } }),
        tab.columns
          ? h('span', { title: tab.readOnlySession ? tr('status.sessionReadOnlyHint') : tr('status.statementOnlyHint') },
            tab.readOnlySession ? tr('status.sessionReadOnly') : tr('status.statementOnly'))
          : null,
        h('span', null, tr('common.readOnly')),
      )
    }

    function ChatPanel({ page, tab, profile }) {
      const chat = page.chat
      const bodyRef = useRef(null)
      const inputRef = useRef(null)
      const contexts = contextTablesFor(tab, page)
      useEffect(() => {
        if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight
      }, [chat.messages.length, chat.busy])

      const onDraft = (event) => {
        const value = event.target.value
        state.chat.draft = value
        const caret = event.target.selectionStart ?? value.length
        const before = value.slice(0, caret)
        const match = /@([^\s@]*)$/.exec(before)
        state.chat.showMentions = Boolean(match)
        state.chat.mentionQuery = match ? match[1] : ''
        state.chat.mentionIndex = 0
        notify()
        if (match && !state.chat.loadingTables) {
          state.chat.loadingTables = true
          notify()
          void ensureTablesLoaded(tab?.profileId ?? state.profiles[0]?.id)
            .finally(() => { state.chat.loadingTables = false; notify() })
        }
      }

      const onKeyDown = (event) => {
        if (chat.showMentions) {
          if (event.key === 'Escape') {
            state.chat.showMentions = false
            notify()
            return
          }
          if (candidates.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault()
            const delta = event.key === 'ArrowDown' ? 1 : -1
            state.chat.mentionIndex = (chat.mentionIndex + delta + candidates.length) % candidates.length
            notify()
            return
          }
          if (candidates.length > 0 && (event.key === 'Enter' || event.key === 'Tab')) {
            event.preventDefault()
            pickMention(candidates[Math.min(chat.mentionIndex, candidates.length - 1)])
            return
          }
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault()
          void sendChat()
        }
      }

      const pickMention = (table) => {
        const value = state.chat.draft
        const caret = inputRef.current?.selectionStart ?? value.length
        const before = value.slice(0, caret).replace(/@([^\s@]*)$/, `@${table.name} `)
        state.chat.draft = `${before}${value.slice(caret)}`
        if (!state.mentions.some(item => item.name === table.name && item.schema === table.schema)) {
          state.mentions = [...state.mentions, { schema: table.schema, name: table.name }]
        }
        state.chat.showMentions = false
        notify()
        requestAnimationFrame(() => inputRef.current?.focus())
      }

      const pickerId = tab?.profileId ?? state.profiles[0]?.id
      const availableTables = pickerId ? allTables(pickerId) : []
      const candidates = useMemo(() => {
        if (!chat.showMentions) return []
        const query = chat.mentionQuery.toLowerCase()
        return availableTables.filter(table => !query || table.name.toLowerCase().includes(query)).slice(0, 40)
      }, [chat.showMentions, chat.mentionQuery, pickerId, page.connections])

      return h(React.Fragment, null,
        h('div', { className: 'dbs-head' },
          h('div', { className: 'dbs-title' }, tr('chat.title')),
          h('span', { className: 'dbs-badge', title: page.model ? `${page.model.provider}/${page.model.model}` : tr('chat.noModel') },
            page.model ? String(page.model.model).slice(0, 18) : tr('chat.noModel')),
          h('button', {
            className: 'dbs-btn small ghost',
            onClick: () => { state.chat.messages = []; state.chat.error = ''; notify() },
            title: tr('chat.clear'),
          }, '⌫'),
        ),
        h('div', { style: { padding: '6px 10px', borderBottom: '1px solid var(--dsw-alias-border-l1)' } },
          h('div', { className: 'dbs-chips' },
            contexts.length === 0
              ? h('span', { className: 'dbs-chip' }, tr('chat.noContext'))
              : contexts.map(context => h('span', { key: `${context.schema}:${context.name}`, className: 'dbs-chip' },
                `${context.schema ? `${context.schema}.` : ''}${context.name}`,
                context.fromTab
                  ? null
                  : h('button', {
                    title: tr('chat.removeContext'),
                    onClick: () => {
                      state.mentions = state.mentions.filter(item => !(item.name === context.name && item.schema === context.schema))
                      notify()
                    },
                  }, '×'),
              )),
          ),
        ),
        h('div', { className: 'dbs-chat-body', ref: bodyRef },
          chat.messages.length === 0
            ? h('div', { className: 'dbs-empty', style: { height: 'auto', padding: '20px 4px' } }, h('div', null, tr('chat.welcome')))
            : chat.messages.map(message => h(ChatMessage, { key: message.id, message })),
          chat.busy ? h('div', { className: 'dbs-msg assistant' }, h('div', { className: 'who' }, tr('chat.thinking'))) : null,
          chat.error ? h('div', { className: 'dbs-msg' }, h('div', { style: { color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' } }, chat.error)) : null,
        ),
        h('div', { className: 'dbs-chat-in' },
          chat.showMentions && candidates.length > 0
            ? h('div', { className: 'dbs-mentions' }, candidates.map((candidate, index) => h('div', {
              key: `${candidate.schema}:${candidate.name}`,
              className: `item${index === (chat.mentionIndex ?? 0) ? ' active' : ''}`,
              onMouseDown: (event) => { event.preventDefault(); pickMention(candidate) },
            },
              h('span', null, candidate.name),
              h('span', { className: 's' }, candidate.schema),
            )))
            : null,
          chat.showMentions && candidates.length === 0
            ? h('div', { className: 'dbs-mentions' }, h('div', { className: 'item' },
              chat.loadingTables ? tr('chat.loadingTables') : (availableTables.length === 0 ? tr('chat.noTables') : tr('chat.mentionEmpty'))))
            : null,
          h('textarea', {
            ref: inputRef,
            value: chat.draft,
            placeholder: page.model ? tr('chat.placeholder') : tr('chat.noModelPlaceholder'),
            onChange: onDraft,
            onKeyDown,
          }),
          h('div', { className: 'dbs-actions-row' },
            h('div', { style: { flex: '1 1 auto', fontSize: 11, color: page.model ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-state-warn-primary)' } },
              page.model
                ? (profile ? `${profile.name}${tab?.table ? ` · ${tab.table}` : ''}` : '')
                : tr('chat.noModelHint')),
            chat.busy
              ? h('button', { className: 'dbs-btn', onClick: stopChat }, tr('chat.stop'))
              : h('button', { className: 'dbs-btn primary', disabled: !chat.draft.trim() || !page.model, onClick: () => { void sendChat() } }, tr('chat.send')),
          ),
        ),
      )
    }

    function contextTablesFor(tab, page) {
      const tables = []
      if (tab && tab.table) tables.push({ schema: tab.schema, name: tab.table, fromTab: true })
      for (const mention of page.mentions) {
        if (!tables.some(item => item.name === mention.name && item.schema === mention.schema)) tables.push({ ...mention, fromTab: false })
      }
      return tables
    }

    function ChatMessage({ message }) {
      if (message.role === 'user') {
        return h('div', { className: 'dbs-msg user' },
          h('div', { className: 'who' }, 'You'),
          h('div', { className: 'bubble' }, message.text),
        )
      }
      const parts = splitCode(message.text)
      return h('div', { className: 'dbs-msg assistant' },
        h('div', { className: 'who' }, tr('chat.title')),
        h('div', { className: 'bubble' }, parts.map((part, index) => (part.type === 'code'
          ? h('div', { className: 'dbs-code', key: index },
            h('pre', null, part.text),
            h('div', { className: 'bar' },
              h('button', { className: 'dbs-btn small', onClick: () => { void copyWithToast(part.text) } }, tr('chat.copy')),
              h('button', { className: 'dbs-btn small', onClick: () => insertSql(part.text) }, tr('chat.insert')),
              h('button', { className: 'dbs-btn small primary', onClick: () => { insertSql(part.text); const current = activeTab(); if (current) void runQuery(current.id) } }, tr('chat.run')),
            ),
          )
          : h('span', { key: index }, part.text)))),
      )
    }

    function splitCode(text) {
      const parts = []
      const pattern = /```([a-zA-Z]*)\n([\s\S]*?)```/g
      let last = 0
      let match
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) parts.push({ type: 'text', text: text.slice(last, match.index) })
        parts.push({ type: 'code', text: match[2].trim(), language: match[1] })
        last = match.index + match[0].length
      }
      if (last < text.length) parts.push({ type: 'text', text: text.slice(last) })
      if (parts.length === 0) parts.push({ type: 'text', text })
      return parts
    }

    function ProfileDialog({ page, dialog }) {
      const [draft, setDraft] = useState(dialog.draft)
      const [password, setPassword] = useState('')
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState({ text: '', tone: '' })
      const [files, setFiles] = useState([])
      const isExcel = draft.engine === 'excel'
      const close = () => { state.dialog = null; notify() }
      const patch = (values) => setDraft(current => ({ ...current, ...values }))

      const pickDirectory = async () => {
        try {
          const picked = await (ctxPicker?.())
          if (!picked) return
          const data = await api('files', { dir: picked })
          setFiles(data.files ?? [])
          if ((data.files ?? []).length === 0) setNote({ text: tr('form.noFiles'), tone: 'err' })
          else setNote({ text: '', tone: '' })
        } catch (error) {
          setNote({ text: error.message, tone: 'err' })
        }
      }

      const save = async () => {
        setBusy(true)
        setNote({ text: '', tone: '' })
        try {
          const payload = { ...draft }
          if (isExcel) { payload.host = ''; payload.port = 0; payload.user = '' }
          await api('profile/save', { profile: payload, password: password || undefined })
          close()
          await loadProfiles()
          toast(tr('form.saved'))
        } catch (error) {
          setNote({ text: error.message, tone: 'err' })
        } finally {
          setBusy(false)
        }
      }

      const test = async () => {
        setBusy(true)
        setNote({ text: tr('form.testing'), tone: '' })
        try {
          const data = await api('profile/test', { profile: draft, password })
          const server = data.info?.server ?? ''
          setNote({ text: `${tr('form.ok')}${server ? ` · ${server}` : ''}`, tone: 'ok' })
        } catch (error) {
          setNote({ text: `${tr('form.failed')}：${error.message}`, tone: 'err' })
        } finally {
          setBusy(false)
        }
      }

      const remove = async () => {
        if (!draft.id) return
        if (!window.confirm(tr('common.confirmDelete', { name: draft.name }))) return
        try {
          await api('profile/delete', { id: draft.id })
          close()
          await loadProfiles()
        } catch (error) {
          setNote({ text: error.message, tone: 'err' })
        }
      }

      const field = (label, control) => h('div', { className: 'dbs-field' },
        h('label', null, label),
        control,
      )

      const engineSelect = h('select', {
        className: 'dbs-input',
        value: draft.engine,
        onChange: (event) => {
          const engine = event.target.value
          const ports = { postgres: 5432, kingbase: 54321, mysql: 3306, dm: 5236, excel: 0 }
          patch({ engine, port: ports[engine] ?? draft.port })
        },
      }, ['postgres', 'kingbase', 'mysql', 'dm', 'excel'].map(engine => h('option', { key: engine, value: engine }, engineLabel(engine))))

      const engineHint = isExcel
        ? tr('form.hintExcel')
        : tr('form.hintServer', { port: draft.port || '' })

      return h('div', {
        className: 'dbs-dialog-mask',
        onMouseDown: (event) => { if (event.target === event.currentTarget) close() },
        onKeyDown: (event) => { if (event.key === 'Escape') { event.stopPropagation(); close() } },
      },
        h('div', { className: 'dbs-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': dialog.mode === 'new' ? tr('form.newTitle') : tr('form.editTitle') },
          h('div', { className: 'hd' },
            h('span', { className: 'dbs-dialog-title' }, dialog.mode === 'new' ? tr('form.newTitle') : tr('form.editTitle')),
            h('button', { className: 'dbs-iconbtn', onClick: close, 'aria-label': tr('form.cancel'), title: tr('form.cancel') }, '×'),
          ),
          h('div', { className: 'bd' },
            h('div', { className: 'dbs-form' },
              h('div', { className: 'dbs-section' }, tr('form.sectionConn')),
              h('div', { className: 'dbs-frow c-2-1' },
                field(tr('form.name'), h('input', {
                  className: 'dbs-input',
                  autoFocus: true,
                  value: draft.name ?? '',
                  onChange: (event) => patch({ name: event.target.value }),
                  placeholder: 'local-pg',
                })),
                field(tr('form.engine'), engineSelect),
              ),
              h('div', { className: 'dbs-hint' }, engineHint),

              isExcel
                ? h(React.Fragment, null,
                  h('div', { className: 'dbs-section' }, tr('form.sectionFile')),
                  h('div', { className: 'dbs-frow c-1-a' },
                    field(tr('form.file'), h('input', {
                      className: 'dbs-input',
                      value: draft.file ?? '',
                      onChange: (event) => patch({ file: event.target.value }),
                      placeholder: 'C:\\data\\sheet.xlsx',
                    })),
                    h('button', { className: 'dbs-btn', style: { alignSelf: 'end' }, onClick: () => { void pickDirectory() } }, tr('form.browse')),
                  ),
                  files.length > 0
                    ? h('div', { className: 'dbs-field' },
                      h('label', null, tr('form.files')),
                      h('div', { className: 'dbs-filelist' }, files.map(file => h('button', {
                        key: file.path,
                        className: draft.file === file.path ? 'on' : '',
                        onClick: () => patch({ file: file.path }),
                      }, file.name))),
                    )
                    : null,
                )
                : h(React.Fragment, null,
                  h('div', { className: 'dbs-section' }, tr('form.sectionServer')),
                  h('div', { className: 'dbs-frow c-2-1' },
                    field(tr('form.host'), h('input', {
                      className: 'dbs-input',
                      value: draft.host ?? '',
                      onChange: (event) => patch({ host: event.target.value }),
                      placeholder: '127.0.0.1',
                    })),
                    field(tr('form.port'), h('input', {
                      className: 'dbs-input',
                      type: 'number',
                      value: draft.port ?? 0,
                      onChange: (event) => patch({ port: Number(event.target.value) }),
                    })),
                  ),
                  h('div', { className: 'dbs-frow c2' },
                    field(tr('form.user'), h('input', {
                      className: 'dbs-input',
                      value: draft.user ?? '',
                      onChange: (event) => patch({ user: event.target.value }),
                    })),
                    field(tr('form.password'), h('input', {
                      className: 'dbs-input',
                      type: 'password',
                      value: password,
                      placeholder: dialog.mode === 'edit' ? tr('form.passwordKeep') : '',
                      onChange: (event) => setPassword(event.target.value),
                    })),
                  ),
                  h('div', { className: 'dbs-section' }, tr('form.sectionDatabase')),
                  h('div', { className: 'dbs-frow c2' },
                    field(tr('form.database'), h('input', {
                      className: 'dbs-input',
                      value: draft.database ?? '',
                      onChange: (event) => patch({ database: event.target.value }),
                    })),
                    field(tr('form.schema'), h('input', {
                      className: 'dbs-input',
                      value: draft.schema ?? '',
                      onChange: (event) => patch({ schema: event.target.value }),
                    })),
                  ),
                  h('label', { className: 'dbs-check' },
                    h('input', { type: 'checkbox', checked: Boolean(draft.ssl), onChange: (event) => patch({ ssl: event.target.checked }) }),
                    tr('form.ssl'),
                  ),
                ),

              note.text ? h('div', { className: `dbs-note ${note.tone}` }, note.text) : null,
            ),
          ),
          h('div', { className: 'ft' },
            draft.id
              ? h('button', { className: 'dbs-btn danger', onClick: () => { void remove() } }, tr('common.delete'))
              : h('span', null, tr('form.readOnlyNote')),
            h('div', { style: { flex: '1 1 auto' } }),
            h('button', { className: 'dbs-btn', disabled: busy, onClick: () => { void test() } }, busy ? tr('form.testing') : tr('form.test')),
            h('button', { className: 'dbs-btn', onClick: close }, tr('form.cancel')),
            h('button', { className: 'dbs-btn primary', disabled: busy, onClick: () => { void save() } }, tr('form.save')),
          ),
        ),
      )
    }

    function toCsv(tab) {
      const escape = value => {
        if (value === null || value === undefined) return ''
        const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
        return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
      }
      const header = (tab.columns ?? []).map(column => escape(column.name)).join(',')
      const body = (tab.rows ?? []).map(row => row.map(escape).join(',')).join('\n')
      return `${header}\n${body}`
    }

    function downloadCsv(tab) {
      const blob = new Blob([`\ufeff${toCsv(tab)}`], { type: 'text/csv;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${tab.table || tab.title || 'query'}.csv`
      anchor.click()
      URL.revokeObjectURL(url)
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text)
        return true
      } catch {
        return false
      }
    }

    async function copyWithToast(text) {
      toast(tr((await copyText(text)) ? 'common.copied' : 'common.copyFailed'))
    }
  },
})
