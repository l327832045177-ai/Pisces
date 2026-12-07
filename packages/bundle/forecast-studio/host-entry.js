import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

import { Store } from './lib/store.js'
import { run, convertToPdf, htmlToPdf, pythonPath } from './lib/py.js'
import { fillFromText, stripUnits } from './lib/nl.js'
import { SpecAuthor, extractJson } from './lib/ai.js'
import { revise } from './lib/coedit.js'
import { runDbAgent } from './lib/dbagent.js'
import {
  PLAN_SYSTEM, FILL_SYSTEM, FEEDBACK_SYSTEM, REVIEW_SYSTEM,
  planPrompt, fillPrompt, feedbackPrompt, reviewPrompt, parseModelJson,
  buildNamedValues,
} from './lib/produce.js'
import {
  emptyBindings, isConfigurable, isConfigured, countConfigured,
  pruneBindings, migrateBindings, rebindOrphans, compileMemory, fieldKeysOf,
  rowCellsText, tableHeaderCells, BINDING_SYSTEM,
} from './lib/bindings.js'
import {
  inferTemplateNaming, effectiveFileNamePattern, resolveDraftFileBaseName,
  sanitizeOutputBaseName, formatReleaseAt, templateDefaultReleaseHour,
} from './lib/filename.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RAW_PY = path.join(HERE, 'py')
const VENDOR = path.join(HERE, 'vendor')

/** 当插件位于 Electron app.asar 内时，外部 python.exe 无法直接打开 .asar 内的脚本，启动时同步到真实磁盘目录。 */
function materializePyDir(srcDir, dataRoot) {
  if (!srcDir.includes('.asar')) return srcDir
  const dstDir = path.join(dataRoot, 'runtime-py')
  fs.mkdirSync(dstDir, { recursive: true })
  for (const name of fs.readdirSync(srcDir)) {
    if (!name.endsWith('.py')) continue
    const content = fs.readFileSync(path.join(srcDir, name))
    const target = path.join(dstDir, name)
    let same = false
    try {
      same = fs.existsSync(target) && fs.readFileSync(target).equals(content)
    } catch {}
    if (!same) fs.writeFileSync(target, content)
  }
  return dstDir
}
const PREFIX = '/dsh-forecast-studio/api'
const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
}

export const inject = ['webServer', 'tools']

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function fail(message, status = 400) {
  return json({ ok: false, error: message }, status)
}

async function body(request) {
  const text = await request.text()
  if (!text) return {}
  return JSON.parse(text)
}

function writeB64(base64, target) {
  const clean = String(base64).replace(/^data:[^;]+;base64,/, '')
  fs.writeFileSync(target, Buffer.from(clean, 'base64'))
  return target
}

export function apply(ctx, config = {}) {
  const root = config.dataDir
    || (process.env.DSH_HOME
      ? path.join(process.env.DSH_HOME, 'forecast-studio')
      : path.join(os.homedir(), '.dsh-forecast-studio'))
  const store = new Store(root)
  const PY = materializePyDir(RAW_PY, root)
  const tmpRoot = path.join(root, 'tmp')
  fs.mkdirSync(tmpRoot, { recursive: true })
  const opts = { python: config.pythonPath }

  const serve = (abs, asAttachment = false) => {
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return fail('文件不存在', 404)
    const data = fs.readFileSync(abs)
    const headers = {
      'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    }
    if (asAttachment) {
      const fn = path.basename(abs)
      headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(fn)}`
    }
    return new Response(data, { headers })
  }

  /**
   * 产出模板母版：
   * - 原生 OpenXML 模板（tpl.spec.oxml）：直接在 source.docx 的 XML 上原地将槽位替换为下划线，零外部依赖、零重排失真；
   * - 历史旧模板：走旧版兼容渲染链。
   */
  const buildMaster = async (tpl, job) => {
    const specBefore = JSON.parse(JSON.stringify(tpl.spec))
    ensureIds(tpl.spec)
    const assetDir = path.join(root, 'assets', tpl.id)
    const dir = path.join(assetDir, 'master')
    fs.mkdirSync(dir, { recursive: true })
    const specPath = path.join(dir, 'spec.json')
    const docx = path.join(dir, 'master.docx')
    const sourceDocx = path.join(assetDir, 'source.docx')

    if (tpl.spec && tpl.spec.oxml && fs.existsSync(sourceDocx)) {
      if (job) pushStep(job, '在原版 Word 结构上原地生成下划线母版')
      fs.writeFileSync(specPath, JSON.stringify(tpl.spec, null, 1), 'utf8')
      await run(path.join(PY, 'oxml_engine.py'), ['master', sourceDocx, specPath, docx], opts)
      if (job) finishStep(job, '母版已生成（100% 保留原版字体、表格、空列与间距）')
      try {
        const b0 = readBindings(tpl.id)
        const migrated = migrateBindings(specBefore, tpl.spec, b0)
        writeBindings(tpl, rebindOrphans(tpl.spec, migrated))
      } catch {}
      tpl.master = {
        docx: 'master/master.docx', pdf: null, pages: [], oxml: true,
        builtAt: new Date().toISOString(), align: 0,
      }
      store.saveTemplate(tpl)
      return tpl.master
    }

    const valuesPath = path.join(dir, 'values.json')
    const calibPath = path.join(dir, 'spec.calib.json')
    // 校准要拿「填了样例值」的版本和原稿比，母版里的下划线宽度和原值不一样
    const samples = {}
    for (const f of tpl.spec.fields || []) {
      if (f.sample) samples[f.key] = String(f.sample)
    }
    fs.writeFileSync(valuesPath, JSON.stringify(samples, null, 1), 'utf8')

    const writeSpec = (target, source) => {
      const clone = JSON.parse(JSON.stringify(source))
      for (const im of clone.images || []) {
        im.assetPath = im.file ? path.join(assetDir, im.file) : ''
        delete im.file
      }
      fs.writeFileSync(target, JSON.stringify(clone, null, 1), 'utf8')
    }

    let working = JSON.parse(JSON.stringify(tpl.spec))
    let stats = null
    let samplePdf = null
    let roundsRun = 0
    let pages = []
    let hasPdfMaster = false
    try {
      if (job) pushStep(job, '渲染 Word 母版并校准对齐原稿（第 1/4 轮）')
      for (let round = 0; round < 4; round++) {
        if (job && round > 0) {
          updateStep(job, '渲染 Word 母版并校准对齐原稿（第 ' + (round + 1) + '/4 轮）')
        }
        writeSpec(specPath, working)
        // 用样例值渲染（不画下划线），这样宽度和文本都能和原稿逐块对上
        await run(path.join(PY, 'render_docx.py'), [specPath, valuesPath, docx], opts)
        const pdf = await convertToPdf(docx, path.join(dir, 'master.pdf'))
        samplePdf = pdf
        const out = await run(path.join(PY, 'calibrate.py'),
          [specPath, pdf, calibPath, valuesPath], opts)
        try { stats = JSON.parse(out) } catch { stats = null }
        const next = JSON.parse(fs.readFileSync(calibPath, 'utf8'))
        working = { ...working, blocks: next.blocks }
        roundsRun = round + 1
        if (stats && stats.converged) break
      }
      if (job) finishStep(job, '母版版面校准对齐完成（共 ' + roundsRun + ' 轮）')

      // 留一份「填样例值」的渲染结果：母版里字段是下划线，没法拿来逐块对位
      if (samplePdf) {
        try { fs.copyFileSync(samplePdf, path.join(dir, 'sample.pdf')) } catch {}
      }

      // 母版一律是下划线模式：{{fN}} 绝不能进 docx，否则 DocView 会把它裸露给用户
      if (job) pushStep(job, '生成母版下划线视图与高清预览页')
      writeSpec(specPath, working)
      await run(path.join(PY, 'render_docx.py'), [specPath, valuesPath, docx, 'master'], opts)
      const pdf = await convertToPdf(docx, path.join(dir, 'master.pdf'))
      const pagesDir = path.join(dir, 'pages')
      await run(path.join(PY, 'pdf_pages.py'), [pdf, pagesDir], opts)
      pages = fs.readdirSync(pagesDir).filter(f => f.endsWith('.png')).sort()
        .map(f => 'master/pages/' + f)
      hasPdfMaster = true
      if (job) finishStep(job, '已生成母版与 ' + pages.length + ' 页高清预览')
    } catch (convErr) {
      // 无 Office / WPS 环境降级：纯 Python 直接产出下划线母版 master.docx，前端自动走 docx-preview 渲染
      writeSpec(specPath, working)
      await run(path.join(PY, 'render_docx.py'), [specPath, valuesPath, docx, 'master'], opts)
      if (job) finishStep(job, '已生成 Word 母版（当前环境无本地转 PDF 组件，已自动启用前端原生引擎预览）')
    }

    // ensureIds 会按位置重排块 id；先把旧块的文本骨架留住，重建后按语义迁回
    tpl.spec.blocks = working.blocks          // 校准结果存回模板，出稿也用它
    try {
      const b0 = readBindings(tpl.id)
      const migrated = migrateBindings(specBefore, tpl.spec, b0)
      writeBindings(tpl, rebindOrphans(tpl.spec, migrated))
    } catch {}
    tpl.master = {
      docx: 'master/master.docx',
      pdf: hasPdfMaster ? 'master/master.pdf' : null,
      pages,
      builtAt: new Date().toISOString(),
      align: stats ? stats.maxDelta : null,
    }
    store.saveTemplate(tpl)
    return tpl.master
  }

  /** 生成研判，网络抖动就重试一次；实在不行只记错误，不污染正文。 */
  /**
   * 研判用的历史期次：优先用草稿自带的中文快照；
   * 没快照且 spec 代次不同（键号语义已变）的旧草稿直接跳过，避免环比串位。
   */
  const reviewHistory = (tpl, currentId) => {
    const builtAt = (tpl.master && tpl.master.builtAt) || ''
    return store.listDrafts()
      .filter(d => d.templateId === tpl.id && d.id !== currentId && d.values)
      .filter((d) => {
        if (d.namedValues && Object.keys(d.namedValues).length) return true
        return builtAt && d.specBuiltAt === builtAt
      })
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .slice(-4)
      .map(d => ({
        date: d.baseDate || (d.createdAt || '').slice(0, 10),
        values: (d.namedValues && Object.keys(d.namedValues).length)
          ? d.namedValues : (d.values || {}),
        missing: (d.missing || []).length,
      }))
  }

  const makeReview = async (author, payload, pdfPath) => {
    let enriched = payload
    try {
      const tplId = payload && payload.draft && payload.draft.templateId
      const tplObj = tplId ? store.getTemplate(tplId) : null
      if (tplObj) {
        const b = readBindings(tplObj.id)
        enriched = {
          ...payload,
          memory: payload.memory || compileMemory(tplObj, b),
          tableSpecs: payload.tableSpecs || buildTableSpecs(tplObj, b),
        }
      }
    } catch {}
    let lastErr = ''
    // 研判偶发传输失败，退避重试三次
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const rv = await author.complete(
          reviewPrompt(enriched), undefined, REVIEW_SYSTEM)
        const rj = parseModelJson(rv.text) || {}
        if (!rj.markdown) throw new Error('模型没有返回研判正文')
        const issues = Array.isArray(rj.issues)
          ? rj.issues.map((x, i) => ({
            id: String((x && x.id) || ('i' + (i + 1))),
            where: String((x && (x.where || x.block)) || ''),
            targetText: String((x && (x.targetText || x.text)) || '').trim(),
            reason: String((x && x.reason) || ''),
            suggestion: String((x && x.suggestion) || ''),
          })).filter(x => x.targetText)
          : []
        let highlights = []
        if (pdfPath && fs.existsSync(pdfPath) && issues.length) {
          try {
            const tf = path.join(path.dirname(pdfPath), 'targets.json')
            fs.writeFileSync(tf, JSON.stringify(
              issues.map(x => ({
                id: x.id,
                text: String(x.targetText || '').replace(/[…＿_·]+/g, ''),
                fallback: String(x.where || '')
                  .replace(/[「」『』\[\]（）]/g, '')
                  .replace(/(这一段|这一段话|一段|一节|一处|一行|这部分|这一部分|里|中|内)/g, '')
                  .trim(),
              })), null, 1), 'utf8')
            const out = await run(path.join(PY, 'locate.py'), [pdfPath, tf], opts)
            const loc = JSON.parse(out)
            const seen = new Set()
            highlights = (loc.highlights || []).filter((x) => {
              const key = x.issueId + '|' + x.page + '|' + x.x0p + '|' + x.ytopP
              if (seen.has(key)) return false
              seen.add(key)
              return true
            })
          } catch (e) { highlights = [] }
        }
        return {
          markdown: String(rj.markdown),
          issues,
          highlights,
          ok: rj.ok !== false,
          at: new Date().toISOString(),
        }
      } catch (e) {
        lastErr = String((e && e.message) || e)
        await new Promise(r => setTimeout(r, 1200 * (attempt + 1)))
      }
    }
    return { markdown: '', issues: [], highlights: [], ok: false, error: lastErr }
  }

  /* ---------------- 宿主数据库工具 ---------------- */
  const hasDbTools = () => {
    try {
      return !!ctx.tools && !!ctx.tools.get('db_studio_inspect')
        && !!ctx.tools.get('db_studio_query')
    } catch { return false }
  }

  const runHostTool = async (name, args) => {
    const def = ctx.tools && ctx.tools.get(name)
    if (!def) throw new Error('宿主的「数据库工作室」工具不可用')
    const value = await def.execute(args, {
      callId: 'forecast-db', rootCallId: 'forecast-db', name, arguments: args,
      signal: new AbortController().signal,
      deferContext() {}, concludeTurn() {}, token: Symbol('forecast-db'),
    })
    if (typeof value === 'string') return value
    try {
      const plain = JSON.parse(JSON.stringify(value))
      return typeof plain === 'string' ? plain : JSON.stringify(plain)
    } catch { return String(value) }
  }

  /** 这份模板到底有没有需要查库的东西（没有就别空跑 Agent）。 */
  const needsDb = (tpl, bindings) => {
    const rules = []
    for (const cfg of Object.values(bindings.blocks || {})) {
      if (cfg.rule) rules.push(cfg.rule)
      for (const f of Object.values(cfg.fields || {})) {
        if (f.source === 'db') return true
        if (f.rule) rules.push(f.rule)
      }
    }
    if (bindings.global && bindings.global.extra) rules.push(bindings.global.extra)
    return rules.some(t => /查(库|询)|数据库|数据表|select\s|sql|表里/i.test(String(t)))
  }

  /** 把某模板里「要查库」的字段整理成一句 Agent 任务。 */
  const dbTaskFor = (tpl, bindings, baseDate, releaseTime) => {
    const fields = buildFieldContexts(tpl, bindings)
      .filter(f => f.source === 'db' || /查(库|询)|数据库|数据表/i.test(f.fieldRule + f.blockRule))
    const rules = Object.values(bindings.blocks || {})
      .flatMap(c => [c.rule || '', ...Object.values(c.fields || {}).map(x => x.rule || '')])
      .filter(t => /查(库|询)|数据库|数据表/i.test(t))
    return [
      '预报发布时间：' + (formatReleaseAt(baseDate, releaseTime) || '（未指定）'),
      '要查的内容（来自模板批注）：',
      ...(rules.length ? rules.map(r => '- ' + r) : ['- （批注里没有明确写库表，按字段描述判断）']),
      '',
      '需要填的字段：',
      ...(fields.length
        ? fields.map(f => '- ' + f.key + '｜' + f.label + '｜上下文「' + (f.context || '')
          + '」｜规则 ' + (f.fieldRule || f.blockRule || '无'))
        : ['- （没有明确标为查库的字段，按上面批注整体判断）']),
      '',
      '请按四步规范找到对应的表并查数，最后用 done 给出 values（键用上面的字段键）。',
    ].join('\n')
  }

  /** 提取模板里所有动态数据表的结构、表头与原稿样本数据行。 */
  const buildTableSpecs = (tpl, bindings) => {
    const tableSpecs = []
    const seenTbl = new Set()
    for (const b of (tpl && tpl.spec && tpl.spec.blocks) || []) {
      if (!b || b.kind !== 'table' || b.tableMode === 'fixed') continue
      const dkey = b.dataKey || b.id
      if (seenTbl.has(dkey)) continue
      seenTbl.add(dkey)
      const rkey = b.groupId || b.id
      const bcfg = (bindings && bindings.blocks && bindings.blocks[rkey]) || {}
      const rows = Array.isArray(b.rows) ? b.rows.map(rowCellsText) : []
      const hr = Math.max(1, Number(b.headerRows) || 1)
      tableSpecs.push({
        dataKey: dkey,
        label: b.label || dkey,
        headerRows: hr,
        fixedCols: Array.isArray(b.fixedCols) ? b.fixedCols : [0],
        headerSample: rows.slice(0, hr),
        sampleDataRows: rows.slice(hr, hr + 12),
        emptyCols: b.emptyCols || [],
        rule: bcfg.rule || '',
        source: bcfg.source || '',
      })
    }
    return tableSpecs
  }

  /** 清理已经填上字段或数据表的缺项记录。 */
  const pruneDraftMissing = (draft, tpl, extraResolved = []) => {
    if (!Array.isArray(draft.missing) || !draft.missing.length) return
    const filledKeys = new Set(Object.keys(draft.values || {})
      .filter(k => draft.values[k] !== '' && draft.values[k] != null && String(draft.values[k]).trim() !== ''))
    const filledTbls = new Set(Object.keys(draft.tables || {})
      .filter(tk => Array.isArray(draft.tables[tk]) && draft.tables[tk].length > 0))
    const dynTableBlocks = ((tpl && tpl.spec && tpl.spec.blocks) || [])
      .filter(b => b && b.kind === 'table' && b.tableMode !== 'fixed')
    const allDynTablesFilled = dynTableBlocks.length > 0
      && dynTableBlocks.every(b => filledTbls.has(b.dataKey || b.id))
    const resolvedTokens = new Set(
      (Array.isArray(extraResolved) ? extraResolved : [])
        .map(s => String(s || '').trim())
        .filter(Boolean)
    )
    for (const b of dynTableBlocks) {
      if (filledTbls.has(b.dataKey || b.id) && b.label) {
        resolvedTokens.add(String(b.label).trim())
      }
    }
    draft.missing = draft.missing.filter((line) => {
      const text = String(line || '')
      const fkey = (text.match(/\bf\d+\b/) || [])[0]
      if (fkey && filledKeys.has(fkey)) return false
      const tkey = (text.match(/\bt\d+\b/) || [])[0]
      if (tkey && filledTbls.has(tkey)) return false
      if (allDynTablesFilled && /潮位表|潮汐表|挂载文件仅提供前\s*\d+\s*行/.test(text)) return false
      for (const tok of resolvedTokens) {
        if (tok.length >= 2 && text.includes(tok)) return false
      }
      return true
    })
  }

  /** 重出稿之后刷新研判：重新定位高亮，去掉已经解决/已经不在页面上的问题。 */
  const refreshReviewLocations = async (draft, tpl) => {
    pruneDraftMissing(draft, tpl)
    const outDir = store.outDir(draft.id)
    const pdfPath = draft.pdf ? path.join(outDir, draft.pdf) : ''
    const rev = draft.review
    if (!rev || !Array.isArray(rev.issues) || !rev.issues.length) return

    if (!pdfPath || !fs.existsSync(pdfPath)) {
      // 预览阶段没有 PDF：直接看填充后的段落文字里还找不找得到目标文字
      const underlines = (sample) => {
        let em = 0
        for (const ch of String(sample || '').replace(/[\t ]/g, '')) {
          em += ch.charCodeAt(0) < 128 ? 0.52 : 1
        }
        return '＿'.repeat(Math.max(2, Math.round(em)))
      }
      const val = {}
      for (const f of tpl.spec.fields || []) {
        const raw = draft.values ? draft.values[f.key] : undefined
        val[f.key] = (raw === undefined || raw === null || String(raw).trim() === '')
          ? underlines(f.sample) : String(raw)
      }
      const texts = (tpl.spec.blocks || [])
        .filter(b => b.kind === 'text')
        .map(b => String((draft.blockOverrides || {})[b.id] || b.text)
          .replace(/\{\{(\w+)\}\}/g, (m, k) => (val[k] !== undefined ? val[k] : m)))
      const flat = texts.join('\n').replace(/[\s\u3000＿]/g, '')
      rev.issues = rev.issues.filter((it) => {
        const want = String(it.targetText || '').replace(/[…＿_·\s\u3000]/g, '')
        if (!want) return true
        return flat.includes(want)
      })
      rev.highlights = []
      rev.at = new Date().toISOString()
      return
    }
    try {
      const tf = path.join(outDir, 'targets.json')
      fs.writeFileSync(tf, JSON.stringify(rev.issues.map(x => ({
        id: x.id,
        text: String(x.targetText || '').replace(/[…＿_·]+/g, ''),
        fallback: String(x.where || '')
          .replace(/[「」『』\[\]（）]/g, '')
          .replace(/(这一段|这一段话|一段|一节|一处|一行|这部分|这一部分|里|中|内)/g, '')
          .trim(),
      })), null, 1), 'utf8')
      const out = await run(path.join(PY, 'locate.py'), [pdfPath, tf], opts)
      const loc = JSON.parse(out)
      const seen = new Set()
      let highlights = (loc.highlights || []).filter((x) => {
        const key = x.issueId + '|' + x.page + '|' + x.x0p + '|' + x.ytopP
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      // 只有「目标文字还精确出现在页面上」才算问题仍然存在；
      // 靠段落名兜底命中的，说明那处文字已经改了，从清单里撤掉。
      const alive = new Set(highlights
        .filter(x => x.stage !== 'fallback')
        .map(x => x.issueId))
      rev.issues = rev.issues.filter(x => alive.has(x.id))
      const keepIds = new Set(rev.issues.map(x => x.id))
      highlights = highlights.filter(x => keepIds.has(x.issueId))
      rev.highlights = highlights
      rev.at = new Date().toISOString()
    } catch (e) {
      rev.highlightError = String((e && e.message) || e)
    }
  }

  /* ---------------- 数据文件：常驻绑定 + 按日期寻址 ---------------- */
  const filesDir = (tplId) => path.join(root, 'assets', tplId, 'files')

  const dateVariants = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''))
    if (!m) return []
    const [, y, mo, d] = m
    return [
      y + mo + d,
      y + '-' + mo + '-' + d,
      y + '_' + mo + '_' + d,
      y + mo + d.slice(0, 0),
      String(Number(mo)) + d,
      y + String(Number(mo)) + String(Number(d)),
    ].filter(Boolean)
  }

  /** 从批注文字里找「目录 + 文件名规律」，按 baseDate 找到当天那个文件。 */
  const locateDailyFile = (text, baseDate) => {
    const src = String(text || '')
    const dirMatch = src.match(/[A-Za-z]:[\\/][^\s，。；、"']*[\\/]/)
      || src.match(/\/[^\s，。；、"']*\//)
    if (!dirMatch) return null
    const dir = dirMatch[0]
    if (!fs.existsSync(dir)) return { dir, error: '目录不存在' }
    const nameMatch = src.match(/[\w\-.*{}\u4e00-\u9fa5]*\.(txt|csv|tsv|nc|xlsx?)/i)
    const pattern = nameMatch ? nameMatch[0] : ''
    let files = []
    try { files = fs.readdirSync(dir) } catch { return { dir, error: '目录读不到' } }
    const lower = files.map(f => f.toLowerCase())

    const tryNames = []
    if (pattern) {
      for (const d of dateVariants(baseDate)) {
        tryNames.push(pattern.replace(/\{[^}]*\}/g, d).replace(/YYYYMMDD|yyyymmdd/g, d))
      }
      for (const d of dateVariants(baseDate)) {
        const base = pattern.replace(/\.(txt|csv|tsv|nc|xlsx?)$/i, '')
        tryNames.push(base + d + (pattern.match(/\.(txt|csv|tsv|nc|xlsx?)$/i) || ['.txt'])[0])
        tryNames.push(base + '_' + d + (pattern.match(/\.(txt|csv|tsv|nc|xlsx?)$/i) || ['.txt'])[0])
      }
    }
    for (const d of dateVariants(baseDate)) {
      tryNames.push('*' + d + '*')
    }
    for (const cand of tryNames) {
      if (cand.startsWith('*')) {
        const key = cand.replace(/\*/g, '').toLowerCase()
        const hit = files.find((f, i) => lower[i].includes(key))
        if (hit) return { dir, file: path.join(dir, hit), pattern }
        continue
      }
      const idx = lower.indexOf(cand.toLowerCase())
      if (idx >= 0) return { dir, file: path.join(dir, files[idx]), pattern }
    }
    return { dir, pattern, error: '目录里没找到 ' + baseDate + ' 对应的文件' }
  }

  /** 汇总本期能用到的数据文件：常驻绑定的 + 按目录寻址到的（带基准日前后日期窗口精准提取）。 */
  const formatSrcSummary = (j, name, role, extra = {}) => {
    const item = {
      name, role, ...extra,
      columns: j.columns, rowCount: j.rowCount,
    }
    if (j.meta && j.meta.length) item.meta = j.meta
    if (j.matchedRows && j.matchedRows.length) {
      item.matchedDateWindow = j.matchedDateWindow
      item.matchedRows = j.matchedRows
    } else if (j.allRows && j.allRows.length) {
      item.allRows = j.allRows
    } else {
      item.numeric = j.numeric
      item.preview = j.preview
      if (j.text) item.text = j.text
    }
    return item
  }

  const collectSourceFiles = async (tpl, bindings, baseDate) => {
    const out = []
    const dir = filesDir(tpl.id)
    const dateArgs = baseDate ? ['--date', String(baseDate)] : []
    for (const f of (bindings.files || [])) {
      const fp = path.join(dir, f.savedAs || f.name)
      if (!fs.existsSync(fp)) continue
      try {
        const stdout = await run(path.join(PY, 'textsrc.py'), [fp, ...dateArgs], opts)
        const j = JSON.parse(stdout)
        out.push(formatSrcSummary(j, f.name, '常驻文件'))
      } catch { /* 解析失败就跳过这一个 */ }
    }
    const rules = []
    for (const [, cfg] of Object.entries((bindings.blocks || {}))) {
      for (const t of [cfg.rule, ...Object.values(cfg.fields || {}).map(x => x.rule)]) {
        if (typeof t === 'string' && t) rules.push(t)
      }
    }
    const seen = new Set()
    for (const text of rules) {
      const hit = locateDailyFile(text, baseDate)
      if (!hit) continue
      if (hit.error) {
        out.push({ name: (hit.file || hit.dir) + '', role: '日更文件', error: hit.error })
        continue
      }
      if (seen.has(hit.file)) continue
      seen.add(hit.file)
      try {
        const stdout = await run(path.join(PY, 'textsrc.py'), [hit.file, ...dateArgs], opts)
        const j = JSON.parse(stdout)
        out.push(formatSrcSummary(j, path.basename(hit.file), '日更文件', { path: hit.file }))
      } catch (e) {
        out.push({ name: path.basename(hit.file), role: '日更文件', error: '解析失败' })
      }
    }
    return out
  }

  /* ---------------- 出一份成品：模板 spec + 本次取值 ---------------- */
  const renderDraft = async (draft, tpl, imageOverride) => {
    ensureIds(tpl.spec)
    const outDir = store.outDir(draft.id)
    fs.mkdirSync(outDir, { recursive: true })
    const assetDir = path.join(root, 'assets', tpl.id)
    const sourceDocx = path.join(assetDir, 'source.docx')
    const bindingsForName = readBindings(tpl.id)
    const base = resolveDraftFileBaseName({ tpl, bindings: bindingsForName, draft })
    const prevDocx = draft.docx
    const prevPdf = draft.pdf
    const docx = path.join(outDir, base + '.docx')
    draft.outputName = base
    draft.title = base
    if (prevDocx && prevDocx !== base + '.docx') {
      try { fs.rmSync(path.join(outDir, prevDocx), { force: true }) } catch {}
    }
    if (prevPdf && prevPdf !== base + '.pdf') {
      try { fs.rmSync(path.join(outDir, prevPdf), { force: true }) } catch {}
    }

    if (tpl.spec && tpl.spec.oxml && fs.existsSync(sourceDocx)) {
      const mergedImages = { ...(draft.images || {}), ...(imageOverride || {}) }
      const imgPaths = {}
      for (const im of tpl.spec.images || []) {
        const own = mergedImages[im.id]
        if (!own) continue
        const absImg = fs.existsSync(own) ? own : path.join(outDir, own)
        if (fs.existsSync(absImg)) imgPaths[im.id] = absImg
      }
      const fillPayloadPath = path.join(outDir, 'oxml_fill.json')
      fs.writeFileSync(fillPayloadPath, JSON.stringify({
        spec: tpl.spec,
        values: draft.values || {},
        tables: draft.fromProduce
          ? { ...(draft.tables || {}), __mask_unfilled__: true }
          : (draft.tables || {}),
        blockOverrides: draft.blockOverrides || {},
        images: imgPaths,
      }, null, 1), 'utf8')
      await run(path.join(PY, 'oxml_engine.py'), ['fill', sourceDocx, fillPayloadPath, docx], opts)

      const stamp = Date.now()
      draft.docx = base + '.docx'
      draft.pdf = null
      draft.oxml = true
      draft.pages = []
      if (!draft.status || draft.status === 'draft' || draft.status === 'rendered') {
        draft.status = 'rendered'
      }
      draft.updatedAt = new Date().toISOString()
      store.saveDraft(draft)
      return {
        draft, pages: [],
        docxUrl: `${PREFIX}/file/${draft.id}/${encodeURIComponent(base + '.docx')}?t=${stamp}`,
        pdfUrl: null,
      }
    }

    const spec = JSON.parse(JSON.stringify(tpl.spec))
    const images = { ...(draft.images || {}), ...(imageOverride || {}) }
    for (const im of spec.images || []) {
      const own = images[im.id]
      if (own && fs.existsSync(own)) im.assetPath = own
      else if (own) im.assetPath = path.join(outDir, own)
      else if (im.file) im.assetPath = path.join(assetDir, im.file)
      else im.assetPath = ''
      delete im.file
    }
    for (const b of spec.blocks || []) {
      if (b.kind === 'table' && b.dataKey && draft.tables && draft.tables[b.dataKey]) {
        const nextRows = draft.tables[b.dataKey]
        if (Array.isArray(nextRows) && nextRows.length) {
          const origRows = Array.isArray(b.rows) ? b.rows.map(rowCellsText) : []
          const hr = Math.max(1, Number(b.headerRows) || 1)
          const origHeader = origRows.slice(0, hr)
          const normIncoming = nextRows.map(rowCellsText)
          const normSig = r => r.map(c => String(c ?? '').replace(/\s+/g, '')).join('|')
          const hasHeader = origHeader.length > 0
            && normSig(normIncoming[0]) === normSig(origHeader[0])
          const mergedRows = hasHeader ? normIncoming : [...origHeader, ...normIncoming]
          if (Array.isArray(b.merges) && mergedRows.length !== origRows.length) {
            const hdrMerges = b.merges.filter(m => m && Number(m.r1 ?? 0) < hr)
            if (hdrMerges.length) b.merges = hdrMerges
            else delete b.merges
          }
          b.rows = mergedRows
        }
      }
      const over = (draft.blockOverrides || {})[b.id]
      if (b.kind === 'text' && typeof over === 'string' && over) b.text = over
    }
    const specPath = path.join(outDir, 'spec.json')
    const valuesPath = path.join(outDir, 'values.json')
    fs.writeFileSync(specPath, JSON.stringify(spec, null, 1), 'utf8')
    fs.writeFileSync(valuesPath, JSON.stringify(draft.values || {}, null, 1), 'utf8')

    const pagesDir = path.join(outDir, 'pages')


    // 页数守恒：内容不该因为换行差一点点就把整页内容挤到下一页。
    // 超页就收窄留白与插图再排一次，最多三轮；若当前机器无 Word/WPS 转 PDF 组件，自动降级为纯 Word + 前端原生预览。
    const wanted = Number((spec.pages || []).length) || 0
    const steps = [
      { pad: 1, img: 1 },
      { pad: 0.62, img: 0.96 },
      { pad: 0, img: 0.92 },
    ]
    let pdf = ''
    let hasPdfOut = false
    const stamp = Date.now()
    let pages = []
    try {
      for (let round = 0; round < steps.length; round += 1) {
        const tune = steps[round]
        const laid = JSON.parse(JSON.stringify(spec))
        if (tune.pad < 1) {
          for (const b of laid.blocks || []) {
            if (typeof b.padTop === 'number') b.padTop = Math.round(b.padTop * tune.pad * 10) / 10
            if (typeof b.spaceBefore === 'number') {
              b.spaceBefore = Math.round(b.spaceBefore * tune.pad * 10) / 10
            }
          }
          for (const b of laid.blocks || []) {
            if (b.kind === 'image') {
              const w = (b.x1 || 0) - (b.x0 || 0)
              b.x1 = b.x0 + w * (tune.img || 1)
              const h = (b.ybot || 0) - (b.ytop || 0)
              b.ybot = b.ytop + h * (tune.img || 1)
            }
          }
        }
        fs.writeFileSync(specPath, JSON.stringify(laid, null, 1), 'utf8')
        await run(path.join(PY, 'render_docx.py'), [specPath, valuesPath, docx], opts)
        pdf = await convertToPdf(docx, path.join(outDir, base + '.pdf'))
        try { fs.rmSync(pagesDir, { recursive: true, force: true }) } catch {}
        fs.mkdirSync(pagesDir, { recursive: true })
        await run(path.join(PY, 'pdf_pages.py'), [pdf, pagesDir], opts)
        const got = fs.readdirSync(pagesDir).filter(x => x.endsWith('.png')).length
        hasPdfOut = true
        if (!wanted || got <= wanted) break
      }
      pages = fs.readdirSync(pagesDir).filter(x => x.endsWith('.png')).sort()
        .map(x => `${PREFIX}/file/${draft.id}/${encodeURIComponent('pages/' + x)}?t=${stamp}`)
    } catch (convErr) {
      fs.writeFileSync(specPath, JSON.stringify(spec, null, 1), 'utf8')
      await run(path.join(PY, 'render_docx.py'), [specPath, valuesPath, docx], opts)
      hasPdfOut = false
      pages = []
    }

    draft.docx = base + '.docx'
    draft.pdf = hasPdfOut ? (base + '.pdf') : null
    draft.pageDims = (tpl.spec.pages || []).slice()
    draft.pages = pages
    // 别把「待审校 / 已定稿」冲掉：renderDraft 只是出文件，不代表审校状态变化
    if (!draft.status || draft.status === 'draft' || draft.status === 'rendered') {
      draft.status = 'rendered'
    }
    draft.updatedAt = new Date().toISOString()
    store.saveDraft(draft)
    return {
      draft, pages,
      docxUrl: `${PREFIX}/file/${draft.id}/${encodeURIComponent(base + '.docx')}`,
      pdfUrl: hasPdfOut ? `${PREFIX}/file/${draft.id}/${encodeURIComponent(base + '.pdf')}` : null,
    }
  }

  /* ---------------- 后台任务：建模板要走 4 轮渲染，不能把界面卡住 ---------------- */
  const jobs = new Map()
  const newJob = (kind, label, extra = {}) => {
    const job = {
      id: Store.id('job'), kind, label, phase: 'running', steps: [],
      error: null, result: null, startedAt: Date.now(), finishedAt: null,
      ...extra,
    }
    jobs.set(job.id, job)
    if (jobs.size > 20) {
      const oldest = [...jobs.values()].sort((a, b) => a.startedAt - b.startedAt)[0]
      if (oldest && oldest.phase !== 'running') jobs.delete(oldest.id)
    }
    return job
  }
  const pushStep = (job, label) => {
    const cur = job.steps[job.steps.length - 1]
    if (cur && cur.status === 'running') cur.status = 'done'
    job.steps.push({ label, status: 'running', at: Date.now() })
  }
  const updateStep = (job, label) => {
    const cur = job.steps[job.steps.length - 1]
    if (cur && cur.status === 'running') {
      cur.label = label
      return
    }
    pushStep(job, label)
  }
  const finishStep = (job, label) => {
    const cur = job.steps[job.steps.length - 1]
    if (cur && cur.status === 'running') {
      if (label) cur.label = label
      cur.status = 'done'
    }
  }
  const doneStep = (job) => {
    const cur = job.steps[job.steps.length - 1]
    if (cur && cur.status === 'running') cur.status = 'done'
  }
  const runJob = (job, work) => {
    Promise.resolve()
      .then(() => work(job))
      .then((result) => {
        doneStep(job)
        job.result = result || null
        job.phase = 'done'
        job.finishedAt = Date.now()
      })
      .catch((err) => {
        doneStep(job)
        job.phase = 'failed'
        job.error = String(err?.message || err)
        job.finishedAt = Date.now()
      })
  }

  /* ---------------- 需要用户拍板时挂起任务，等界面回话 ---------------- */
  const pendingQuestions = new Map()
  const askUser = (job, question, options) => new Promise((resolve) => {
    const id = Store.id('q')
    job.question = { id, question, options: options || [] }
    job.phase = 'waiting'
    pendingQuestions.set(id, { resolve, jobId: job.id })
  })

  /* ---------------- 制作时挂起等前端代查数据库（前端持有会话） ---------------- */
  const pendingData = new Map()
  const askForData = (job, queries) => new Promise((resolve) => {
    const id = Store.id('dq')
    job.pendingData = { id, queries }
    job.phase = 'waiting'
    pendingData.set(id, { resolve, jobId: job.id })
  })

  /** 给 AI 的字段清单：带上整句上下文与该块的批注规则，避免"年份/日期"错填。 */
  const buildFieldContexts = (tpl, bindings) => {
    const blocks = (tpl.spec && tpl.spec.blocks) || []
    const texts = blocks.filter(b => b.kind === 'text')
    return ((tpl.spec && tpl.spec.fields) || []).map((f) => {
      let context = ''
      let blockRule = ''
      let fieldRule = ''
      let source = ''
      let unit = f.unit || ''
      let decimals
      for (let bi = 0; bi < texts.length; bi += 1) {
        const blk = texts[bi]
        const text = String(blk.text || '')
        const token = '{{' + f.key + '}}'
        const at = text.indexOf(token)
        if (at < 0) continue
        let head = text.slice(Math.max(0, at - 26), at)
        // 落在句首的字段：本句不带任何提示词，语义基本只能靠位置判断
        if (at === 0) head = '【句首】' + head
        // 字段落在句首时，光看本句看不出语义，把上一段尾巴也带上
        if (at < 6 && bi > 0) {
          const prev = String(texts[bi - 1].text || '').replace(/\s+/g, ' ')
          head = '【上一段】' + prev.slice(-26) + '【本段】' + head
        }
        context = head + token
          + text.slice(at + token.length, at + token.length + 26)
        const cfg = (bindings.blocks || {})[blk.groupId || blk.id] || {}
        blockRule = cfg.rule || ''
        const fc = (cfg.fields || {})[f.key] || {}
        fieldRule = fc.rule || ''
        source = fc.source || cfg.source || ''
        if (fc.unit) unit = fc.unit
        if (typeof fc.decimals === 'number') decimals = fc.decimals
        break
      }
      return {
        key: f.key, label: f.label, sample: f.sample, unit, decimals,
        source, blockRule, fieldRule, context,
      }
    })
  }

  const readSchema = (tplId) => {
    const f = path.join(root, 'assets', tplId, 'schema.json')
    if (!fs.existsSync(f)) return null
    try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null }
  }

  const handler = async (request) => {
    const url = new URL(request.url)
    const route = url.pathname.slice(PREFIX.length) || '/'
    const method = request.method.toUpperCase()

    try {
      // ---- 离线前端预览库静态资源 (jszip / docx-preview) ----
      if (route.startsWith('/vendor/') && method === 'GET') {
        const name = path.basename(route.slice('/vendor/'.length))
        const target = path.resolve(path.join(VENDOR, name))
        if (!target.startsWith(path.resolve(VENDOR))) return fail('非法路径', 400)
        return serve(target)
      }

      // ---- 取 docx 原件：模板预览母版 / 原始母版 / 某期成品 ----
      if (route === '/docx' && method === 'GET') {
        const id = url.searchParams.get('id')
        const kind = url.searchParams.get('kind') || 'master'
        let file = ''
        if (kind === 'draft') {
          const d = store.getDraft(id)
          if (d && d.docx) file = path.join(store.outDir(id), d.docx)
        } else if (kind === 'source') {
          file = path.join(root, 'assets', id, 'source.docx')
        } else {
          const masterFile = path.join(root, 'assets', id, 'master', 'master.docx')
          const srcFile = path.join(root, 'assets', id, 'source.docx')
          file = fs.existsSync(masterFile) ? masterFile : srcFile
        }
        if (!file || !fs.existsSync(file)) return fail('文档还没生成', 404)
        return new Response(fs.readFileSync(file), {
          status: 200,
          headers: {
            'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'cache-control': 'no-store',
          },
        })
      }

      if (route === '/health') {
        const exe = pythonPath(opts.python)
        const pyOk = exe.includes('\\') || exe.includes('/') ? fs.existsSync(exe) : true
        return json({ ok: true, python: exe, pyOk, dataDir: root })
      }

      if (route === '/job/answer' && method === 'POST') {
        const { id, answer } = await body(request)
        const p = pendingQuestions.get(id)
        if (!p) return fail('这个问题已经失效')
        pendingQuestions.delete(id)
        const job = jobs.get(p.jobId)
        if (job) {
          job.question = null
          job.phase = 'running'
          pushStep(job, '已收到确认，继续')
        }
        p.resolve(String(answer ?? ''))
        return json({ ok: true })
      }

      if (route === '/job/data' && method === 'POST') {
        const { id, data } = await body(request)
        const pend = pendingData.get(id)
        if (!pend) return fail('这次取数已经失效')
        pendingData.delete(id)
        const job = jobs.get(pend.jobId)
        if (job) {
          job.pendingData = null
          job.phase = 'running'
          const n = Object.keys(data || {}).length
          pushStep(job, '数据库已返回 ' + n + ' 组数据')
        }
        pend.resolve(data || {})
        return json({ ok: true })
      }

      if (route === '/job/dismiss' && method === 'POST') {
        const { id } = await body(request)
        const job = jobs.get(id)
        if (job && job.phase !== 'running') jobs.delete(id)
        return json({ ok: true })
      }

      if (route === '/jobs' && method === 'GET') {
        return json({
          ok: true,
          jobs: [...jobs.values()]
            .sort((a, b) => b.startedAt - a.startedAt)
            .slice(0, 12)
            .map(j => ({
              id: j.id, kind: j.kind, label: j.label, phase: j.phase,
              templateId: j.templateId || (j.result && j.result.templateId) || null,
              draftId: j.draftId || null,
              sourceName: j.sourceName || null,
              steps: j.steps, error: j.error, result: j.result, question: j.question || null,
              pendingData: j.pendingData || null,
              startedAt: j.startedAt, finishedAt: j.finishedAt,
            })),
        })
      }

      if (route === '/state' && method === 'GET') {
        pruneFailedDuplicateTemplates()
        return json({
          ok: true, dataDir: root,
          scenarios: store.listScenarios(),
          templates: store.listTemplates().map(t => {
            healTemplateSpec(t)
            const bb = readBindings(t.id)
            const cnt = countConfigured(t.spec || {}, bb)
            const rules = Object.values(bb.blocks || {}).flatMap(c => [
              c.rule || '',
              ...Object.values(c.fields || {}).map(x => x.rule || ''),
            ]).join(' ')
            const tags = []
            if (/(数据库|查库|数据表|select\s|sql)/i.test(rules)) tags.push('数据库')
            if ((bb.files || []).length) tags.push('常驻文件 ' + bb.files.length)
            if (/[A-Za-z]:[\\/]|\/[\w.-]+\//.test(rules)) tags.push('每日文件目录')
            return {
              id: t.id, name: t.name, createdAt: t.createdAt,
              sourceName: t.sourceName || '',
              fileNamePattern: effectiveFileNamePattern(t, bb),
              defaultReleaseHour: templateDefaultReleaseHour(t),
              oxml: !!(t.spec && t.spec.oxml),
              pageCount: t.spec?.pageCount ?? 0,
              imageCount: t.spec?.images?.length ?? 0,
              fieldCount: t.spec?.fields?.length ?? 0,
              configurableCount: cnt.total,
              configuredCount: cnt.done,
              dataSources: tags,
            }
          }),
          drafts: store.listDrafts(url.searchParams.get('scenarioId') || undefined).map(d => {
            const tplObj = store.getTemplate(d.templateId)
            const computedName = d.outputName
              || (tplObj ? resolveDraftFileBaseName({ tpl: tplObj, bindings: readBindings(tplObj.id), draft: d }) : d.title)
            return {
              ...d,
              outputName: computedName,
              releaseAt: formatReleaseAt(d.baseDate, d.releaseTime),
            }
          }),
        })
      }

      // ---------------- 场景 ----------------
      if (route === '/scenario' && method === 'POST') {
        const { name } = await body(request)
        if (!name || !String(name).trim()) return fail('场景名称不能为空')
        return json({ ok: true, scenario: store.createScenario(String(name).trim()) })
      }
      if (route === '/scenario/delete' && method === 'POST') {
        const { id } = await body(request)
        store.deleteScenario(id)
        return json({ ok: true })
      }

      // ---------------- 模板：上传暂存 & 双轨拆解（.docx 原生零损通道 / .pdf 版面重建通道） ----------------
      if (route === '/template/upload' && method === 'POST') {
        const { fileName, dataBase64 } = await body(request)
        if (!dataBase64) return fail('没有收到文件')
        const rawName = String(fileName || '').trim()
        if (/\.doc$/i.test(rawName)) {
          return fail('旧版 .doc 为私有二进制格式，请先在 Word 或 WPS 中「另存为 .docx」后再上传，即可 100% 零损保留全部字体、表格与版式。')
        }
        const isDocx = /\.docx$/i.test(rawName)
        const isPdf = /\.pdf$/i.test(rawName)
        if (!isDocx && !isPdf) {
          return fail('仅支持上传 Word (.docx) 或 PDF (.pdf) 文件（旧版 .doc 请先另存为 .docx）。')
        }
        const token = Store.id('up')
        const dir = path.join(tmpRoot, token)
        fs.mkdirSync(dir, { recursive: true })
        const ext = isDocx ? '.docx' : '.pdf'
        writeB64(dataBase64, path.join(dir, 'source' + ext))
        const finalRawName = rawName || ('source' + ext)
        const naming = inferTemplateNaming(finalRawName)
        fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
          fileName: finalRawName,
          ext,
          naming,
        }), 'utf8')
        return json({ ok: true, token, fileName: finalRawName, ext, naming })
      }

      if (route === '/decompose' && method === 'POST') {
        const { fileName, dataBase64 } = await body(request)
        if (!dataBase64) return fail('没有收到文件')
        const rawName = String(fileName || '').trim()
        if (rawName && !/\.(pdf|docx?)$/i.test(rawName)) {
          return fail('仅支持上传 Word (.doc / .docx) 或 PDF (.pdf) 文件')
        }
        const token = Store.id('up')
        const dir = path.join(tmpRoot, token)
        fs.mkdirSync(dir, { recursive: true })

        // .doc / .docx 先转成 PDF，后面与 PDF 上传走完全同一条拆解流水线
        let pdf = path.join(dir, 'source.pdf')
        const wordMatch = /\.(docx?)$/i.exec(rawName)
        if (wordMatch) {
          const wordIn = path.join(dir, 'upload' + wordMatch[0].toLowerCase())
          writeB64(dataBase64, wordIn)
          await convertToPdf(wordIn, pdf)
        } else {
          writeB64(dataBase64, pdf)
        }
        fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
          fileName: rawName || 'source.pdf',
        }), 'utf8')
        const stdout = await run(path.join(PY, 'decompose.py'), [pdf, dir], opts)
        const spec = JSON.parse(fs.readFileSync(path.join(dir, 'spec.json'), 'utf8'))
        const images = (spec.images || []).map(im => ({
          id: im.id, file: im.file, page: im.page,
          w: im.w, h: im.h,
          url: `${PREFIX}/tmp/${token}/${encodeURIComponent(im.file)}`,
        }))
        return json({
          ok: true, token, fileName: rawName || 'source.pdf',
          spec, images, stats: JSON.parse(stdout || '{}'),
        })
      }

      if (route.startsWith('/tmp/') && method === 'GET') {
        const parts = route.split('/')
        return serve(path.join(tmpRoot, parts[2], decodeURIComponent(parts.slice(3).join('/'))))
      }

      // ---------------- 模板：保存 ----------------
      if (route === '/template' && method === 'GET') {
        const id = url.searchParams.get('id')
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在', 404)
        healTemplateSpec(tpl)
        const master = tpl.master || {}
        const stamp = Date.now()
        const hasMasterDocx = fs.existsSync(path.join(root, 'assets', tpl.id, 'master', 'master.docx'))
          || fs.existsSync(path.join(root, 'assets', tpl.id, 'source.docx'))
        return json({
          ok: true, template: tpl,
          oxml: !!(tpl.spec && tpl.spec.oxml),
          docSummary: (tpl.spec && tpl.spec.docSummary) || '',
          pages: (master.pages || []).map(rel =>
            `${PREFIX}/tfile/${tpl.id}/${encodeURIComponent(rel)}?t=${stamp}`),
          docxUrl: hasMasterDocx
            ? `${PREFIX}/docx?id=${encodeURIComponent(tpl.id)}&kind=master&t=${stamp}` : null,
          builtAt: master.builtAt || null,
          imageUrls: Object.fromEntries((tpl.spec.images || []).map(im => [
            im.id, `${PREFIX}/img/${tpl.id}/${im.id}?t=${stamp}`])),
        })
      }

      if (route === '/template/ai' && method === 'POST') {
        const { token, name, fileNamePattern } = await body(request)
        if (!token) return fail('缺少上传凭证，请重新上传')
        const tmpDir = path.join(tmpRoot, String(token))
        const sourceDocx = path.join(tmpDir, 'source.docx')
        const sourcePdf = path.join(tmpDir, 'source.pdf')
        const tplName = String(name || '未命名模板').trim()

        const hasDocx = fs.existsSync(sourceDocx)
        const hasPdf = fs.existsSync(sourcePdf)
        if (!hasDocx && !hasPdf) {
          return fail('上传文件已过期，请重新上传 .docx 或 .pdf 模板')
        }
        let origName = hasDocx ? 'source.docx' : 'source.pdf'
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(tmpDir, 'meta.json'), 'utf8'))
          if (meta && meta.fileName) origName = String(meta.fileName)
        } catch {}
        const initPattern = String(fileNamePattern || '').trim()
          || inferTemplateNaming(origName, tplName).fileNamePattern

        const tplId = Store.id('tpl')
        const job = newJob('ai-template', tplName, {
          templateId: tplId,
          sourceName: origName,
        })

        if (hasDocx) {
          pushStep(job, '扫描原版 Word (OpenXML) 段落、表格与插图结构')
          runJob(job, async () => {
            const scanDir = path.join(tmpDir, 'scan')
            await run(path.join(PY, 'oxml_engine.py'), ['scan', sourceDocx, scanDir], opts)
            const scan = JSON.parse(fs.readFileSync(path.join(scanDir, 'scan.json'), 'utf8'))
            const pCnt = (scan.items || []).filter(x => x.kind === 'p').length
            const tCnt = (scan.items || []).filter(x => x.kind === 'table').length
            const iCnt = (scan.images || []).length
            finishStep(job, `已扫描原文档结构：${pCnt} 个段落 · ${tCnt} 张表格 · ${iCnt} 张插图`)

            pushStep(job, 'AI 理解预报单业务结构、提取可变项并生成标注提示语')
            const author = new SpecAuthor(ctx)
            const authored = await author.authorOxml({
              digest: scan.digest,
              fileName: origName,
              onRound: (i) => {
                if (i > 0) updateStep(job, 'AI 深度核验结构与可变槽位（第 ' + (i + 1) + ' 轮）')
              },
              answerQuestion: (q, o) => askUser(job, q, o),
            })

            updateStep(job, '编译无损模板规格与块级标注提示')
            const spec = buildOxmlSpec(scan, authored.semantic)
            finishStep(job, `AI 拆解完成：${(spec.fields || []).length} 个可变字段 · `
              + `${(spec.blocks || []).filter(x => x.kind === 'table').length} 张数据表`)

            pushStep(job, '保存原版母版与图片素材')
            const assetDir = store.assetDir(tplId)
            for (const im of spec.images || []) {
              const src = im.file ? path.join(scanDir, im.file) : ''
              if (src && fs.existsSync(src)) {
                fs.copyFileSync(src, path.join(assetDir, im.file))
              } else {
                im.file = ''
              }
            }
            fs.copyFileSync(sourceDocx, path.join(assetDir, 'source.docx'))
            const tpl = store.saveTemplate({
              id: tplId, name: tplName, createdAt: new Date().toISOString(),
              sourceName: origName, fileNamePattern: initPattern, spec,
            })
            const bInit = readBindings(tplId)
            bInit.global = { ...(bInit.global || {}), fileNamePattern: initPattern }
            writeBindings(tpl, bInit)
            finishStep(job, '已保存原版母版与素材')

            await buildMaster(tpl, job)
            try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
            return {
              templateId: tpl.id, name: tpl.name,
              pages: 1, align: 0,
              blocks: spec.blocks.length, fields: spec.fields.length,
              rounds: authored.transcript.length,
            }
          })
          return json({ ok: true, jobId: job.id, templateId: tplId })
        }

        // PDF 融合通道：几何探查 + AI 版面重建与业务标注提示语 + 自动对齐校准（无 Office 时自动降级前端渲染）
        pushStep(job, '提取 PDF 版面几何、分隔线与插图')
        runJob(job, async () => {
          const probeDir = path.join(tmpDir, 'probe')
          await run(path.join(PY, 'probe.py'), [sourcePdf, probeDir], opts)
          const probe = JSON.parse(fs.readFileSync(path.join(probeDir, 'probe.json'), 'utf8'))
          const digest = await run(path.join(PY, 'digest.py'),
            [path.join(probeDir, 'probe.json')], opts)
          finishStep(job, '已提取 PDF 版面：共 ' + ((probe.pages || []).length || 1) + ' 页 · '
            + probe.lines.length + ' 行文字 · ' + probe.images.length + ' 张图')

          pushStep(job, 'AI 理解预报单结构、重建版面并生成标注提示语')
          const author = new SpecAuthor(ctx)
          const authored = await author.author({
            digest,
            pdfName: origName,
            onRound: (i) => {
              if (i > 0) updateStep(job, 'AI 深度核验版面与字段（第 ' + (i + 1) + ' 轮）')
            },
            answerQuestion: (q, o) => askUser(job, q, o),
          })

          updateStep(job, '校验版面规格与块级标注提示')
          const spec = normalizeAiSpec(authored.spec, probe)
          if (!spec.blocks.length) throw new Error('模型没有给出任何可用的版面块')
          finishStep(job, 'AI 拆解完成：识别 ' + spec.blocks.length + ' 个版面块 · '
            + (spec.fields || []).length + ' 个可变项')

          pushStep(job, '保存 PDF 原始存档与图片素材')
          const assetDir = store.assetDir(tplId)
          for (const im of spec.images || []) {
            const src = im.file ? path.join(probeDir, im.file) : ''
            if (src && fs.existsSync(src)) {
              fs.copyFileSync(src, path.join(assetDir, im.file))
            } else {
              im.file = ''
            }
          }
          fs.copyFileSync(sourcePdf, path.join(assetDir, 'source.pdf'))
          const tpl = store.saveTemplate({
            id: tplId, name: tplName, createdAt: new Date().toISOString(),
            sourceName: origName, fileNamePattern: initPattern, spec,
          })
          const bInit = readBindings(tplId)
          bInit.global = { ...(bInit.global || {}), fileNamePattern: initPattern }
          writeBindings(tpl, bInit)
          finishStep(job, '已保存 PDF 原始存档与素材')

          const master = await buildMaster(tpl, job)
          try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
          return {
            templateId: tpl.id, name: tpl.name,
            pages: (master.pages || []).length || spec.pageCount || 1,
            align: master.align,
            blocks: spec.blocks.length, fields: spec.fields.length,
            rounds: authored.transcript.length,
          }
        })

        return json({ ok: true, jobId: job.id, templateId: tplId })
      }

      if (route === '/template' && method === 'POST') {
        const { token, name, images } = await body(request)
        const tmpDir = path.join(tmpRoot, token)
        const specPath = path.join(tmpDir, 'spec.json')
        if (!fs.existsSync(specPath)) return fail('拆解结果已过期，请重新上传')
        const spec = ensureIds(JSON.parse(fs.readFileSync(specPath, 'utf8')))
        const tplId = Store.id('tpl')
        const assetDir = store.assetDir(tplId)
        const decisions = new Map((images || []).map(i => [i.id, i]))

        for (const im of spec.images || []) {
          const decision = decisions.get(im.id) || { mode: 'reuse' }
          const mode = decision.mode || 'reuse'
          let target = null
          try {
            if (mode === 'upload') {
              if (decision.dataBase64) {
                const ext = (decision.fileName || 'img.png').split('.').pop().toLowerCase()
                target = path.join(assetDir, im.id + '.' + ext)
                writeB64(decision.dataBase64, target)
              }
            } else if (mode === 'generate') {
              if (decision.dataText) {
                const dataFile = path.join(assetDir, im.id + '.json')
                fs.writeFileSync(dataFile, decision.dataText, 'utf8')
                target = path.join(assetDir, im.id + '.png')
                await run(path.join(PY, 'make_chart.py'),
                  [dataFile, target, String(im.w), String(im.h)], opts)
              }
            } else {
              target = path.join(assetDir, im.file)
              fs.copyFileSync(path.join(tmpDir, im.file), target)
            }
          } catch (err) {
            target = null
          }
          // 没给素材就留空槽：制作时再补，预览显示占位
          im.file = target ? path.basename(target) : ''
          im.mode = mode
          im.note = decision.note || ''
        }

        try { fs.copyFileSync(path.join(tmpDir, 'source.pdf'), path.join(assetDir, 'source.pdf')) }
        catch {}
        const tpl = store.saveTemplate({
          id: tplId,
          name: String(name || '未命名模板').trim(),
          createdAt: new Date().toISOString(),
          sourceName: spec.sourceName || '',
          spec,
        })
        try { await buildMaster(tpl) }
        catch (err) { console.error('[forecast-studio] 母版渲染失败:', err?.message || err) }
        try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
        return json({ ok: true, template: tpl })
      }

      if (route === '/template/reparse' && method === 'POST') {
        const { id } = await body(request)
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在')
        const assetDir = path.join(root, 'assets', id)
        const srcDocx = path.join(assetDir, 'source.docx')
        const srcPdf = path.join(assetDir, 'source.pdf')
        if (!fs.existsSync(srcDocx) && !fs.existsSync(srcPdf)) {
          return fail('这份模板没有留存原始文件，请重新上传一份 .docx 模板')
        }
        const job = newJob('reparse', tpl.name, {
          templateId: id,
          sourceName: tpl.sourceName || '',
        })

        if (fs.existsSync(srcDocx)) {
          pushStep(job, '扫描原版 Word (OpenXML) 段落、表格与插图结构')
          runJob(job, async () => {
            const dir = fs.mkdtempSync(path.join(tmpRoot, 're-'))
            const scanDir = path.join(dir, 'scan')
            await run(path.join(PY, 'oxml_engine.py'), ['scan', srcDocx, scanDir], opts)
            const scan = JSON.parse(fs.readFileSync(path.join(scanDir, 'scan.json'), 'utf8'))
            finishStep(job, '已扫描原文档结构')

            pushStep(job, 'AI 重新分析预报单结构、可变槽位与标注提示语')
            const author = new SpecAuthor(ctx)
            const authored = await author.authorOxml({
              digest: scan.digest,
              fileName: tpl.sourceName || 'source.docx',
              onRound: (i) => {
                if (i > 0) updateStep(job, 'AI 深度核验结构与可变槽位（第 ' + (i + 1) + ' 轮）')
              },
              answerQuestion: (q, o) => askUser(job, q, o),
            })

            const spec = buildOxmlSpec(scan, authored.semantic)
            finishStep(job, `AI 拆解完成：${(spec.fields || []).length} 个可变字段`)

            pushStep(job, '迁移已有标注规则并更新无损母版')
            for (const im of spec.images || []) {
              const from = im.file ? path.join(scanDir, im.file) : ''
              if (from && fs.existsSync(from)) {
                fs.copyFileSync(from, path.join(assetDir, im.file))
              } else {
                im.file = ''
              }
            }
            const oldSpec = tpl.spec
            const oldBindings = readBindings(id)
            const migrated = migrateBindings(oldSpec, spec, oldBindings)
            tpl.spec = spec
            store.saveTemplate(tpl)
            writeBindings(tpl, migrated)
            finishStep(job, '已迁移标注规则')

            await buildMaster(tpl, job)
            try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
            return {
              templateId: tpl.id, name: tpl.name,
              pages: 1, align: 0,
              blocks: (spec.blocks || []).length, fields: (spec.fields || []).length,
              rounds: authored.transcript.length,
            }
          })
          return json({ ok: true, jobId: job.id })
        }

        const src = srcPdf
        pushStep(job, '提取原稿版面几何、表格与插图')

        runJob(job, async () => {
          const dir = fs.mkdtempSync(path.join(tmpRoot, 're-'))
          const pdf = path.join(dir, 'source.pdf')
          fs.copyFileSync(src, pdf)

          const probeDir = path.join(dir, 'probe')
          await run(path.join(PY, 'probe.py'), [pdf, probeDir], opts)
          const probe = JSON.parse(fs.readFileSync(path.join(probeDir, 'probe.json'), 'utf8'))

          updateStep(job, '整理版面清单：' + probe.lines.length + ' 行文字 · '
            + probe.images.length + ' 张图 · ' + probe.rules.length + ' 条分隔线')
          const digest = await run(path.join(PY, 'digest.py'),
            [path.join(probeDir, 'probe.json')], opts)
          finishStep(job, '提取版面结构：共 ' + ((probe.pages || []).length || 1) + ' 页 · '
            + probe.lines.length + ' 行文字 · ' + probe.images.length + ' 张图')

          pushStep(job, 'AI 按最新海洋业务规则重新拆解')
          const author = new SpecAuthor(ctx)
          const authored = await author.author({
            digest,
            pdfName: tpl.sourceName || path.basename(pdf),
            onRound: (i) => {
              if (i > 0) updateStep(job, 'AI 深度核验版面与字段（第 ' + (i + 1) + ' 轮）')
            },
            answerQuestion: (q, o) => askUser(job, q, o),
          })

          updateStep(job, '校验生成的版面规格')
          const spec = normalizeAiSpec(authored.spec, probe)
          if (!spec.blocks.length) throw new Error('模型没有给出任何可用的版面块')
          finishStep(job, 'AI 拆解完成：识别 ' + spec.blocks.length + ' 个版面块 · '
            + (spec.fields || []).length + ' 个可变项')

          pushStep(job, '迁移已有标注规则与素材')
          // 图片素材重新落盘，沿用原文件的写法
          for (const im of spec.images || []) {
            const from = im.file ? path.join(probeDir, im.file) : ''
            if (from && fs.existsSync(from)) {
              fs.copyFileSync(from, path.join(assetDir, im.file))
            } else {
              im.file = ''
            }
          }

          // 重拆会让块 id 整体顺移：先把旧规则按文本骨架迁到新块上
          const oldSpec = tpl.spec
          const oldBindings = readBindings(id)
          const migrated = migrateBindings(oldSpec, spec, oldBindings)
          tpl.spec = spec
          tpl.sourceName = tpl.sourceName || path.basename(pdf)
          store.saveTemplate(tpl)
          // 迁完之后再按「必须可配置」过滤一遍
          writeBindings(tpl, migrated)
          finishStep(job, '已迁移已有标注规则与素材')

          const master = await buildMaster(tpl, job)
          try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
          return {
            templateId: tpl.id, name: tpl.name,
            pages: (master.pages || []).length, align: master.align,
            blocks: (spec.blocks || []).length, fields: (spec.fields || []).length,
            rounds: authored.transcript.length,
          }
        })

        return json({ ok: true, jobId: job.id })
      }

      if (route === '/template/xml' && method === 'GET') {
        const id = url.searchParams.get('id')
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在', 404)
        const docx = path.join(root, 'assets', id, 'master', 'master.docx')
        if (!fs.existsSync(docx)) return fail('母版还没生成，先重新渲染一次')
        const out = path.join(root, 'assets', id, 'master', 'blocks.json')
        try {
          const stdout = await run(path.join(PY, 'docx_blocks.py'), [docx, out], opts)
          const doc = JSON.parse(fs.readFileSync(out, 'utf8'))
          return json({ ok: true, doc, builtAt: tpl.master?.builtAt || null })
        } catch (e) {
          return fail('解析母版失败：' + String(e.message || e))
        }
      }

      if (route === '/template/bindings' && method === 'GET') {
        const id = url.searchParams.get('id')
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在', 404)
        healTemplateSpec(tpl)
        const b = readBindings(id)
        const effPattern = effectiveFileNamePattern(tpl, b)
        return json({
          ok: true, bindings: b, memory: compileMemory(tpl, b),
          effectiveFileNamePattern: effPattern,
          previewFileName: resolveDraftFileBaseName({ tpl, bindings: b, draft: {}, previewSample: true }),
          counts: countConfigured(tpl.spec, b),
          schemaInfo: (() => {
            const f = path.join(root, 'assets', id, 'schema.json')
            if (!fs.existsSync(f)) return null
            try {
              const j = JSON.parse(fs.readFileSync(f, 'utf8'))
              return {
                profileId: j.profileId || '',
                updatedAt: j.updatedAt || '',
                tableCount: (j.tables || []).length,
                schemaCount: (j.schemas || []).length,
              }
            } catch { return null }
          })(),
          blocks: (tpl.spec.blocks || []).map(x => ({
            id: x.id, kind: x.kind, role: x.role, page: x.page,
            ytop: x.ytop, x0: x.x0, x1: x.x1, ybot: x.ybot,
            text: x.kind === 'text' ? x.text : undefined,
            configurable: isConfigurable(x),
            configured: isConfigured(x, b),
            groupId: x.groupId || x.id,
            ruleKey: x.groupId || x.id,
            part: x.part || '',
            xpath: x.xpath || '',
            altXpath: x.altXpath || '',
            aiInsight: x.aiInsight || '',
            suggestedPrompts: Array.isArray(x.suggestedPrompts) ? x.suggestedPrompts : [],
            headerRows: x.headerRows || 1,
            emptyCols: Array.isArray(x.emptyCols) ? x.emptyCols : [],
            fields: x.kind === 'text' ? fieldKeysOf(x) : undefined,
            fieldMeta: x.kind === 'text'
              ? fieldKeysOf(x).map((k) => {
                const f = (tpl.spec.fields || []).find(y => y.key === k) || {}
                return { key: k, label: f.label || k, sample: f.sample || '' }
              })
              : undefined,
            columns: x.kind === 'table' ? tableHeaderCells(x) : undefined,
            imageId: x.kind === 'image' ? x.imageId : undefined,
            defaultMode: x.kind === 'image'
              ? (x.defaultMode || ((tpl.spec.images || []).find(im => im.id === x.imageId)?.mode) || 'reuse')
              : undefined,
          })),
        })
      }

      if (route === '/template/binding' && method === 'POST') {
        const { id, blockId, binding } = await body(request)
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在')
        if (!blockId) return fail('缺少 blockId')
        ensureIds(tpl.spec)
        const b = readBindings(id)
        b.blocks = b.blocks || {}
        // 续表共用一条规则：统一落到 groupId 上
        const target = (tpl.spec.blocks || []).find(x => x.id === blockId)
        const key = target ? (target.groupId || target.id) : blockId
        // 整条替换，不做浅合并：否则删掉的字段还会留在旧对象里
        if (binding === null || binding === undefined) delete b.blocks[key]
        else b.blocks[key] = { ...binding }
        const saved = writeBindings(tpl, b)
        return json({
          ok: true, ruleKey: key, binding: saved.bindings.blocks[key] || null,
          counts: countConfigured(tpl.spec, saved.bindings),
          configured: target ? isConfigured(target, saved.bindings) : false,
        })
      }

      if (route === '/template/binding/ai' && method === 'POST') {
        const { id, blockId, text } = await body(request)
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在')
        ensureIds(tpl.spec)
        const block = (tpl.spec.blocks || []).find(x => x.id === blockId)
        if (!block) return fail('找不到这个块')
        if (!String(text || '').trim()) return fail('请先用一句话描述取数规则')
        const schema = (() => {
          const f = path.join(root, 'assets', id, 'schema.json')
          if (!fs.existsSync(f)) return null
          try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null }
        })()
        const job = newJob('binding-ai', '解析规则 · ' + blockId)

        runJob(job, async () => {
          pushStep(job, schema ? 'AI 结合已探查的库结构解析' : 'AI 解析取数规则')
          const author = new SpecAuthor(ctx)
          const prompt = blockContext(tpl, block, schema)
            + '\n\n用户对这块的描述：' + String(text).trim()
            + '\n\n请输出 JSON。'
          const raw = await author.complete(prompt, undefined, BINDING_SYSTEM)
          const parsed = extractJson(raw.text) || {}
          if (parsed.needConfirm) {
            return { needConfirm: parsed.needConfirm, raw: raw.text.slice(0, 300) }
          }
          if (!parsed.binding) {
            return { needConfirm: { question: '没听明白，换个说法？', options: [] },
              raw: raw.text.slice(0, 300) }
          }
          return { binding: parsed.binding }
        })

        return json({ ok: true, jobId: job.id })
      }

      if (route === '/template/file' && method === 'POST') {
        const { id, name, text, dataBase64 } = await body(request)
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在')
        const safe = safeName(String(name || 'data.txt'))
        const dir = filesDir(id)
        fs.mkdirSync(dir, { recursive: true })
        let content = String(text || '')
        if (!content && dataBase64) {
          const raw = String(dataBase64).replace(/^data:[^,]*,/, '')
          content = Buffer.from(raw, 'base64').toString('utf8')
        }
        if (!content.trim()) return fail('文件是空的')
        const savedAs = safe
        fs.writeFileSync(path.join(dir, savedAs), content, 'utf8')
        let meta = {}
        try {
          const j = JSON.parse(await run(path.join(PY, 'textsrc.py'),
            [path.join(dir, savedAs)], opts))
          meta = { columns: j.columns, rowCount: j.rowCount }
        } catch { /* 解析失败不影响绑定 */ }
        const b = readBindings(id)
        b.files = (b.files || []).filter(x => x.savedAs !== savedAs)
        b.files.push({
          name: String(name || savedAs), savedAs, addedAt: new Date().toISOString(), ...meta,
        })
        const saved = writeBindings(tpl, b)
        return json({ ok: true, files: saved.bindings.files,
          columns: meta.columns || [], rowCount: meta.rowCount || 0 })
      }

      if (route === '/template/file/delete' && method === 'POST') {
        const { id, savedAs } = await body(request)
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在')
        const fp = path.join(filesDir(id), String(savedAs || ''))
        if (fs.existsSync(fp)) fs.unlinkSync(fp)
        const b = readBindings(id)
        b.files = (b.files || []).filter(x => x.savedAs !== savedAs)
        const saved = writeBindings(tpl, b)
        return json({ ok: true, files: saved.bindings.files })
      }

      if (route === '/template/schema' && method === 'POST') {
        const { id, profileId, data } = await body(request)
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在')
        const dir = path.join(root, 'assets', id)
        fs.mkdirSync(dir, { recursive: true })
        const payload = {
          profileId: profileId || '', updatedAt: new Date().toISOString(),
          ...(data || {}),
        }
        fs.writeFileSync(path.join(dir, 'schema.json'), JSON.stringify(payload, null, 1), 'utf8')
        return json({ ok: true, profileId: payload.profileId,
          tables: (payload.tables || []).length })
      }

      if (route === '/template/schema' && method === 'GET') {
        const id = url.searchParams.get('id')
        const f = path.join(root, 'assets', id, 'schema.json')
        if (!fs.existsSync(f)) return json({ ok: true, schema: null })
        try { return json({ ok: true, schema: JSON.parse(fs.readFileSync(f, 'utf8')) }) }
        catch { return json({ ok: true, schema: null }) }
      }

      if (route === '/template/memory/edit' && method === 'POST') {
        const { id, global, history, templateName } = await body(request)
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在')
        let tplChanged = false
        if (typeof templateName === 'string' && templateName.trim() && templateName.trim() !== tpl.name) {
          tpl.name = templateName.trim()
          tplChanged = true
        }
        const b = readBindings(id)
        if (global) {
          b.global = { ...(b.global || {}), ...global }
          if (typeof global.fileNamePattern === 'string') {
            tpl.fileNamePattern = global.fileNamePattern.trim()
            tplChanged = true
          }
        }
        if (tplChanged) store.saveTemplate(tpl)
        if (Array.isArray(history)) b.history = history.filter(x => x && x.text)
        const saved = writeBindings(tpl, b)
        return json({
          ok: true,
          memory: saved.memory,
          bindings: saved.bindings,
          effectiveFileNamePattern: effectiveFileNamePattern(tpl, saved.bindings),
          templateName: tpl.name,
        })
      }

      if (route === '/template/memory' && method === 'GET') {
        const id = url.searchParams.get('id')
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在', 404)
        return json({ ok: true, memory: compileMemory(tpl, readBindings(id)) })
      }

      if (route === '/template/chat' && method === 'POST') {
        const { id, message, history } = await body(request)
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在')
        if (!String(message || '').trim()) return fail('请先说要改什么')
        const job = newJob('coedit', tpl.name + ' · 改版')

        runJob(job, async () => {
          ensureIds(tpl.spec)
          tpl.__oldSpec = JSON.parse(JSON.stringify(tpl.spec))
          pushStep(job, 'AI 理解修改要求')
          const author = new SpecAuthor(ctx)
          const complete = async (prompt, system) => (await author.complete(prompt, undefined, system)).text
          const res = await revise(tpl.spec, String(message).trim(), complete, Array.isArray(history) ? history : [])
          if (!res.ok) {
            delete tpl.__oldSpec
            if (res.needConfirm) {
              finishStep(job, '等待用户进一步确认')
              return {
                templateId: tpl.id,
                onlyReply: true,
                reply: String(res.needConfirm.question || '请确认具体要调整的位置：'),
                options: Array.isArray(res.needConfirm.options) ? res.needConfirm.options : [],
              }
            }
            if (res.reply) {
              finishStep(job, 'AI 已回复说明')
              return {
                templateId: tpl.id,
                onlyReply: true,
                reply: String(res.reply),
                options: [],
              }
            }
            const base = res.reason || '没有产生任何改动'
            const raw = res.raw ? '（模型输出：' + res.raw + '）' : ''
            const skip = res.skipped && res.skipped.length
              ? '；跳过：' + res.skipped.map(x => x.op + '(' + (x.reason || '') + ')').join('、')
              : ''
            throw new Error(base + skip + raw)
          }
          pushStep(job, '已改：' + res.applied.join('、'))
          {
            const before = tpl.__oldSpec || null
            delete tpl.__oldSpec
            const migrated = before
              ? migrateBindings(before, tpl.spec, readBindings(tpl.id)) : null
            store.saveTemplate(tpl)
            writeBindings(tpl, migrated || readBindings(tpl.id))
          }
          pushStep(job, '重建母版并对齐')
          const master = await buildMaster(tpl, job)
          return {
            templateId: tpl.id, applied: res.applied,
            skipped: res.skipped, pages: (master.pages || []).length,
            align: master.align,
          }
        })

        return json({ ok: true, jobId: job.id })
      }

      if (route === '/template/preview' && method === 'POST') {
        const { id } = await body(request)
        const tpl = store.getTemplate(id)
        if (!tpl) return fail('模板不存在')
        const master = await buildMaster(tpl)
        const stamp = Date.now()
        return json({
          ok: true, builtAt: master.builtAt,
          pages: (master.pages || []).map(rel =>
            `${PREFIX}/tfile/${id}/${encodeURIComponent(rel)}?t=${stamp}`),
          docxUrl: `${PREFIX}/tfile/${id}/${encodeURIComponent(master.docx)}`,
        })
      }

      if (route.startsWith('/tfile/') && method === 'GET') {
        const parts = route.split('/')
        const tplId = parts[2]
        const rel = decodeURIComponent(parts.slice(3).join('/'))
        const base = path.join(root, 'assets', tplId)
        const resolved = path.resolve(path.join(base, rel))
        if (!resolved.startsWith(path.resolve(base))) return fail('非法路径', 400)
        return serve(resolved)
      }

      if (route === '/template/delete' && method === 'POST') {
        const { id } = await body(request)
        store.deleteTemplate(id)
        return json({ ok: true })
      }

      if (route === '/template/image' && method === 'POST') {
        const { templateId, imageId, dataBase64, fileName, dataText } = await body(request)
        const tpl = store.getTemplate(templateId)
        if (!tpl) return fail('模板不存在')
        const im = (tpl.spec.images || []).find(i => i.id === imageId)
        if (!im) return fail('图片槽位不存在')
        const assetDir = store.assetDir(templateId)
        if (dataText) {
          const dataFile = path.join(assetDir, imageId + '.json')
          fs.writeFileSync(dataFile, dataText, 'utf8')
          const png = path.join(assetDir, imageId + '.png')
          await run(path.join(PY, 'make_chart.py'),
            [dataFile, png, String(im.w), String(im.h)], opts)
          im.file = path.basename(png)
        } else {
          const ext = (fileName || 'img.png').split('.').pop().toLowerCase()
          const target = path.join(assetDir, imageId + '.' + ext)
          writeB64(dataBase64, target)
          im.file = path.basename(target)
        }
        im.assetPath = im.file
        store.saveTemplate(tpl)
        return json({ ok: true, image: im, url: `${PREFIX}/img/${templateId}/${imageId}?t=${Date.now()}` })
      }

      if (route.startsWith('/img/') && method === 'GET') {
        const parts = route.split('/')
        const templateId = parts[2]
        const imageId = parts[3]
        const tpl = store.getTemplate(templateId)
        const im = tpl && (tpl.spec.images || []).find(i => i.id === imageId)
        if (!im) return fail('图片不存在', 404)
        return serve(path.join(root, 'assets', templateId, im.file))
      }

      // ---------------- 制作 ----------------
      if (route === '/draft/produce' && method === 'POST') {
        const payload = await body(request)
        const ids = Array.isArray(payload.templateIds) && payload.templateIds.length
          ? payload.templateIds : [payload.templateId].filter(Boolean)
        let baseDate = String(payload.baseDate || '').trim()
        let releaseTime = String(payload.releaseTime || '').trim()
        if (payload.releaseAt && (!baseDate || !releaseTime)) {
          const parts = String(payload.releaseAt).trim().split(/[T\s]+/)
          if (!baseDate && parts[0]) baseDate = parts[0]
          if (!releaseTime && parts[1]) releaseTime = parts[1].slice(0, 5)
        }
        const releaseAt = formatReleaseAt(baseDate, releaseTime)
        const scenarioId = payload.scenarioId || ''
        const files = Array.isArray(payload.files) ? payload.files : []
        if (!ids.length) return fail('没有选中模板')

        const jobsOut = []
        for (const templateId of ids) {
          const tpl = store.getTemplate(templateId)
          if (!tpl) continue
          ensureIds(tpl.spec)
          const bindings = readBindings(tpl.id)
          const now = new Date().toISOString()
          const startedMs = Date.now()
          const initOutName = resolveDraftFileBaseName({ tpl, bindings, draft: { baseDate, releaseTime } })
          const draft = {
            id: Store.id('dr'), scenarioId, templateId, templateName: tpl.name,
            title: initOutName,
            outputName: initOutName,
            oxml: !!(tpl.spec && tpl.spec.oxml),
            fromProduce: true,
            pageCount: (tpl.spec && tpl.spec.pageCount) || (tpl.spec.pages || []).length || 0,
            createdAt: now, updatedAt: now, baseDate, releaseTime, releaseAt,
            values: {}, tables: {}, images: {}, blockOverrides: {},
            sourceFiles: [], status: 'producing', docx: null, pdf: null, pages: [],
            produceLog: {
              phase: 'running', startedAt: startedMs, finishedAt: null, error: null, steps: [],
            },
          }
          store.saveDraft(draft)
          const job = newJob('produce', tpl.name + (releaseAt ? ' · ' + releaseAt : ''))
          job.templateId = tpl.id
          job.draftId = draft.id
          jobsOut.push({ jobId: job.id, draftId: draft.id, templateId: tpl.id })

          const pStep = (label) => {
            pushStep(job, label)
            draft.produceLog.steps = job.steps.map(s => ({ ...s }))
            store.saveDraft(draft)
          }
          const pFinish = (label) => {
            finishStep(job, label)
            draft.produceLog.steps = job.steps.map(s => ({ ...s }))
            store.saveDraft(draft)
          }

          runJob(job, async () => {
            try {
              pStep('读取制作规范')
              const memory = compileMemory(tpl, bindings)
              const outDir = store.outDir(draft.id)
              fs.mkdirSync(outDir, { recursive: true })
              pFinish('已读取制作规范')

              pStep('定位数据文件并按预报发布时间提取有效时段')
              const summaries = []
              const dateArgs = baseDate ? ['--date', String(baseDate)] : []
              for (const f of files) {
                const ext = path.extname(f.name || '') || '.txt'
                const fp = path.join(outDir, 'src_' + summaries.length + ext)
                fs.writeFileSync(fp, String(f.text || ''), 'utf8')
                try {
                  const j = JSON.parse(await run(path.join(PY, 'textsrc.py'), [fp, ...dateArgs], opts))
                  summaries.push(formatSrcSummary(j, f.name, '本次上传'))
                } catch (e) {
                  summaries.push({ name: f.name, role: '本次上传', error: '解析失败' })
                }
              }
              summaries.push(...await collectSourceFiles(tpl, bindings, baseDate))
              draft.sourceFiles = summaries.map(x => x.name)
              const matchedFileCnt = summaries.filter(x => x.matchedRows && x.matchedRows.length).length
              pFinish(`已就绪 ${summaries.length} 份数据文件`
                + (matchedFileCnt ? `（其中 ${matchedFileCnt} 份精准命中 ${releaseAt || baseDate} 前后时段数据）` : ''))

              const author = new SpecAuthor(ctx)
              const fields = buildFieldContexts(tpl, bindings)
              const tableSpecs = buildTableSpecs(tpl, bindings)
              const schema = readSchema(tpl.id)

              let dbData = {}
              let agentValues = {}
              let agentTables = {}
              let agentSeries = {}
              let agentNote = ''

              if (hasDbTools() && needsDb(tpl, bindings)) {
                pStep('AI 自主查库：找连接 → 找表 → 读结构 → 查询')
                const agent = await runDbAgent({
                  task: dbTaskFor(tpl, bindings, baseDate, releaseTime),
                  complete: async (p2, sys) => (await author.complete(p2, undefined, sys)).text,
                  runTool: runHostTool,
                  maxTurns: 10,
                  onStep: label => pStep('自主查库 · ' + label),
                })
                if (agent.ok) {
                  agentValues = agent.values || {}
                  agentTables = agent.tables || {}
                  agentSeries = agent.series || {}
                  agentNote = agent.explain || ''
                  dbData = {
                    agent,
                    values: agentValues,
                    tables: agentTables,
                    series: agentSeries,
                    explain: agentNote,
                  }
                  draft.dbTrace = { calls: agent.calls.length, explain: agentNote }
                  pStep('查库完成：' + Object.keys(agentValues).length + ' 个值'
                    + (agent.missing && agent.missing.length
                      ? '，' + agent.missing.length + ' 项没查到' : ''))
                  pFinish()
                  if (agent.missing && agent.missing.length) {
                    draft.dbMissing = agent.missing
                  }
                } else {
                  pStep('自动查库没走通：' + (agent.error || ''))
                  pFinish()
                  draft.dbError = agent.error || ''
                }
              } else if (!hasDbTools()) {
                pStep('AI 规划取数')
                const planRaw = await author.complete(
                  planPrompt({ memory, files: summaries, schema, fields }),
                  undefined, PLAN_SYSTEM)
                const plan = parseModelJson(planRaw.text) || { queries: [] }
                const queries = Array.isArray(plan.queries) ? plan.queries : []
                if (queries.length) {
                  pStep('等待查询数据库（' + queries.length + ' 条）')
                  dbData = await askForData(job, queries)
                }
                pFinish()
              } else {
                pStep('该模板无需查库，直接从文件与规则取数')
                pFinish()
              }

              pStep('AI 填写可变字段与数据表')
              const fillRaw = await author.complete(
                fillPrompt({ memory, files: summaries, dbData, fields, tableSpecs, baseDate, releaseTime }),
                undefined, FILL_SYSTEM)
              const filled = parseModelJson(fillRaw.text) || {}

              const normTables = {}
              for (const [tk, tv] of Object.entries({ ...(filled.tables || {}), ...agentTables })) {
                const arr = Array.isArray(tv) ? tv : (tv && Array.isArray(tv.rows) ? tv.rows : null)
                if (arr && arr.length) normTables[tk] = arr
              }
              draft.values = { ...(filled.values || {}), ...agentValues }
              draft.tables = normTables
              pFinish(`已填入 ${Object.keys(draft.values).length} 个字段 · ${Object.keys(draft.tables).length} 张数据表`)

              const charts = { ...(filled.images || {}) }
              for (const [imageId, sr] of Object.entries(agentSeries)) {
                if (charts[imageId] && charts[imageId].chart) continue
                if (!sr || !Array.isArray(sr.y) || !sr.y.length) continue
                charts[imageId] = {
                  chart: {
                    x: Array.isArray(sr.x) && sr.x.length ? sr.x : sr.y.map((_, i) => String(i + 1)),
                    y: sr.y.map(Number),
                    title: sr.note || '',
                    kind: 'line',
                  },
                }
              }
              const generated = {}
              const chartEntries = Object.entries(charts).filter(([, cfg]) => cfg && cfg.chart)
              if (chartEntries.length) {
                pStep('按数据绘制配图（' + chartEntries.length + ' 张）')
                for (const [imageId, cfg] of chartEntries) {
                  const specFile = path.join(outDir, 'chart_' + imageId + '.json')
                  const png = path.join(outDir, 'chart_' + imageId + '.png')
                  try {
                    fs.writeFileSync(specFile,
                      JSON.stringify({ ...cfg.chart, out: png }, null, 1), 'utf8')
                    await run(path.join(PY, 'chart.py'), [specFile, png], opts)
                    generated[imageId] = png
                  } catch (e) {
                    draft.chartError = '作图失败：' + String((e && e.message) || e)
                  }
                }
                pFinish()
              }

              pStep('渲染本期初稿文档')
              const fillMissing = Array.isArray(filled.missing) ? filled.missing.map(String) : []
              const dbMissing = Array.isArray(draft.dbMissing) ? draft.dbMissing.map(String) : []
              const rawMissing = fillMissing.slice()
              const seenMissing = new Set()
              const normKey = (t) => String(t)
                .replace(/^\s*(?:(?:f|b|t|im)\d{1,3}\s*[/\\、,，\s]*)+\.?\s*[:：]\s*/, '')
                .replace(/\b(?:f|b|t|im)\d{1,3}\b/g, '')
                .replace(/[\s\u3000：:、，,。；;]/g, '')
                .slice(0, 40)
              for (const m of fillMissing) seenMissing.add(normKey(m))
              for (const m of dbMissing) {
                const k = normKey(m)
                if (!k || seenMissing.has(k)) continue
                seenMissing.add(k)
                rawMissing.push(m)
              }
              const filledKeys = new Set(Object.keys(draft.values)
                .filter(k => draft.values[k] !== '' && draft.values[k] != null))
              const filledTbls = new Set(Object.keys(draft.tables))
              const seenText = new Set()
              draft.missing = rawMissing.filter((line) => {
                const key = (String(line).match(/\bf\d+\b/) || [])[0]
                if (key && filledKeys.has(key)) return false
                const tkey = (String(line).match(/\bt\d+\b/) || [])[0]
                if (tkey && filledTbls.has(tkey)) return false
                const text = String(line)
                const k = normKey(text)
                if (k && seenText.has(k)) return false
                if (k) seenText.add(k)
                return true
              })
              draft.fill = {
                files: summaries.length,
                dbCalls: draft.dbTrace ? draft.dbTrace.calls : 0,
              }
              const res = await renderDraft(draft, tpl, generated)
              // renderDraft 会把 draft.status 改为 rendered，保持 producing 直至审校研判完成
              draft.status = 'producing'
              store.saveDraft(draft)
              pFinish('初稿文档已生成')

              pStep('AI 前后期对比与内部一致性研判')
              const history = reviewHistory(tpl, draft.id)
              const reviewBlocks = (tpl.spec.blocks || [])
                .filter(b => b.kind === 'text')
                .map(b => ({
                  where: b.role || '正文',
                  text: String(b.text || '').replace(/\{\{\w+\}\}/g,
                    k => (draft.values || {})[k.slice(2, -2)] || '…'),
                }))
              draft.review = await makeReview(author, {
                draft, history, templateName: tpl.name, fields, blocks: reviewBlocks,
              }, draft.pdf ? path.join(outDir, draft.pdf) : '')
              pFinish('AI 研判完成，初稿已就绪待审校')

              draft.namedValues = buildNamedValues(fields, draft.values, tpl.spec.blocks)
              draft.specBuiltAt = (tpl.master && tpl.master.builtAt) || ''
              draft.status = 'pending_review'
              draft.produceLog.phase = 'done'
              draft.produceLog.finishedAt = Date.now()
              draft.produceLog.steps = job.steps.map(s => ({ ...s, status: 'done' }))
              draft.updatedAt = new Date().toISOString()
              store.saveDraft(draft)
              return {
                draftId: draft.id, templateId: tpl.id, pages: res.pages.length,
                missing: draft.missing, review: draft.review ? draft.review.markdown : '',
              }
            } catch (err) {
              draft.status = 'failed'
              draft.produceLog.phase = 'failed'
              draft.produceLog.error = String(err?.message || err)
              draft.produceLog.finishedAt = Date.now()
              draft.produceLog.steps = job.steps.map(s => ({ ...s }))
              store.saveDraft(draft)
              throw err
            }
          })
        }
        if (!jobsOut.length) return fail('选中的模板都不存在了')
        return json({ ok: true, jobs: jobsOut, jobId: jobsOut[0].jobId,
          draftId: jobsOut[0].draftId })
      }

      if (route === '/generate' && method === 'POST') {
        const { scenarioId, templateId, text } = await body(request)
        const tpl = store.getTemplate(templateId)
        if (!tpl) return fail('模板不存在')
        const fields = tpl.spec.fields || []
        const first = fields.find(f => f.label === '日期')
        const draft = {
          id: Store.id('dr'),
          scenarioId,
          templateId,
          templateName: tpl.name,
          title: (text || '').slice(0, 40) || tpl.name,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          values: {},
          tables: {},
          text: text || '',
          status: 'draft',
          summary: first ? '' : '',
          docx: null, pdf: null, pages: [],
        }
        const res = fillFromText(text || '', fields, {})
        draft.values = stripUnits(res.values, fields, tpl.spec.blocks)
        // 日期字段按上下文归位：实况日期跟「时间」走，预测日期跟「时段」走
        refineDates(draft.values, fields, tpl.spec.blocks, res.pool['日期'] || [])
        // 年份字段没给值时按当年补，免得留下【2026】这种占位
        const year = String(new Date().getFullYear())
        for (const f of fields) {
          if (!draft.values[f.key] && /^(19|20)\d{2}$/.test(String(f.sample))) {
            draft.values[f.key] = year
          }
        }
        // 不是靠自然语言填的那类字段（高程、电话等），直接沿用原值，不加【】
        for (const f of fields) {
          if (!draft.values[f.key] && !SEMANTIC.has(f.label)) {
            draft.values[f.key] = f.sample
          }
        }
        draft.filled = res.filled
        draft.missing = res.missing
        draft.title = makeTitle(tpl, res.values, text)
        store.saveDraft(draft)
        return json({ ok: true, draft, template: tpl })
      }

      if (route === '/draft/values' && method === 'POST') {
        const { id, values, text } = await body(request)
        const draft = store.getDraft(id)
        if (!draft) return fail('记录不存在')
        if (values) draft.values = values
        if (text !== undefined) draft.text = text
        store.saveDraft(draft)
        return json({ ok: true, draft })
      }

      if (route === '/draft/rename' && method === 'POST') {
        const { id, customFileName } = await body(request)
        const draft = store.getDraft(id)
        if (!draft) return fail('记录不存在')
        const tpl = store.getTemplate(draft.templateId)
        if (!tpl) return fail('模板不存在')
        const trimmed = String(customFileName || '').trim()
        if (trimmed) draft.customFileName = sanitizeOutputBaseName(trimmed, '')
        else delete draft.customFileName

        const nextBase = resolveDraftFileBaseName({
          tpl,
          bindings: readBindings(tpl.id),
          draft,
        })
        const outDir = store.outDir(draft.id)
        if (draft.docx && draft.docx !== nextBase + '.docx') {
          const oldDocx = path.join(outDir, draft.docx)
          const newDocx = path.join(outDir, nextBase + '.docx')
          try {
            if (fs.existsSync(oldDocx)) fs.renameSync(oldDocx, newDocx)
            draft.docx = nextBase + '.docx'
          } catch {}
        }
        if (draft.pdf && draft.pdf !== nextBase + '.pdf') {
          const oldPdf = path.join(outDir, draft.pdf)
          const newPdf = path.join(outDir, nextBase + '.pdf')
          try {
            if (fs.existsSync(oldPdf)) fs.renameSync(oldPdf, newPdf)
            draft.pdf = nextBase + '.pdf'
          } catch {}
        }
        draft.outputName = nextBase
        draft.title = nextBase
        store.saveDraft(draft)
        return json({ ok: true, draft })
      }

      if (route === '/draft/table' && method === 'POST') {
        const { id, dataKey, csvText, rows } = await body(request)
        const draft = store.getDraft(id)
        if (!draft) return fail('记录不存在')
        const tpl = store.getTemplate(draft.templateId)
        const block = tpl && (tpl.spec.blocks || []).find(
          b => b.kind === 'table' && b.dataKey === dataKey)
        if (!block) return fail('这份模板里没有这张表')
        let matrix = []
        if (Array.isArray(rows) && rows.length) {
          matrix = rows.map(r => r.map(c => (c == null ? '' : String(c))))
        } else if (typeof csvText === 'string' && csvText.trim()) {
          matrix = csvText.replace(/\r/g, '').split('\n')
            .map(line => line.trim())
            .filter(line => line)
            .map(line => line.split(/[\t,]/).map(c => c.trim()))
        }
        if (!matrix.length) return fail('没有解析到数据行')
        const width = Math.max(...matrix.map(r => r.length))
        matrix = matrix.map(r => r.concat(Array(width - r.length).fill('')))
        draft.tables = draft.tables || {}
        draft.tables[dataKey] = matrix
        store.saveDraft(draft)
        return json({
          ok: true, dataKey, rows: matrix.length, cols: width, preview: matrix.slice(0, 4),
        })
      }

      if (route === '/draft/image' && method === 'POST') {
        const { id, imageId, dataBase64, dataText, fileName } = await body(request)
        const draft = store.getDraft(id)
        if (!draft) return fail('记录不存在')
        const tpl = store.getTemplate(draft.templateId)
        if (!tpl) return fail('模板已删除')
        const im = (tpl.spec.images || []).find(i => i.id === imageId)
        if (!im) return fail('图片槽位不存在')
        const dir = store.outDir(id)
        draft.images = draft.images || {}
        if (dataText) {
          const dataFile = path.join(dir, imageId + '.json')
          fs.writeFileSync(dataFile, dataText, 'utf8')
          const png = path.join(dir, imageId + '.png')
          await run(path.join(PY, 'make_chart.py'),
            [dataFile, png, String(im.w), String(im.h)], opts)
          draft.images[imageId] = path.basename(png)
        } else if (dataBase64) {
          const ext = (fileName || 'img.png').split('.').pop().toLowerCase()
          const target = path.join(dir, imageId + '.' + ext)
          writeB64(dataBase64, target)
          draft.images[imageId] = path.basename(target)
        } else {
          return fail('没有收到图片或数据')
        }
        store.saveDraft(draft)
        return json({
          ok: true, draft,
          url: `${PREFIX}/file/${id}/${encodeURIComponent(draft.images[imageId])}?t=${Date.now()}`,
        })
      }

      if (route === '/draft/confirm' && method === 'POST') {
        const { id, html } = await body(request)
        const draft = store.getDraft(id)
        if (!draft) return fail('记录不存在')
        const tpl = store.getTemplate(draft.templateId)
        if (!tpl) return fail('模板已删除')
        const isOxml = !!(tpl.spec && tpl.spec.oxml)
        const outDir = store.outDir(id)
        // 定稿时重新产出最新 .docx，确保全部最新填充值与版式修正落地
        await renderDraft(draft, tpl)
        if (isOxml && html && String(html).trim()) {
          const pdfName = String(draft.docx || (id + '.docx')).replace(/\.docx$/i, '') + '.pdf'
          const pdfAbs = path.join(outDir, pdfName)
          try {
            await htmlToPdf(html, pdfAbs, opts)
            draft.pdf = pdfName
          } catch (e) {
            draft.pdfError = String((e && e.message) || e)
          }
        }
        draft.status = 'confirmed'
        draft.confirmedAt = new Date().toISOString()
        draft.updatedAt = draft.confirmedAt
        store.saveDraft(draft)
        return json({
          ok: true, draft,
          docxUrl: draft.docx ? `${PREFIX}/file/${id}/${encodeURIComponent(draft.docx)}?download=1` : null,
          pdfUrl: draft.pdf ? `${PREFIX}/file/${id}/${encodeURIComponent(draft.pdf)}?download=1` : null,
        })
      }

      if (route === '/draft/export-pdf' && method === 'POST') {
        const { id, html } = await body(request)
        const draft = store.getDraft(id)
        if (!draft) return fail('记录不存在')
        const tpl = store.getTemplate(draft.templateId)
        if (!tpl) return fail('模板已删除')
        const outDir = store.outDir(id)
        // 同步刷新一次最新 .docx（顺带升级旧期次的横线环绕修正）
        const prevStatus = draft.status
        await renderDraft(draft, tpl)
        if (prevStatus) draft.status = prevStatus
        const pdfName = String(draft.docx || (id + '.docx')).replace(/\.docx$/i, '') + '.pdf'
        const pdfAbs = path.join(outDir, pdfName)
        if (html && String(html).trim()) {
          await htmlToPdf(html, pdfAbs, opts)
        } else {
          await convertToPdf(path.join(outDir, draft.docx), pdfAbs)
        }
        draft.pdf = pdfName
        draft.updatedAt = new Date().toISOString()
        store.saveDraft(draft)
        return json({
          ok: true,
          pdf: pdfName,
          pdfUrl: `${PREFIX}/file/${id}/${encodeURIComponent(pdfName)}?download=1&t=${Date.now()}`,
        })
      }

      if (route === '/draft/review' && method === 'POST') {
        const { id } = await body(request)
        const draft = store.getDraft(id)
        if (!draft) return fail('记录不存在')
        const tpl = store.getTemplate(draft.templateId)
        if (!tpl) return fail('模板已删除')
        const job = newJob('review', '重新研判 · ' + (draft.templateName || ''))
        runJob(job, async () => {
          pushStep(job, '汇总体检前几期数据')
          const history = reviewHistory(tpl, draft.id)
          pushStep(job, 'AI 对比研判')
          const author = new SpecAuthor(ctx)
          const fields = buildFieldContexts(tpl, readBindings(tpl.id))
          const reviewBlocks = (tpl.spec.blocks || [])
            .filter(b => b.kind === 'text')
            .map(b => ({
              where: b.role || '正文',
              text: String(b.text || '').replace(/\{\{\w+\}\}/g,
                k => (draft.values || {})[k.slice(2, -2)] || '…'),
            }))
          draft.review = await makeReview(author, {
            draft, history, templateName: tpl.name, fields, blocks: reviewBlocks,
          }, draft.pdf ? path.join(store.outDir(draft.id), draft.pdf) : '')
          store.saveDraft(draft)
          if (draft.review.error) throw new Error(draft.review.error)
          return { draftId: draft.id, markdown: draft.review.markdown }
        })
        return json({ ok: true, jobId: job.id })
      }

      if (route === '/draft/delete' && method === 'POST') {
        const { id } = await body(request)
        store.deleteDraft(id)
        try { fs.rmSync(store.outDir(id), { recursive: true, force: true }) } catch {}
        return json({ ok: true })
      }

      if (route === '/draft/render' && method === 'POST') {
        const { id } = await body(request)
        const draft = store.getDraft(id)
        if (!draft) return fail('记录不存在')
        const tpl = store.getTemplate(draft.templateId)
        if (!tpl) return fail('模板已删除，无法生成')
        const res = await renderDraft(draft, tpl)
        return json({ ok: true, draft: res.draft, docxUrl: res.docxUrl,
          pdfUrl: res.pdfUrl, pages: res.pages })
      }

      if (route === '/draft/feedback' && method === 'POST') {
        const { id, message } = await body(request)
        const draft = store.getDraft(id)
        if (!draft) return fail('记录不存在')
        const cleanMsg = String(message || '').trim()
        if (!cleanMsg) return fail('请先说要改哪里')
        const tpl = store.getTemplate(draft.templateId)
        if (!tpl) return fail('模板已删除')

        draft.chatLog = Array.isArray(draft.chatLog) ? draft.chatLog : []
        const userMsgEntry = {
          id: Store.id('msg'),
          role: 'user',
          text: cleanMsg,
          at: new Date().toISOString(),
        }
        draft.chatLog.push(userMsgEntry)
        store.saveDraft(draft)

        const job = newJob('feedback', '对话修改 · ' + tpl.name)
        job.draftId = draft.id

        const fStep = (label) => {
          for (const s of job.steps) s.status = 'done'
          job.steps.push({ label, status: 'running', at: Date.now() })
          job.updatedAt = Date.now()
        }
        const fFinish = (overrideLabel) => {
          const last = job.steps[job.steps.length - 1]
          if (last) {
            if (overrideLabel) last.label = overrideLabel
            last.status = 'done'
          }
          job.updatedAt = Date.now()
        }

        runJob(job, async () => {
          try {
            fStep('理解修改指令与制作规范')
            const bindings = readBindings(tpl.id)
            const memory = compileMemory(tpl, bindings)
            const fields = buildFieldContexts(tpl, bindings)
            const tableSpecs = buildTableSpecs(tpl, bindings)
            const author = new SpecAuthor(ctx)
            fFinish()

            // 读取模板挂载的常驻数据文件（如全年天文潮表）与每日目录文件，确保「重新读取」类指令能拿到真实行数据
            fStep('读取挂载的数据文件（含预报发布时间窗口数据）')
            const fileSummaries = await collectSourceFiles(tpl, bindings, draft.baseDate)
            const draftReleaseLabel = formatReleaseAt(draft.baseDate, draft.releaseTime)
            if (fileSummaries.length) {
              draft.sourceFiles = fileSummaries.map(x => x.name)
              const matchedCnt = fileSummaries.filter(x => x.matchedRows && x.matchedRows.length).length
              fFinish(`已读取 ${fileSummaries.length} 份挂载文件`
                + (matchedCnt ? `（${matchedCnt} 份命中 ${draftReleaseLabel || '本期'} 前后时段）` : ''))
            } else {
              fFinish('当前模板无挂载本地文件')
            }

            // 用户提到查库 / 数据库 / 重查时，现场调用数据库 Agent
            let dbValues = null
            let dbTables = null
            let dbData = null
            const wantsDb = /查(库|询|一下库)|数据库|数据表|去库|重查|重新查|库里/i.test(cleanMsg)
            if (wantsDb && hasDbTools()) {
              fStep('按指令现场查询数据库')
              const agent = await runDbAgent({
                task: [
                  '预报发布时间：' + (draftReleaseLabel || ''),
                  '用户要求：' + cleanMsg,
                  '当前已填的取值：' + JSON.stringify(draft.values || {}).slice(0, 1200),
                  '需要填的字段：',
                  ...fields.map(f => '- ' + f.key + '｜' + f.label
                    + '｜上下文「' + (f.context || '') + '」'),
                  '请按四步规范查数，用 done 给出 values（必要时给 tables）。',
                ].join('\n'),
                complete: async (p2, sys) => (await author.complete(p2, undefined, sys)).text,
                runTool: runHostTool,
                maxTurns: 10,
                onStep: label => fStep('现场查库 · ' + label),
              })
              if (agent.ok) {
                dbValues = agent.values || {}
                dbTables = agent.tables || {}
                dbData = {
                  values: dbValues,
                  tables: dbTables,
                  explain: agent.explain || '',
                }
                fFinish(`数据库查询完成：拿到 ${Object.keys(dbValues).length} 个字段值`)
              } else {
                fFinish('现场查库未能完成：' + (agent.error || ''))
              }
            }

            fStep('AI 解析数据并生成修改内容')
            const blocks = (tpl.spec.blocks || [])
              .filter(b => b.kind === 'text')
              .map(b => ({ id: b.id, text: b.text }))
            const raw = await author.complete(
              feedbackPrompt({
                message: cleanMsg,
                baseDate: draft.baseDate,
                releaseTime: draft.releaseTime,
                values: draft.values,
                tables: draft.tables,
                fields,
                tableSpecs,
                files: fileSummaries,
                dbData,
                memory,
                blocks,
              }), undefined, FEEDBACK_SYSTEM)
            const out2 = parseModelJson(raw.text) || {}

            const mergedValues = { ...(dbValues || {}), ...(out2.values || {}) }
            const updatedValueCount = Object.keys(mergedValues).length
            if (updatedValueCount) {
              draft.values = { ...(draft.values || {}), ...mergedValues }
            }

            const incomingTables = { ...(dbTables || {}), ...(out2.tables || {}) }
            let updatedTableCount = 0
            if (Object.keys(incomingTables).length) {
              draft.tables = { ...(draft.tables || {}) }
              for (const [tk, tv] of Object.entries(incomingTables)) {
                const arr = Array.isArray(tv) ? tv : (tv && Array.isArray(tv.rows) ? tv.rows : null)
                if (arr && arr.length) {
                  draft.tables[tk] = arr
                  updatedTableCount += 1
                }
              }
            }

            // 只收下真正改写过的段落：空串会把原来的文字覆盖没
            const cleanOverrides = {}
            if (out2.blockOverrides && typeof out2.blockOverrides === 'object') {
              for (const [bid, val] of Object.entries(out2.blockOverrides)) {
                if (typeof val === 'string' && val.trim().length > 4) {
                  cleanOverrides[bid] = val.trim()
                }
              }
            }
            const updatedTextCount = Object.keys(cleanOverrides).length
            if (updatedTextCount) {
              draft.blockOverrides = { ...(draft.blockOverrides || {}), ...cleanOverrides }
            }
            fFinish(`已计算更新：${updatedValueCount} 个字段 · ${updatedTableCount} 张数据表`)

            pruneDraftMissing(
              draft,
              tpl,
              Array.isArray(out2.resolvedMissing) ? out2.resolvedMissing : []
            )
            draft.namedValues = buildNamedValues(fields, draft.values, tpl.spec.blocks)

            fStep('重新渲染本期预览文档')
            const res = await renderDraft(draft, tpl)
            draft.status = 'pending_review'
            fFinish('预览文档已更新')

            let reviewUpdated = false
            if (updatedTableCount > 0 || updatedValueCount >= 3 || /重新研判|重审/.test(cleanMsg)) {
              fStep('同步更新 AI 数据研判报告')
              const history = reviewHistory(tpl, draft.id)
              const reviewBlocks = (tpl.spec.blocks || [])
                .filter(b => b.kind === 'text')
                .map(b => ({
                  where: b.role || '正文',
                  text: String((draft.blockOverrides || {})[b.id] || b.text || '').replace(/\{\{\w+\}\}/g,
                    k => (draft.values || {})[k.slice(2, -2)] || '…'),
                }))
              draft.review = await makeReview(author, {
                draft, history, templateName: tpl.name, fields, blocks: reviewBlocks,
              }, draft.pdf ? path.join(store.outDir(draft.id), draft.pdf) : '')
              reviewUpdated = true
              fFinish('AI 研判报告已同步更新')
            } else {
              fStep('刷新研判高亮与缺项状态')
              await refreshReviewLocations(draft, tpl)
              fFinish()
            }

            draft.specBuiltAt = (tpl.master && tpl.master.builtAt) || ''
            draft.updatedAt = new Date().toISOString()

            const summaryText = String(out2.summary || '').trim()
              || ((updatedValueCount || updatedTableCount || updatedTextCount)
                ? `已完成修改（更新 ${updatedValueCount} 个字段、${updatedTableCount} 张数据表），左侧预览已刷新。`
                : '已核对当前数据，未发现可更改的新数值。')
            const appliedInfo = {
              values: updatedValueCount,
              tables: updatedTableCount,
              text: updatedTextCount,
              reviewUpdated,
            }
            const suggestRule = (out2.general && out2.memoryRule) ? String(out2.memoryRule).trim() : ''
            draft.chatLog = Array.isArray(draft.chatLog) ? draft.chatLog : []
            draft.chatLog.push({
              id: Store.id('msg'),
              role: 'ai',
              text: summaryText,
              at: draft.updatedAt,
              applied: appliedInfo,
              suggestRule,
            })
            store.saveDraft(draft)

            return {
              draftId: draft.id, pages: res.pages.length,
              applied: appliedInfo,
              issues: (draft.review && draft.review.issues ? draft.review.issues.length : 0),
              highlights: (draft.review && draft.review.highlights ? draft.review.highlights.length : 0),
              summary: summaryText,
              general: !!suggestRule,
              memoryRule: suggestRule,
            }
          } catch (err) {
            draft.chatLog = Array.isArray(draft.chatLog) ? draft.chatLog : []
            draft.chatLog.push({
              id: Store.id('msg'),
              role: 'ai',
              error: true,
              text: '处理修改指令时出错：' + String((err && err.message) || err),
              at: new Date().toISOString(),
            })
            store.saveDraft(draft)
            throw err
          }
        })

        return json({ ok: true, jobId: job.id })
      }

      if (route === '/draft/memory/apply' && method === 'POST') {
        const { id, rule, templateId, msgId } = await body(request)
        if (!String(rule || '').trim()) return fail('规范内容为空')
        const draft = id ? store.getDraft(id) : null
        const tplId = draft ? draft.templateId : templateId
        const tpl = store.getTemplate(tplId)
        if (!tpl) return fail('模板不存在')
        const b = readBindings(tpl.id)
        b.history = (b.history || []).concat([{
          at: new Date().toISOString().slice(0, 10), text: String(rule).trim(),
        }])
        const saved = writeBindings(tpl, b)
        if (draft && Array.isArray(draft.chatLog)) {
          for (const m of draft.chatLog) {
            if ((msgId && m.id === msgId) || (!msgId && m.suggestRule === String(rule).trim())) {
              m.ruleApplied = true
            }
          }
          store.saveDraft(draft)
        }
        return json({ ok: true, memory: saved.memory })
      }

      if (route.startsWith('/file/') && method === 'GET') {
        const parts = route.split('/')
        const draftId = parts[2]
        const rel = decodeURIComponent(parts.slice(3).join('/'))
        const base = store.outDir(draftId)
        const resolved = path.resolve(path.join(base, rel))
        if (!resolved.startsWith(path.resolve(base))) return fail('非法路径', 400)
        let servePath = resolved
        const wantDownload = url.searchParams.get('download') === '1'
        if (wantDownload && resolved.toLowerCase().endsWith('.docx')) {
          try {
            const d = store.getDraft(draftId)
            const tpl = d ? store.getTemplate(d.templateId) : null
            if (d && tpl && tpl.spec && tpl.spec.oxml) {
              const prevStatus = d.status
              const prevPdf = d.pdf
              await renderDraft(d, tpl)
              d.status = prevStatus
              d.pdf = prevPdf
              store.saveDraft(d)
              if (d.docx) servePath = path.join(base, d.docx)
            }
          } catch {}
        }
        return serve(servePath, wantDownload)
      }

      return fail('未知接口：' + route, 404)
    } catch (err) {
      ctx.logger?.error?.(err)
      return fail(String(err?.message || err), 500)
    }
  }

  /* ---------------- 块级标注：bindings.json + memory.md ---------------- */
  const bindingsPath = (id) => path.join(root, 'assets', id, 'bindings.json')
  const memoryPath = (id) => path.join(root, 'assets', id, 'memory.md')

  const readBindings = (id) => {
    const f = bindingsPath(id)
    if (!fs.existsSync(f)) return emptyBindings()
    try {
      const b = JSON.parse(fs.readFileSync(f, 'utf8'))
      return { ...emptyBindings(), ...b, blocks: b.blocks || {} }
    } catch { return emptyBindings() }
  }

  const writeBindings = (tpl, b) => {
    ensureIds(tpl.spec)
    const clean = pruneBindings(tpl.spec, b)
    clean.updatedAt = new Date().toISOString()
    const dir = path.join(root, 'assets', tpl.id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(bindingsPath(tpl.id), JSON.stringify(clean, null, 1), 'utf8')
    const md = compileMemory(tpl, clean)
    fs.writeFileSync(memoryPath(tpl.id), md, 'utf8')
    return { bindings: clean, memory: md }
  }

  /** 库结构压成紧凑文本：表名(列:类型 注释, ...)，表多也不会被截断在半张表上。 */
  const formatSchema = (schema) => {
    const out = []
    let budget = 7000
    for (const [key, cols] of Object.entries(schema.describe || {})) {
      const body = (cols || [])
        .map(c => c.name + (c.type ? ':' + c.type : '')
          + (c.comment ? ' ' + String(c.comment).slice(0, 24) : ''))
        .join(', ')
      const line = key + '(' + body + ')'
      if (line.length > budget) break
      budget -= line.length
      out.push(line)
    }
    if (!out.length && Array.isArray(schema.tables)) {
      out.push('表：' + schema.tables
        .map(t => (t.schema ? t.schema + '.' : '') + (t.name || t)).join(', '))
    }
    return out.join('\n') || '（结构为空）'
  }

  /** 给 AI 的块上下文：块本身 + 相关字段 + 缓存的库结构。 */
  const blockContext = (tpl, block, schema) => {
    const spec = tpl.spec || {}
    const keys = block.kind === 'text' ? fieldKeysOf(block) : []
    const fields = keys.map((k) => {
      const f = (spec.fields || []).find(x => x.key === k) || {}
      const at = String(block.text || '').indexOf('{{' + k + '}}')
      const before = String(block.text || '').slice(Math.max(0, at - 14), at)
      const after = String(block.text || '').slice(at + 6 + k.length, at + 6 + k.length + 14)
      return { key: k, label: f.label || k, sample: f.sample || '', before, after }
    })
    const lines = [
      '块 ' + block.id + '（' + block.kind + '，角色 ' + (block.role || '-') + '）',
    ]
    if (block.kind === 'text') {
      lines.push('整块文字：' + String(block.text || '').replace(/\s+/g, ' '))
      lines.push('可变字段：' + (fields.length ? JSON.stringify(fields, null, 1) : '（无）'))
    } else if (block.kind === 'table') {
      lines.push('表头：' + tableHeaderCells(block).join(' | '))
      lines.push('行数：' + (block.rows || []).length)
      lines.push('前两行样例：' + JSON.stringify((block.rows || []).slice(0, 3).map(rowCellsText)))
    } else {
      lines.push('图片，位于第 ' + block.page + ' 页')
    }
    if (schema && Object.keys(schema).length) {
      lines.push('')
      lines.push('已探查到的库结构（只能用这里出现的表名和列名）：')
      lines.push(formatSchema(schema))
    } else {
      lines.push('')
      lines.push('（还没有探查过数据库结构；如需 SQL 请标注为草案）')
    }
    return lines.join('\n')
  }

  /* ---------------- AI 产出的 spec 做一次体检，坏块直接丢掉 ---------------- */
  const normColor = (v) => {
    const t = String(v || '').trim()
    return /^#[0-9a-fA-F]{6}$/.test(t) ? t.toUpperCase() : '#000000'
  }
  const ROLES = new Set(['masthead', 'issue', 'issuer', 'heading', 'body',
    'caption', 'note', 'signature', 'figure', 'table', 'fixed'])

  /** 模型没给 role 时按几何与文本特征推断。 */
  const inferRole = (b) => {
    if (b.kind === 'table') return 'table'
    if (b.kind === 'image') return 'figure'
    const t = String(b.text || '').trim()
    if (b.align === 'center' && b.size >= 26) return 'masthead'
    if (/^〔\d{4}〕/.test(t)) return 'issue'
    if (t.length < 60 && /签发|发文单位|促进中心|主办/.test(t)) return 'issuer'
    if (/^[一二三四五六七八九十]+、/.test(t) || /^\d+、/.test(t)) return 'heading'
    if (/^图\s*\d/.test(t) || /^表\s*\d/.test(t)) return 'caption'
    if (/^注\s*[:：]/.test(t) || /基准面/.test(t) || /^单位\s*[:：]/.test(t)) return 'note'
    if (/^(预报员|签发人|值班电话)[:：]/.test(t)) return 'signature'
    return 'body'
  }

  /** 把模型给的 cells/rowSpan/colSpan 结构摊平成完整矩阵并记录合并区间。 */
  const parseTableSpec = (rows) => {
    if (!Array.isArray(rows) || !rows.length) return { matrix: [], merges: [] }
    if (!rows[0] || typeof rows[0] !== 'object' || Array.isArray(rows[0]) || !Array.isArray(rows[0].cells)) {
      return {
        matrix: rows.map(rowCellsText),
        merges: [],
      }
    }
    const out = []
    const merges = []
    const pending = new Map()
    for (let ri = 0; ri < rows.length; ri += 1) {
      const row = rows[ri] || {}
      const cells = []
      const src = Array.isArray(row.cells) ? row.cells.slice() : []
      let ci = 0
      let pos = 0
      while (pos < src.length || pending.has(ci)) {
        if (pending.has(ci)) {
          const [left, text] = pending.get(ci)
          cells.push(text)
          if (left <= 1) pending.delete(ci)
          else pending.set(ci, [left - 1, text])
          ci += 1
          continue
        }
        const item = src[pos]
        pos += 1
        if (item == null) break
        const text = typeof item === 'string' ? item : String(item.text == null ? '' : item.text)
        const rSpan = item && typeof item === 'object' ? Math.max(1, Number(item.rowSpan) || 1) : 1
        const cSpan = item && typeof item === 'object' ? Math.max(1, Number(item.colSpan) || 1) : 1
        if (rSpan > 1 || cSpan > 1) {
          merges.push({ r0: ri, c0: ci, r1: ri + rSpan - 1, c1: ci + cSpan - 1 })
        }
        for (let k = 0; k < cSpan; k += 1) {
          while (pending.has(ci)) {
            const [left, pText] = pending.get(ci)
            cells.push(pText)
            if (left <= 1) pending.delete(ci)
            else pending.set(ci, [left - 1, pText])
            ci += 1
          }
          cells.push(text)
          if (rSpan > 1) pending.set(ci, [rSpan - 1, text])
          ci += 1
        }
      }
      out.push(cells)
    }
    const width = out.reduce((m, r) => Math.max(m, r.length), 0)
    return {
      matrix: out.map(r => r.concat(Array(width - r.length).fill(''))),
      merges,
    }
  }
  const toMatrix = (rows) => parseTableSpec(rows).matrix

  const hasUnnormalizedTableRows = (spec) => (spec && Array.isArray(spec.blocks))
    ? spec.blocks.some(b => b && b.kind === 'table' && Array.isArray(b.rows)
      && b.rows.some(r => !Array.isArray(r) || r.some(c => typeof c !== 'string')))
    : false

  /** 给所有块补稳定 id、role 并把对象式表格行归一化为二维字符串矩阵；老模板读出时自动修复。 */
  const ensureIds = (spec) => {
    if (!spec || !Array.isArray(spec.blocks)) return spec
    let nb = 0, nt = 0, ni = 0
    for (const b of spec.blocks) {
      if (!b || typeof b !== 'object') continue
      if (!b.page) b.page = 1
      if (b.kind === 'text') {
        if (!b.id) b.id = 'b' + (++nb)
        if (!spec.oxml && !b.size) b.size = 12
      } else if (b.kind === 'table') {
        if (!b.id) b.id = 't' + (++nt)
        if (!b.dataKey) b.dataKey = b.id
        if (!spec.oxml) {
          if (b.x0 == null) b.x0 = Number(spec.marginLeft) || 76
          if (b.x1 == null) {
            const pw = (spec.pages && spec.pages[0] && Number(spec.pages[0].width)) || 595.3
            b.x1 = pw - (Number(spec.marginRight) || 76)
          }
        }
        if (Array.isArray(b.rows) && b.rows.length > 0) {
          const first = b.rows[0]
          if (first && typeof first === 'object' && !Array.isArray(first)) {
            if (!b.headerRows) {
              let hdrCnt = 0
              for (const r of b.rows) {
                if (r && typeof r === 'object' && r.header) hdrCnt += 1
                else break
              }
              if (hdrCnt > 0) b.headerRows = hdrCnt
            }
            const parsedTbl = parseTableSpec(b.rows)
            b.rows = parsedTbl.matrix
            if (parsedTbl.merges.length && (!Array.isArray(b.merges) || !b.merges.length)) {
              b.merges = parsedTbl.merges
            }
          } else if (b.rows.some(r => !Array.isArray(r) || r.some(c => typeof c !== 'string'))) {
            b.rows = b.rows.map(rowCellsText)
          }
        }
        if (!b.headerRows) b.headerRows = 1
        if (!b.label) {
          const uniqHdr = [...new Set(tableHeaderCells(b).filter(Boolean))]
          b.label = uniqHdr.join(' / ') || b.id
        }
      } else if (b.kind === 'image') {
        if (!b.id) b.id = 'im' + (++ni)
      }
      if (!ROLES.has(b.role)) b.role = inferRole(b)
    }

    // 跨页拆开的同一张表（表头相同、位置相邻）归成一组，只标一次
    let prevKey = null
    let prevGroup = null
    for (const b of spec.blocks) {
      if (b.kind !== 'table') { prevKey = null; prevGroup = null; continue }
      const head = tableHeaderCells(b).join('|')
      if (head && head === prevKey) {
        b.groupId = prevGroup
      } else {
        b.groupId = b.id
        prevGroup = b.id
        prevKey = head
      }
    }
    return spec
  }

  /** 若历史存盘模板含有未归一化的对象式表格行，读出时自动原地修复并落盘。 */
  const healTemplateSpec = (tpl) => {
    if (!tpl || !tpl.spec) return tpl
    const dirty = hasUnnormalizedTableRows(tpl.spec)
    ensureIds(tpl.spec)
    if (dirty) {
      try { store.saveTemplate(tpl) } catch {}
    }
    return tpl
  }

  const normTplTitle = (s) => String(s || '')
    .replace(/／/g, '/')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '')
    .toLowerCase()

  /**
   * 清理因旧版保存中途抛错遗留的「无母版 + 0 标注 + 无草稿」同名残缺副本（仅当存在同名正常母版时清理）。
   */
  const pruneFailedDuplicateTemplates = () => {
    const list = store.listTemplates()
    if (list.length < 2) return
    const runningTplIds = new Set(
      [...jobs.values()].filter(j => j.phase === 'running' && j.templateId).map(j => j.templateId)
    )
    const allDrafts = store.listDrafts()
    const hasHealthyTwin = new Set()
    for (const t of list) {
      const hasMaster = !!(t.master && (t.master.docx || (t.master.pages && t.master.pages.length)))
        || fs.existsSync(path.join(root, 'assets', t.id, 'master', 'master.docx'))
        || fs.existsSync(path.join(root, 'assets', t.id, 'source.docx'))
      if (hasMaster) hasHealthyTwin.add(normTplTitle(t.name))
    }
    for (const t of list) {
      if (runningTplIds.has(t.id)) continue
      const sig = normTplTitle(t.name)
      if (!sig || !hasHealthyTwin.has(sig)) continue
      const hasMaster = !!(t.master && (t.master.docx || (t.master.pages && t.master.pages.length)))
        || fs.existsSync(path.join(root, 'assets', t.id, 'master', 'master.docx'))
        || fs.existsSync(path.join(root, 'assets', t.id, 'source.docx'))
      if (hasMaster) continue
      healTemplateSpec(t)
      const cnt = countConfigured(t.spec || {}, readBindings(t.id))
      if (cnt.done > 0) continue
      if (allDrafts.some(d => d.templateId === t.id)) continue
      store.deleteTemplate(t.id)
    }
  }

  /** 判断表格某列是否为随期次更新的动态日期列（如「日期」表头或数据行均为「3月2日」「11月30日」），防止误锁入 fixedCols。 */
  const isDynamicDateCol = (matrix, headerRows, colIdx) => {
    if (!Array.isArray(matrix) || !matrix.length) return false
    const hr = Math.max(1, Math.min(matrix.length, Number(headerRows) || 1))
    const hdr = [...new Set(matrix.slice(0, hr)
      .map(r => String((r && r[colIdx]) || '').replace(/\s+/g, ''))
      .filter(Boolean))].join('/')
    if (/^(日期|预报日期|观测日期|日期\/时间|时间\/日期)$/.test(hdr)) return true
    const dataVals = matrix.slice(hr)
      .map(r => String((r && r[colIdx]) || '').trim())
      .filter(v => v && !/^[＿_\-—]+$/.test(v))
    if (!dataVals.length) return false
    const dateRe = /^(?:\d{4}\s*[-/.年]\s*)?\d{1,2}\s*[-/.月]\s*\d{1,2}\s*日?(?:\s*\d{1,2}\s*时.*)?$|^\d{1,2}\s*日(?:\s*(?:白天|夜间|\d{1,2}\s*时).*)?$/
    const hitCnt = dataVals.filter(v => dateRe.test(v)).length
    return hitCnt >= Math.ceil(dataVals.length * 0.6)
  }

  const sanitizeTableFixedCols = (matrix, headerRows, candidateFixed) => {
    const base = Array.isArray(candidateFixed) ? candidateFixed.map(Number).filter(Number.isFinite) : [0]
    return base.filter(ci => !isDynamicDateCol(matrix, headerRows, ci))
  }

  /**
   * 将 oxml_engine.py scan 的物理结构树 + AI 语义拆解结果，确定性编译为统一 spec：
   * 非槽位字符 100% 沿用原文，并挂载 docSummary、aiInsight、suggestedPrompts。
   */
  const buildOxmlSpec = (scan, semantic) => {
    const sem = semantic && typeof semantic === 'object' ? semantic : {}
    const fields = []
    let fSeq = 0
    const allocField = (label, sample, kind) => {
      fSeq += 1
      const key = 'f' + fSeq
      fields.push({
        key,
        label: String(label || key).trim(),
        sample: sample == null ? '' : String(sample),
        kind: kind || 'text',
        variable: true,
      })
      return key
    }
    const cleanPrompts = (arr) => (Array.isArray(arr)
      ? arr.map(x => String(x || '').trim()).filter(Boolean).slice(0, 4)
      : [])

    const injectSlots = (origText, slotDefs) => {
      const src = String(origText || '')
      if (!src || !Array.isArray(slotDefs) || !slotDefs.length) return src
      let cursor = 0
      let out = ''
      for (const s of slotDefs) {
        if (!s || typeof s !== 'object') continue
        const match = s.match == null ? '' : String(s.match)
        const after = s.after == null ? '' : String(s.after)
        if (match) {
          const pos = src.indexOf(match, cursor)
          if (pos < 0) continue
          const key = allocField(s.label, match, s.kind)
          out += src.slice(cursor, pos) + '{{' + key + '}}'
          cursor = pos + match.length
        } else if (after) {
          const pos = src.indexOf(after, cursor)
          if (pos < 0) continue
          const endPos = pos + after.length
          const key = allocField(s.label, '', s.kind)
          out += src.slice(cursor, endPos) + '{{' + key + '}}'
          cursor = endPos
        }
      }
      out += src.slice(cursor)
      return out
    }

    const aiParas = new Map((Array.isArray(sem.paragraphs) ? sem.paragraphs : [])
      .filter(x => x && x.id).map(x => [String(x.id), x]))
    const aiTables = new Map((Array.isArray(sem.tables) ? sem.tables : [])
      .filter(x => x && x.id).map(x => [String(x.id), x]))
    const aiImages = new Map((Array.isArray(sem.images) ? sem.images : [])
      .filter(x => x && x.id).map(x => [String(x.id), x]))

    const images = (scan.images || []).map((im) => {
      const aiIm = aiImages.get(im.id) || {}
      return {
        id: im.id, file: im.file || '', mediaPath: im.mediaPath || '',
        part: im.part || 'word/document.xml', xpath: im.xpath || '',
        page: 1, x: 0, y: 0, w: Number(im.w) || 180, h: Number(im.h) || 120,
        mode: aiIm.mode === 'update' || aiIm.mode === 'generate' ? aiIm.mode : 'reuse',
        asset: im.file || '', note: '',
      }
    })

    const blocks = []
    for (const item of scan.items || []) {
      if (item.kind === 'p') {
        const aiP = aiParas.get(item.id) || null
        const tplText = aiP && Array.isArray(aiP.slots) && aiP.slots.length
          ? injectSlots(item.text, aiP.slots)
          : item.text
        blocks.push({
          id: item.id,
          kind: 'text',
          page: 1,
          part: item.part || 'word/document.xml',
          xpath: item.xpath || '',
          altXpath: item.altXpath || undefined,
          role: aiP && ROLES.has(aiP.role) ? aiP.role : inferRole({ kind: 'text', text: item.text, size: item.size || 12 }),
          text: tplText,
          origText: item.text,
          aiInsight: aiP && aiP.aiInsight ? String(aiP.aiInsight).trim() : '',
          suggestedPrompts: cleanPrompts(aiP && aiP.suggestedPrompts),
        })
      } else if (item.kind === 'table') {
        const aiT = aiTables.get(item.id) || null
        let mode = aiT && aiT.mode ? String(aiT.mode) : (item.bordered ? 'grid' : 'fixed')
        if (mode === 'slots' && (!Array.isArray(aiT?.slots) || !aiT.slots.length)) {
          mode = 'fixed'
        }
        if (mode === 'fixed') {
          const flat = (item.matrix || []).map(r => r.filter(Boolean).join(' ')).filter(Boolean).join(' ｜ ')
          blocks.push({
            id: item.id,
            kind: 'text',
            page: 1,
            part: item.part || 'word/document.xml',
            xpath: item.xpath || '',
            role: 'fixed',
            text: flat,
            origCells: item.cells || [],
            cellSlots: [],
            aiInsight: aiT && aiT.aiInsight ? String(aiT.aiInsight).trim() : '',
            suggestedPrompts: cleanPrompts(aiT && aiT.suggestedPrompts),
          })
        } else if (mode === 'slots') {
          // 按 (row, col) 分组单元格内的所有槽位并原地注入
          const cellTplMap = new Map()
          for (const sl of aiT.slots || []) {
            if (!sl || typeof sl !== 'object') continue
            const r = Number(sl.row)
            const c = Number(sl.col)
            let targetCell = (item.cells || []).find(x => x.r === r && x.c === c)
            if (!targetCell && sl.match) {
              targetCell = (item.cells || []).find(x =>
                (Number.isFinite(r) ? x.r === r : true) && String(x.text || '').includes(String(sl.match)))
            }
            if (!targetCell && sl.after) {
              targetCell = (item.cells || []).find(x =>
                (Number.isFinite(r) ? x.r === r : true) && String(x.text || '').includes(String(sl.after)))
            }
            if (!targetCell) continue
            const ck = `${targetCell.r}:${targetCell.c}`
            if (!cellTplMap.has(ck)) {
              cellTplMap.set(ck, { cell: targetCell, defs: [] })
            }
            cellTplMap.get(ck).defs.push(sl)
          }
          const cellSlots = []
          const renderedCellText = new Map()
          for (const [ck, entry] of cellTplMap.entries()) {
            const replaced = injectSlots(entry.cell.text, entry.defs)
            if (replaced !== entry.cell.text) {
              cellSlots.push({
                r: entry.cell.r, c: entry.cell.c,
                cellXpath: entry.cell.xpath,
                origText: entry.cell.text,
                text: replaced,
              })
              renderedCellText.set(ck, replaced)
            }
          }
          // 构造可读上下文行，供 buildFieldContexts / SpecPanel / coedit 直接展示上下文
          const rowLines = []
          for (let ri = 0; ri < (item.numRows || 0); ri += 1) {
            const rCells = (item.cells || []).filter(x => x.r === ri)
            const pieces = rCells.map(x => {
              const ck = `${x.r}:${x.c}`
              return renderedCellText.has(ck) ? renderedCellText.get(ck) : x.text
            }).filter(x => String(x || '').trim() !== '')
            if (pieces.length) rowLines.push(pieces.join(' '))
          }
          blocks.push({
            id: item.id,
            kind: 'text',
            page: 1,
            part: item.part || 'word/document.xml',
            xpath: item.xpath || '',
            role: aiT && ROLES.has(aiT.role) ? aiT.role : 'body',
            text: rowLines.join('\n'),
            origCells: item.cells || [],
            cellSlots,
            aiInsight: aiT && aiT.aiInsight ? String(aiT.aiInsight).trim() : '',
            suggestedPrompts: cleanPrompts(aiT && aiT.suggestedPrompts),
          })
        } else {
          // mode === 'grid'
          const headerRows = Math.max(1, Math.min(Math.max(1, (item.numRows || 2) - 1), Number(aiT?.headerRows) || 1))
          const rawFixed = Array.isArray(aiT?.fixedCols) ? aiT.fixedCols.map(Number) : [0]
          const fixedCols = sanitizeTableFixedCols(item.matrix || [], headerRows, rawFixed)
          const uniqHdr = [...new Set(((item.matrix && item.matrix[0]) || []).filter(Boolean))]
          blocks.push({
            id: item.id,
            kind: 'table',
            tableMode: 'grid',
            dataKey: item.id,
            page: 1,
            part: item.part || 'word/document.xml',
            xpath: item.xpath || '',
            role: 'table',
            numRows: item.numRows,
            numCols: item.numCols,
            emptyCols: item.emptyCols || [],
            headerRows,
            fixedCols,
            mergeFirstCol: fixedCols.includes(0),
            rows: item.matrix || [],
            label: uniqHdr.join(' / ') || item.id,
            aiInsight: aiT && aiT.aiInsight ? String(aiT.aiInsight).trim() : '',
            suggestedPrompts: cleanPrompts(aiT && aiT.suggestedPrompts),
          })
        }
      }
    }

    for (const im of images) {
      const aiIm = aiImages.get(im.id) || {}
      blocks.push({
        id: im.id,
        kind: 'image',
        defaultMode: im.mode || 'reuse',
        page: 1,
        part: im.part || 'word/document.xml',
        xpath: im.xpath || '',
        role: 'figure',
        imageId: im.id,
        x0: 0, x1: im.w, ytop: 0, ybot: im.h,
        aiInsight: aiIm.aiInsight ? String(aiIm.aiInsight).trim() : '文档内插图：默认固定沿用原图，也可点击改为按期动态更新。',
        suggestedPrompts: cleanPrompts(aiIm.suggestedPrompts),
      })
    }

    return ensureIds({
      oxml: true,
      docSummary: sem.docSummary ? String(sem.docSummary).trim() : '',
      pageCount: 1,
      pages: [{ index: 1, width: 595.3, height: 841.9, pageNumber: '' }],
      fields,
      images,
      blocks,
    })
  }

  const normalizeAiSpec = (raw, probe) => {
    const spec = raw && typeof raw === 'object' ? raw : {}
    const pages = (Array.isArray(spec.pages) && spec.pages.length ? spec.pages : probe.pages)
      .map((pg) => ({
        index: Number(pg.index) || 1,
        width: Number(pg.width) || 595.3,
        height: Number(pg.height) || 841.9,
        pageNumber: pg.pageNumber ? String(pg.pageNumber) : '',
      }))
    const fields = []
    const seen = new Set()
    for (const f of Array.isArray(spec.fields) ? spec.fields : []) {
      if (!f || !f.key) continue
      const key = String(f.key)
      if (seen.has(key)) continue
      seen.add(key)
      fields.push({
        key, label: String(f.label || key),
        sample: f.sample == null ? '' : String(f.sample),
        kind: f.kind || 'text', variable: true,
      })
    }
    const images = probe.images.map((im, i) => ({
      id: 'im' + (i + 1), file: im.file || '', page: im.page,
      x: im.x, y: im.y, w: im.w, h: im.h,
      mode: 'reuse', asset: im.file || '', note: '',
    }))
    const blocks = []
      const cleanPrompts = (arr) => (Array.isArray(arr)
        ? arr.map(x => String(x || '').trim()).filter(Boolean).slice(0, 4)
        : [])
      let tableNo = 0
      for (const b of Array.isArray(spec.blocks) ? spec.blocks : []) {
        if (!b || typeof b !== 'object') continue
        const page = Number(b.page) || 1
        if (b.kind === 'text') {
          if (typeof b.text !== 'string' || !b.text.trim()) continue
          const size = Number(b.size) || 12
          blocks.push({
            kind: 'text', page, role0: b.role, text: b.text, size,
            font: b.font || '宋体', bold: !!b.bold, color: normColor(b.color),
            align: ['left', 'center', 'right', 'justify'].includes(b.align) ? b.align : 'left',
            indent: Number(b.indent) || 0,
            lineSpacing: Number(b.lineSpacing) || Math.max(18, size * 1.6),
            spaceBefore: Number(b.spaceBefore) || 0,
            padTop: Number(b.padTop) || 0,
            ytop: Number(b.ytop) || 0, x0: Number(b.x0) || 0,
            x1: Number(b.x1) || 0, ybot: Number(b.ybot) || 0,
            rule: b.rule && b.rule.color
              ? { color: normColor(b.rule.color), size: Number(b.rule.size) || 1 }
              : null,
            tabStops: Array.isArray(b.tabStops) ? b.tabStops : undefined,
            aiInsight: b.aiInsight ? String(b.aiInsight).trim() : '',
            suggestedPrompts: cleanPrompts(b.suggestedPrompts),
          })
        } else if (b.kind === 'table') {
          const parsedTbl = parseTableSpec(b.rows)
          const matrix = parsedTbl.matrix
          if (!matrix.length) continue
          tableNo += 1
          const hrPdf = Number(b.headerRows) || 1
          const pdfFixedCols = sanitizeTableFixedCols(
            matrix,
            hrPdf,
            Array.isArray(b.fixedCols) ? b.fixedCols : [0]
          )
          const uniqHdr = [...new Set(matrix[0].filter(Boolean))]
          blocks.push({
            kind: 'table', page, role0: b.role, rows: matrix,
            merges: parsedTbl.merges.length ? parsedTbl.merges : (Array.isArray(b.merges) ? b.merges : undefined),
            dataKey: 't' + tableNo,
            headerRows: hrPdf,
            fixedCols: pdfFixedCols,
            mergeFirstCol: pdfFixedCols.includes(0),
            // 原稿每行高度：换数据后行数会变，行高不能按新行数反算
            rowHeight: (Number(b.ybot) - Number(b.ytop)) / Math.max(1, matrix.length),
            label: String(b.label || uniqHdr.join(' / ')),
            ytop: Number(b.ytop) || 0, x0: Number(b.x0) || 0,
            x1: Number(b.x1) || 0, ybot: Number(b.ybot) || 0,
            spaceBefore: Number(b.spaceBefore) || 6,
            fontSize: Number(b.fontSize) || 10.5,
            borderColor: normColor(b.borderColor), borderSize: Number(b.borderSize) || 0.75,
            colWidths: Array.isArray(b.colWidths) ? b.colWidths.map(Number) : undefined,
            aiInsight: b.aiInsight ? String(b.aiInsight).trim() : '',
            suggestedPrompts: cleanPrompts(b.suggestedPrompts),
          })
        } else if (b.kind === 'image') {
          const im = images.find(x => x.id === b.imageId) || images[0]
          if (!im) continue
          blocks.push({
            kind: 'image', page, role0: b.role, imageId: im.id,
            ytop: Number(b.ytop) || im.y, ybot: Number(b.ybot) || (im.y + im.h),
            x0: Number(b.x0) || im.x, x1: Number(b.x1) || (im.x + im.w),
            spaceBefore: Number(b.spaceBefore) || 4,
            aiInsight: b.aiInsight ? String(b.aiInsight).trim() : '',
            suggestedPrompts: cleanPrompts(b.suggestedPrompts),
          })
        }
      }
    blocks.sort((a, b) => (a.page - b.page) || (a.ytop - b.ytop))
    for (const b of blocks) {
      if (b.role0 && !ROLES.has(b.role)) b.role = b.role0
      delete b.role0
    }
    // 用 probe 实测几何反推页边距：红头线/版心宽度才是真相，别信模型抄的 76
    const pageW = (pages[0] && Number(pages[0].width)) || 595.3
    const clamp = (v) => Math.max(54, Math.min(96, v))
    let ml = Number(spec.marginLeft) || 0
    let mr = Number(spec.marginRight) || 0
    {
      const rules = (probe.rules || []).filter(r => {
        const w = (r.x1 || 0) - (r.x0 || 0)
        return w > pageW * 0.45
      })
      const bodyLeft = []
      const bodyRight = []
      for (const b of blocks) {
        if (b.kind !== 'text') continue
        if (b.x0 > 20 && b.x0 < pageW * 0.28) bodyLeft.push(b.x0)
        if (b.x1 > pageW * 0.7 && b.x1 < pageW - 12) bodyRight.push(b.x1)
      }
      const median = (arr) => {
        if (!arr.length) return 0
        const a = arr.slice().sort((x, y) => x - y)
        return a[Math.floor(a.length / 2)]
      }
      const leftFromRule = rules.length ? Math.min(...rules.map(r => r.x0)) : 0
      const rightFromRule = rules.length ? Math.max(...rules.map(r => r.x1)) : 0
      const leftFromBody = median(bodyLeft)
      const rightFromBody = median(bodyRight)
      const left = leftFromRule > 0 ? leftFromRule : leftFromBody
      const right = rightFromRule > 0 ? rightFromRule : rightFromBody
      if (left > 0) ml = clamp(left)
      if (right > 0) mr = clamp(pageW - right)
    }

    const out = {
      docSummary: spec.docSummary ? String(spec.docSummary).trim() : '',
      pageCount: pages.length, pages, fields, images, blocks,
      marginLeft: ml || 76,
      marginRight: mr || 76,
      marginBottom: Number(spec.marginBottom) || 60,
      headerRule: spec.headerRule && spec.headerRule.color
        ? { color: normColor(spec.headerRule.color), size: Number(spec.headerRule.size) || 0.5 }
        : null,
    }
    return ensureIds(out)
  }
  /* ---------------- 给模型用的工具：把「手工做模板」的每个动作固化 ---------------- */
  // 相对路径按「发起这次调用的会话目录」解析
  const sessionRoot = async (exec) => {
    try {
      const wd = ctx.get('workingDirectory')
      if (wd && exec && exec.agent) return await wd.ensure(exec.agent, exec.signal)
    } catch {}
    return process.cwd()
  }
  const abs = (p, root) => {
    const text = String(p || '')
    if (!text) return text
    return path.isAbsolute(text) ? text : path.resolve(root || process.cwd(), text)
  }

  const readSpecArg = (spec, fallbackDir, root) => {
    if (typeof spec === 'object' && spec) return { spec, dir: fallbackDir }
    const text = String(spec || '').trim()
    if (text.startsWith('{')) return { spec: JSON.parse(text), dir: fallbackDir }
    const file = abs(text, root)
    return { spec: JSON.parse(fs.readFileSync(file, 'utf8')), dir: path.dirname(file) }
  }

  const out = (data) => ({ report: JSON.stringify(data, null, 1) })
  const renderOut = (_args, value) => [{ type: 'text', text: String(value && value.report ? value.report : '') }]
  const REPORT_OUTPUT = {
    schema: {
      type: 'object',
      properties: { report: { type: 'string' } },
      required: ['report'],
      additionalProperties: false,
    },
    render: renderOut,
  }

  ctx.tools.register({
    name: 'forecast_probe',
    description: '把一份预报单 PDF 摊成原材料：逐行几何（位置、字号、字体、加粗、颜色）、图片框、横向分隔线，并把每页渲染成 PNG 供你直接看。不做任何分段、字段或版式判断。',
    parameters: {
      pdf: { type: 'string', required: true, description: 'PDF 路径，相对工作区或绝对路径。' },
      outDir: { type: 'string', required: false, description: '输出目录；默认在 PDF 同级的 _probe 目录。' },
    },
    output: REPORT_OUTPUT,
    async execute(input, exec) {
      const root = await sessionRoot(exec)
      const pdf = abs(input.pdf, root)
      if (!fs.existsSync(pdf)) throw new Error('PDF 不存在: ' + pdf)
      const dir = input.outDir ? abs(input.outDir, root) : path.join(path.dirname(pdf), '_probe')
      const stdout = await run(path.join(PY, 'probe.py'), [pdf, dir], opts)
      const data = JSON.parse(fs.readFileSync(path.join(dir, 'probe.json'), 'utf8'))
      return out({
        stats: JSON.parse(stdout || '{}'),
        pages: data.pages,
        lines: data.lines.map(l => ({
          p: l.page, y: l.y, x0: l.x0, x1: l.x1, sz: l.size,
          font: l.font, b: l.bold ? 1 : 0, c: l.color || null, t: l.text,
        })),
        images: data.images,
        rules: data.rules,
        note: '在 lines 里 y 是距页顶的磅值。写 spec 时 blocks 的 ytop/x0/x1/size/font/bold 直接抄这里的值。',
      })
    },
  })

  ctx.tools.register({
    name: 'forecast_build',
    description: '按你写的 spec 生成 Word/PDF，并把成品与原 PDF 逐块对位，返回偏差表和逐页图片路径。用于反复校正版面，直到偏差接近 0。',
    parameters: {
      spec: { type: 'string', required: true, description: 'spec JSON 本身，或 spec 文件路径。' },
      sourcePdf: { type: 'string', required: false, description: '原始 PDF 路径；给了才会计算偏差。' },
      values: { type: 'string', required: false, description: 'JSON 字符串或文件路径；留空则用各字段的 sample。' },
      master: { type: 'boolean', required: false, description: 'true 表示出母版（字段画成下划线），默认 false。' },
      outDir: { type: 'string', required: false, description: '输出目录。' },
    },
    output: REPORT_OUTPUT,
    async execute(input, exec) {
      const root = await sessionRoot(exec)
      const dir = input.outDir ? abs(input.outDir, root) : path.join(root, '_forecast_build')
      fs.mkdirSync(dir, { recursive: true })
      const parsed = readSpecArg(input.spec, dir, root)
      const spec = ensureIds(parsed.spec)
      for (const im of spec.images || []) {
        if (im.assetPath && !path.isAbsolute(im.assetPath)) {
          im.assetPath = path.resolve(parsed.dir, im.assetPath)
        }
        delete im.file
      }
      const specPath = path.join(dir, 'spec.json')
      fs.writeFileSync(specPath, JSON.stringify(spec, null, 1), 'utf8')

      const values = {}
      if (input.values) {
        const vs = String(input.values).trim()
        Object.assign(values, vs.startsWith('{') ? JSON.parse(vs)
          : JSON.parse(fs.readFileSync(abs(vs, root), 'utf8')))
      } else {
        for (const f of spec.fields || []) if (f.sample) values[f.key] = String(f.sample)
      }
      const valuesPath = path.join(dir, 'values.json')
      fs.writeFileSync(valuesPath, JSON.stringify(values, null, 1), 'utf8')

      const docx = path.join(dir, 'build.docx')
      const args = [specPath, valuesPath, docx]
      if (input.master) args.push('master')
      await run(path.join(PY, 'render_docx.py'), args, opts)
      const pdf = await convertToPdf(docx, path.join(dir, 'build.pdf'))
      const pagesDir = path.join(dir, 'pages')
      await run(path.join(PY, 'pdf_pages.py'), [pdf, pagesDir], opts)
      const pages = fs.readdirSync(pagesDir).filter(f => f.endsWith('.png')).sort()
        .map(f => path.join(pagesDir, f))

      let deviation = null
      if (input.sourcePdf) {
        const calib = path.join(dir, 'spec.calib.json')
        const stdout = await run(path.join(PY, 'calibrate.py'),
          [specPath, pdf, calib, valuesPath, '--report'], opts)
        try { deviation = JSON.parse(stdout) } catch { deviation = null }
      }
      return out({
        docxPath: docx, pdfPath: pdf, pageImages: pages, deviation,
        note: 'deviation.rows 里 dy/dx 是「目标 - 实测」，为正表示成品偏上/偏左。',
      })
    },
  })

  ctx.tools.register({
    name: 'forecast_save',
    description: '把你定稿的 spec 存成模板库里的公开模板，并生成母版（字段位置留成下划线）。会一并留存原始 PDF，供以后「重新拆解」。若传入 templateId 或模板库中已有同名且尚未标注数据来源（0 已标注）的模板，会自动原位覆盖更新，避免产生重复卡片。',
    parameters: {
      name: { type: 'string', required: true, description: '模板名称。' },
      spec: { type: 'string', required: true, description: 'spec JSON 本身，或 spec 文件路径。' },
      sourcePdf: { type: 'string', required: true, description: '原始 PDF 路径，存档用。' },
      templateId: { type: 'string', required: false, description: '可选：要覆盖更新的已有模板 ID。' },
    },
    output: REPORT_OUTPUT,
    async execute(input, exec) {
      const root = await sessionRoot(exec)
      const src = abs(input.sourcePdf, root)
      if (!fs.existsSync(src)) throw new Error('原始 PDF 不存在: ' + src)
      const parsed = readSpecArg(input.spec, path.dirname(src), root)
      const spec = ensureIds(parsed.spec)
      const cleanName = String(input.name || '未命名模板').trim()

      let existing = input.templateId ? store.getTemplate(String(input.templateId).trim()) : null
      if (!existing) {
        const targetSig = normTplTitle(cleanName)
        const matches = store.listTemplates().filter((t) => {
          if (normTplTitle(t.name) !== targetSig) return false
          healTemplateSpec(t)
          const cnt = countConfigured(t.spec || {}, readBindings(t.id))
          return cnt.done === 0
        })
        if (matches.length) {
          existing = matches.find(t => t.master && t.master.docx) || matches[0]
          const allDrafts = store.listDrafts()
          for (const dup of matches) {
            if (dup.id === existing.id) continue
            if (!allDrafts.some(d => d.templateId === dup.id)) {
              store.deleteTemplate(dup.id)
            }
          }
        }
      }

      const tplId = existing ? existing.id : Store.id('tpl')
      const assetDir = store.assetDir(tplId)
      for (const im of spec.images || []) {
        if (im.assetPath && fs.existsSync(im.assetPath)) {
          const name = path.basename(im.assetPath)
          fs.copyFileSync(im.assetPath, path.join(assetDir, name))
          im.file = name
        } else {
          im.file = ''
        }
        delete im.assetPath
      }
      fs.copyFileSync(src, path.join(assetDir, 'source.pdf'))
      const origName = path.basename(src)
      const initPattern = (existing && existing.fileNamePattern)
        || inferTemplateNaming(origName, cleanName).fileNamePattern
      const tpl = store.saveTemplate({
        ...(existing || {}),
        id: tplId,
        name: cleanName,
        createdAt: (existing && existing.createdAt) || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        sourceName: origName,
        fileNamePattern: initPattern,
        spec,
      })
      if (!existing) {
        const bInit = readBindings(tplId)
        bInit.global = { ...(bInit.global || {}), fileNamePattern: initPattern }
        writeBindings(tpl, bInit)
      }
      let master
      try {
        master = await buildMaster(tpl)
      } catch (err) {
        if (!existing) store.deleteTemplate(tplId)
        throw err
      }
      return out({
        templateId: tpl.id, name: tpl.name,
        updatedExisting: !!existing,
        pages: (master.pages || []).length, align: master.align,
        note: existing
          ? '已原位更新已有同名模板，避免在模板库产生重复卡片。'
          : '模板已存入模板库，所有场景可见。',
      })
    },
  })

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PREFIX,
    auth: 'anonymous',
    handler: async (req, res) => {
      try {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const buf = Buffer.concat(chunks)
        const host = req.headers.host || '127.0.0.1'
        const init = { method: req.method, headers: req.headers }
        if (buf.length && req.method !== 'GET' && req.method !== 'HEAD') {
          init.body = buf
        }
        const response = await handler(new Request(`http://${host}${req.url}`, init))
        res.statusCode = response.status
        response.headers.forEach((value, key) => res.setHeader(key, value))
        res.end(Buffer.from(await response.arrayBuffer()))
      } catch (err) {
        res.statusCode = 500
        res.setHeader('content-type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }))
      }
    },
  }))
}

function safeName(name) {
  return String(name).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60) || 'forecast'
}

/** 自然语言会去填的字段类别；其余（高程、电话等）默认沿用原值。 */
const SEMANTIC = new Set(['日期', '时间', '时段', '期号', '潮位', '浪高',
  '风力', '阵风', '流速', '流向', '浪向', '潮态', '数值', '数值区间'])

/**
 * 同一份预报单里「日期」会出现好几次（发布日、实况日、预测日），
 * 按出现顺序硬套会把实况日期套成预测日。这里按字段后面的占位符判断归属：
 *   后面紧跟「时间」→ 实况日期，取叙述里第一个日期
 *   后面紧跟「时段」→ 预测日期，取叙述里最后一个日期
 */
function refineDates(values, fields, blocks, dates) {
  if (!dates || dates.length < 2) return
  const byKey = new Map(fields.map(f => [f.key, f]))
  for (const f of fields) {
    if (f.label !== '日期' || !values[f.key]) continue
    const block = (blocks || []).find(b =>
      b.kind === 'text' && (b.text || '').includes('{{' + f.key + '}}'))
    if (!block) continue
    const at = block.text.indexOf('{{' + f.key + '}}') + ('{{' + f.key + '}}').length
    const rest = block.text.slice(at).trimStart()
    const next = rest.match(/^\{\{(f\d+)\}\}/)
    const nextLabel = next ? (byKey.get(next[1]) || {}).label : ''
    if (nextLabel === '时间') values[f.key] = dates[0]
    else if (nextLabel === '时段') values[f.key] = dates[dates.length - 1]
    else if (!next && /促进中心/.test(block.text.slice(0, at))) values[f.key] = dates[0]
  }
}

function makeTitle(tpl, values, text) {
  const firstDate = Object.entries(values).find(([k]) =>
    (tpl.spec.fields || []).some(f => f.key === k && f.label === '日期'))
  if (firstDate) {
    const issue = (tpl.spec.fields || []).find(f => f.label === '期号')
    const no = issue ? values[issue.key] : ''
    return `${firstDate[1]}${no ? ' 第' + no + '期' : ''}`
  }
  return (text || '').slice(0, 30) || tpl.name
}
