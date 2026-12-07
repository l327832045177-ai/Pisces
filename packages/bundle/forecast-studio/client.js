window.__ModuleLoader__.load({
  id: '@deepseek-ai/dsh-forecast-studio',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef, useMemo } = React

    const API = '/dsh-forecast-studio/api'

    /* ---------------------------------------------------------- 主题令牌 */
    const T = {
      bg: 'var(--dsw-alias-bg-base)',
      layer1: 'var(--dsw-alias-bg-layer-1)',
      layer2: 'var(--dsw-alias-bg-layer-2)',
      line1: 'var(--dsw-alias-border-l1)',
      line2: 'var(--dsw-alias-border-l2)',
      text: 'var(--dsw-alias-label-primary)',
      sub: 'var(--dsw-alias-label-secondary)',
      brand: 'var(--dsw-alias-brand-primary)',
      onBrand: 'var(--dsw-alias-bg-base)',
      danger: 'var(--dsw-alias-state-error-primary)',
      ok: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      idle: 'var(--dsw-alias-state-idle-primary)',
    }

    const baseBtn = {
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      gap: 6, height: 32, padding: '0 14px', borderRadius: 8,
      border: `1px solid ${T.line1}`,
      background: 'transparent', color: T.text, fontSize: 14, cursor: 'pointer',
      fontFamily: 'inherit', whiteSpace: 'nowrap', textAlign: 'center',
    }
    const S = {
      btn: baseBtn,
      primary: { ...baseBtn, background: T.brand, border: 'none', color: T.onBrand, fontWeight: 500 },
      quiet: { ...baseBtn, border: 'none', padding: '0 8px' },
      input: {
        width: '100%', boxSizing: 'border-box', height: 34, padding: '0 11px',
        borderRadius: 8, border: `1px solid ${T.line1}`, background: T.bg,
        color: T.text, fontSize: 14, fontFamily: 'inherit',
      },
      area: {
        width: '100%', boxSizing: 'border-box', minHeight: 92, padding: '9px 11px',
        borderRadius: 9, border: `1px solid ${T.line1}`, background: T.bg,
        color: T.text, fontSize: 14, fontFamily: 'inherit', lineHeight: 1.65,
        resize: 'none',
      },
      card: {
        background: T.layer1, border: `1px solid ${T.line1}`,
        borderRadius: 10, padding: 14,
      },
      h: { fontSize: 16, fontWeight: 600, color: T.text, margin: '0 0 10px' },
      label: { fontSize: 13, color: T.sub, marginBottom: 5, display: 'block' },
      tag: {
        display: 'inline-block', padding: '2px 9px', borderRadius: 999,
        fontSize: 13, border: `1px solid ${T.line1}`, color: T.sub,
      },
      row: {
        display: 'flex', alignItems: 'center', gap: 8, width: '100%',
        padding: '8px 9px', borderRadius: 8, border: 'none', background: 'transparent',
        color: T.text, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer',
        textAlign: 'left', boxSizing: 'border-box',
      },
      paper: {
        flex: 1, minHeight: 0, overflow: 'auto', background: '#eef1f5',
        border: `1px solid ${T.line1}`, borderRadius: 8, padding: '16px 10px',
      },
      a4: { maxWidth: 720, margin: '0 auto', display: 'grid', gap: 14 },
      sheet: {
        width: '100%', display: 'block', background: '#fff', borderRadius: 3,
        boxShadow: '0 2px 10px rgba(0,0,0,0.14)',
      },
      sheetBox: {
        background: '#fff', borderRadius: 3, boxShadow: '0 2px 12px rgba(0,0,0,0.14)',
        overflow: 'hidden',
      },
    }

    function disabledStyle(on) {
      return on ? { opacity: 0.45, cursor: 'not-allowed' } : null
    }

    /* ---------------------------------------------------------- 请求 */
    async function api(path, payload, method) {
      const res = await fetch(API + path, {
        method: method || (payload ? 'POST' : 'GET'),
        headers: payload ? { 'content-type': 'application/json' } : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.ok === false) throw new Error(data.error || ('请求失败 ' + res.status))
      return data
    }

    function readFileBase64(file) {
      return new Promise((resolve, reject) => {
        const fr = new FileReader()
        fr.onload = () => resolve(String(fr.result))
        fr.onerror = () => reject(new Error('读取文件失败'))
        fr.readAsDataURL(file)
      })
    }

    function readFileText(file) {
      return new Promise((resolve, reject) => {
        const fr = new FileReader()
        fr.onload = () => resolve(String(fr.result))
        fr.onerror = () => reject(new Error('读取文件失败'))
        fr.readAsText(file, 'utf-8')
      })
    }

    function useEscape(active, onEscape) {
      useEffect(() => {
        if (!active) return
        const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); onEscape() } }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [active, onEscape])
    }

    /* ---------------------------------------------------------- 小组件 */
    function Btn({ children, primary, danger, style, ...rest }) {
      const s = danger
        ? { ...S.btn, color: T.danger, borderColor: T.danger }
        : primary ? S.primary : S.btn
      return h('button', {
        ...rest,
        style: { ...s, ...disabledStyle(rest.disabled), ...(style || {}) },
      }, children)
    }

    function Field({ label, value, onChange, placeholder, id, autoFocus, onKeyDown }) {
      const inputId = id || ('fs-' + label)
      return h('div', { style: { marginBottom: 10 } },
        h('label', { htmlFor: inputId, style: S.label }, label),
        h('input', {
          id: inputId, style: S.input, value: value ?? '', placeholder,
          autoFocus, onKeyDown,
          onChange: e => onChange(e.target.value),
        }))
    }

    function formatDraftRelease(d) {
      if (!d) return ''
      if (d.releaseAt) return d.releaseAt
      if (d.baseDate && d.releaseTime) return d.baseDate + ' ' + d.releaseTime
      return d.baseDate || ''
    }

    const FILENAME_TOKENS = [
      { token: '{YYYYMMDD}', tip: '紧凑日期 20261202' },
      { token: '{HH}', tip: '发布小时（如 10、18）' },
      { token: '{YYYY-MM-DD}', tip: '横杠日期 2026-12-02' },
      { token: '{YYYY}', tip: '年份 2026' },
      { token: '{MM}', tip: '两位月份 12' },
      { token: '{DD}', tip: '两位日期 02' },
      { token: '{期号}', tip: '当期填出的期号' },
      { token: '{模板名}', tip: '当前模板名称' },
    ]

    function previewFileNamePattern(pattern, tplName, baseDateStr, releaseTimeStr) {
      const raw = String(pattern || '').trim() || ((tplName || '预报单') + '_{YYYYMMDD}')
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(baseDateStr || ''))
      const dt = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date()
      const pad2 = n => String(n).padStart(2, '0')
      const YYYY = String(dt.getFullYear())
      const YY = YYYY.slice(-2)
      const M = String(dt.getMonth() + 1)
      const MM = pad2(dt.getMonth() + 1)
      const D = String(dt.getDate())
      const DD = pad2(dt.getDate())
      const tm = /^(\d{1,2})(?::(\d{1,2}))?/.exec(String(releaseTimeStr || '10:00'))
      const H = tm ? String(Number(tm[1])) : '10'
      const HH = pad2(tm ? Number(tm[1]) : 10)
      const mm = pad2(tm && tm[2] !== undefined ? Number(tm[2]) : 0)
      const next = new Date(dt.getTime())
      next.setDate(next.getDate() + 1)
      const NYYYY = String(next.getFullYear())
      const NMM = pad2(next.getMonth() + 1)
      const NDD = pad2(next.getDate())
      const map = {
        YYYY, YY, M, MM, D, DD,
        H, HH, mm, HHmm: HH + mm,
        YYYYMMDD: YYYY + MM + DD,
        YYYYMMDDHH: YYYY + MM + DD + HH,
        'YYYY-MM-DD': YYYY + '-' + MM + '-' + DD,
        MMDD: MM + DD,
        'YYYYMMDD+1': NYYYY + NMM + NDD,
        'YYYY-MM-DD+1': NYYYY + '-' + NMM + '-' + NDD,
        '模板名': tplName || '预报单',
        '模板名称': tplName || '预报单',
        '期号': '01',
        '期次': '01',
        '发布时': HH,
        '时次': HH,
      }
      const out = raw.replace(/\{([^{}]+)\}/g, (full, k) => {
        const key = String(k || '').trim()
        return map[key] !== undefined ? map[key] : full
      })
      return {
        sampleReleaseAt: YYYY + '-' + MM + '-' + DD + ' ' + HH + ':' + mm,
        name: (out.replace(/[\\/:*?"<>|\r\n\t]+/g, '_').trim() || 'forecast').slice(0, 120),
      }
    }

    function FileNamePatternBox({ value, onChange, tplName, compact, onSave, saving, savedHint }) {
      const inputRef = useRef(null)
      const insertToken = (tok) => {
        const el = inputRef.current
        const cur = String(value || '')
        if (el && typeof el.selectionStart === 'number') {
          const start = el.selectionStart
          const end = el.selectionEnd
          const next = cur.slice(0, start) + tok + cur.slice(end)
          onChange(next)
          setTimeout(() => {
            try {
              el.focus()
              el.setSelectionRange(start + tok.length, start + tok.length)
            } catch {}
          }, 0)
        } else {
          onChange(cur + tok)
        }
      }
      const prev = previewFileNamePattern(value, tplName)
      return h('div', { style: { display: 'grid', gap: 6 } },
        h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
          h('input', {
            ref: inputRef,
            style: { ...S.input, flex: 1, fontSize: compact ? 13 : 13.5 },
            value: value ?? '',
            placeholder: '例：YB_DY_ZX_24hr_{YYYYMMDD}{HH}_NMFC',
            onChange: e => onChange(e.target.value),
          }),
          onSave
            ? h(Btn, {
              primary: true,
              disabled: saving,
              style: { height: 34, padding: '0 12px', fontSize: 13 },
              onClick: onSave,
            }, saving ? '保存…' : '保存规则')
            : null),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
          FILENAME_TOKENS.map(it => h('button', {
            key: it.token,
            type: 'button',
            title: '点击插入 ' + it.tip,
            onClick: () => insertToken(it.token),
            style: {
              fontSize: 11.5, padding: '2px 7px', borderRadius: 6, cursor: 'pointer',
              border: `1px solid ${T.line1}`, background: T.layer2, color: T.text,
              fontFamily: 'Consolas, monospace', lineHeight: 1.5,
            },
          }, it.token))),
        h('div', {
          style: {
            fontSize: 12, color: T.sub, lineHeight: 1.6,
            wordBreak: 'break-all',
          },
        },
          '示例（预报发布时间 ' + prev.sampleReleaseAt + '）→ ',
          h('span', { style: { color: T.text, fontWeight: 600, fontFamily: 'Consolas, inherit' } },
            prev.name + '.docx'),
          savedHint
            ? h('span', { style: { marginLeft: 8, color: T.ok, fontWeight: 600 } }, savedHint)
            : null))
    }

    function Empty({ text, children }) {
      return h('div', {
        style: {
          padding: 28, textAlign: 'center', fontSize: 12.5, color: T.sub,
          lineHeight: 1.9, border: `1px dashed ${T.line1}`, borderRadius: 10,
        },
      }, h('div', {}, text), children ? h('div', { style: { marginTop: 12 } }, children) : null)
    }

    function Err({ msg }) {
      if (!msg) return null
      return h('div', {
        role: 'alert',
        style: {
          margin: '8px 0', padding: '8px 10px', borderRadius: 8, fontSize: 12,
          color: T.text, background: T.layer2, borderLeft: `3px solid ${T.danger}`,
          whiteSpace: 'pre-wrap', lineHeight: 1.6,
        },
      }, msg)
    }

    function Modal({ title, onClose, children, width }) {
      useEscape(true, onClose)
      return h('div', {
        onMouseDown: e => { if (e.target === e.currentTarget) onClose() },
        style: {
          position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(0,0,0,0.5)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 32,
        },
      }, h('div', {
        role: 'dialog', 'aria-modal': true, 'aria-label': title,
        style: {
          background: T.bg, borderRadius: 12, padding: 16,
          width: width || 'min(760px, 100%)', maxHeight: '82vh', overflow: 'auto',
          border: `1px solid ${T.line1}`,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', marginBottom: 10 } },
          h('div', { style: { ...S.h, margin: 0, flex: 1 } }, title),
          h('button', {
            onClick: onClose, 'aria-label': '关闭', title: '关闭',
            style: { ...S.quiet, height: 26, color: T.sub },
          }, '✕')),
        children))
    }

    /* --------------------------------------------------- 图片：禁止拖拽 */
    function Img({ src, alt, style }) {
      return h('img', {
        src, alt: alt || '',
        draggable: false,
        onDragStart: e => e.preventDefault(),
        style: {
          userSelect: 'none', WebkitUserSelect: 'none', WebkitUserDrag: 'none',
          ...(style || {}),
        },
      })
    }

    /* ------------------------------------------- 轻量 Markdown 渲染 */
    function mdInline(text, keyBase) {
      const parts = String(text || '').split(/(`[^`]+`|\*\*[^*]+\*\*)/g)
      return parts.filter(x => x !== '').map((p, i) => {
        if (/^`[^`]+`$/.test(p)) {
          return h('code', {
            key: keyBase + 'c' + i,
            style: {
              padding: '1px 5px', borderRadius: 4, fontSize: '0.92em',
              background: 'rgba(127,127,127,0.16)', fontFamily: 'Consolas, monospace',
            },
          }, p.slice(1, -1))
        }
        if (/^\*\*[^*]+\*\*$/.test(p)) {
          return h('strong', { key: keyBase + 'b' + i }, p.slice(2, -2))
        }
        return h('span', { key: keyBase + 't' + i }, p)
      })
    }

    function Md({ text }) {
      const lines = String(text || '').replace(/\r/g, '').split('\n')
      const out = []
      let listItems = null
      let listTag = 'ul'
      const flush = () => {
        if (!listItems || !listItems.length) { listItems = null; return }
        out.push(h(listTag, {
          key: 'lg' + out.length,
          style: { margin: '4px 0 9px', paddingLeft: 22, lineHeight: 1.85, fontSize: 14.5 },
        }, listItems))
        listItems = null
      }
      for (let i = 0; i < lines.length; i += 1) {
        const raw = lines[i]
        const line = raw.replace(/\s+$/, '')
        if (!line.trim()) { flush(); continue }

        // 表格：连续的 | 行
        if (/^\s*\|.*\|\s*$/.test(line)) {
          const rows = []
          let k = i
          while (k < lines.length && /^\s*\|.*\|\s*$/.test(lines[k])) {
            const cells = lines[k].trim().replace(/^\|/, '').replace(/\|$/, '')
              .split('|').map(x => x.trim())
            if (!cells.every(x => /^:?-{2,}:?$/.test(x) || x === '')) rows.push(cells)
            k += 1
          }
          i = k - 1
          flush()
          if (rows.length) {
            const width = Math.max(...rows.map(r => r.length))
            out.push(h('table', {
              key: 'tb' + i,
              style: {
                borderCollapse: 'collapse', width: '100%', fontSize: 13.5,
                margin: '9px 0',
              },
            }, h('tbody', {}, rows.map((r, ri) => h('tr', { key: ri },
              r.concat(Array(Math.max(0, width - r.length)).fill('')).map((c, ci) => h(
                ri === 0 ? 'th' : 'td',
                {
                  key: ci,
                  style: {
                    border: `1px solid ${T.line1}`,
                    padding: '5px 8px',
                    textAlign: ci === 0 ? 'left' : 'left',
                    background: ri === 0 ? T.layer2 : 'transparent',
                    fontWeight: ri === 0 ? 600 : 400,
                    lineHeight: 1.6,
                  },
                },
                mdInline(c, 'td' + ri + '_' + ci))))))))
          }
          continue
        }

        const head = /^(#{1,6})\s+(.*)$/.exec(line)
        if (head) {
          flush()
          const level = head[1].length
          out.push(h('div', {
            key: 'h' + i,
            style: {
              fontSize: level <= 1 ? 16.5 : level === 2 ? 15.5 : 14.5,
              fontWeight: 700, margin: i ? '14px 0 6px' : '0 0 6px',
              color: T.text, lineHeight: 1.5,
            },
          }, mdInline(head[2], 'h' + i)))
          continue
        }

        if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
          flush()
          out.push(h('div', {
            key: 'hr' + i,
            style: { height: 1, background: T.line1, margin: '10px 0' },
          }))
          continue
        }

        const quote = /^>\s?(.*)$/.exec(line)
        if (quote) {
          flush()
          out.push(h('div', {
            key: 'q' + i,
            style: {
              borderLeft: `3px solid ${T.line1}`, paddingLeft: 10, margin: '6px 0',
              color: T.sub, fontSize: 14, lineHeight: 1.85,
            },
          }, mdInline(quote[1], 'q' + i)))
          continue
        }

        const ul = /^\s*[-*+]\s+(.*)$/.exec(line)
        const ol = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
        if (ul || ol) {
          const ordered = !!ol
          if (!listItems || listTag !== (ordered ? 'ol' : 'ul')) {
            flush()
            listTag = ordered ? 'ol' : 'ul'
            listItems = []
          }
          const depth = Math.min(3, Math.floor((raw.match(/^\s*/) || [''])[0].length / 2))
          listItems.push(h('li', {
            key: 'li' + i, style: { marginLeft: depth * 12, marginBottom: 2 },
          }, mdInline(ordered ? ol[2] : ul[1], 'li' + i)))
          continue
        }

        flush()
        out.push(h('div', {
          key: 'p' + i,
          style: { fontSize: 14.5, lineHeight: 1.85, margin: '5px 0', color: T.text },
        }, mdInline(line, 'p' + i)))
      }
      flush()
      return h('div', {}, out)
    }

    /** 去掉内部字段代号，别让用户看到 f13 这种。 */
    function stripCodes(text) {
      return String(text || '')
        // 组合代号前缀（f8/f9/f10: 或 f8、f9：）整段清掉，别留下 //:
        .replace(/^\s*(?:(?:f|b|t|im)\d{1,3}\s*[/\\、,，\s]*)+\.?\s*[:：]?\s*/gim, '')
        .replace(/\b(?:f|b|t|im)\d{1,3}\b/g, '')
        .replace(/字段\s*\d+/g, '')
        .replace(/^[：:、，,\/\\]+\s*/gm, '')
        .replace(/[ \t]{2,}/g, ' ')
        .trim()
    }

    /** 把缺项清单拆成「字段名 + 原因」，顺手清掉模型客套和残留符号。 */
    function parseMissingItems(list) {
      const out = []
      const seen = new Set()
      for (const raw of list || []) {
        let text = stripCodes(String(raw))
        if (!text) continue
        // 模型尾巴：请确认是否改用…
        if (/^(请确认|建议确认|如需|可考虑|请核对是否)/.test(text)) continue
        if (Array.isArray(list) && list.length > 1 && /^[\/\\:：、，,]+$/.test(text)) continue

        let label = ''
        let reason = text
        const m = /^([^：:]{1,18})[：:]\s*(.+)$/.exec(text)
        if (m) {
          label = m[1].trim(); reason = m[2].trim()
        } else {
          // 没有冒号：开头那截像字段名才当胶囊，否则从正文里认一个指标名
          const cut = /^(.{2,12}?)[，,。；;（(]/.exec(text)
          const head = cut ? cut[1].trim() : ''
          const generic = /^(库中|数据库|未找到|缺少|暂无|没有)/.test(head)
          if (head && !generic) {
            label = head
            reason = text.slice(cut[0].length - 1).trim()
          } else {
            const kw = /(浪高|波高|潮位|潮态|流速|流向|风向|风力|阵风|水温|浪向|时段|期号|日期|站名|预报员|潮汐)/
              .exec(text)
            if (kw) label = kw[1]
          }
        }
        reason = String(reason || '').replace(/^[：:、，,\/\\]+\s*/, '').trim()
        if (!reason) continue
        const base = label || reason
        const key = base.replace(/\s/g, '').slice(0, 24)
        if (seen.has(key)) continue
        // 同一来源的分组缺项 vs 单字段缺项：名字互相包含且原因开头一致，只留详细的那条
        const reasonHead = reason.replace(/\s/g, '').slice(0, 14)
        let dup = false
        for (const prev of out) {
          const prevHead = prev.reason.replace(/\s/g, '').slice(0, 14)
          if (prevHead !== reasonHead) continue
          const a = prev.label.replace(/\s/g, '')
          const b = base.replace(/\s/g, '')
          if (a && b && (a.includes(b) || b.includes(a))) { dup = true; break }
        }
        if (dup) continue
        seen.add(key)
        out.push({ label: label || '待补', reason })
      }
      return out
    }

    /** 缺项卡片：可折叠的「字段胶囊 + 原因」列表。 */
    function MissingCard({ items }) {
      const list = items || []
      const [open, setOpen] = useState(list.length <= 6)
      useEffect(() => { setOpen(list.length <= 6) }, [list.length])
      if (!list.length) return null
      const collapsible = list.length > 4
      const shown = collapsible && !open ? list.slice(0, 2) : list

      return h('div', {
        style: {
          marginTop: 12, marginBottom: 4, borderRadius: 10,
          background: 'rgba(245, 158, 11, 0.06)',
          border: '1px solid rgba(245, 158, 11, 0.32)',
          overflow: 'hidden',
        },
      },
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '10px 12px',
            borderBottom: shown.length ? '1px solid rgba(245, 158, 11, 0.20)' : 'none',
          },
        },
          h('div', { style: { fontSize: 14, fontWeight: 700, color: '#92400e' } },
            '待补数据缺项'),
          h('span', {
            style: {
              fontSize: 12, lineHeight: '18px', padding: '0 8px', borderRadius: 9,
              background: 'rgba(245, 158, 11, 0.18)', color: '#92400e', fontWeight: 600,
            },
          }, '共 ' + list.length + ' 项'),
          h('div', { style: { flex: 1 } }),
          collapsible
            ? h('button', {
              onClick: () => setOpen(v => !v),
              style: {
                border: 'none', background: 'transparent', cursor: 'pointer',
                fontFamily: 'inherit', fontSize: 12.5, color: '#a8791a',
                padding: '2px 4px', borderRadius: 6,
              },
            }, open ? '收起' : '展开全部')
            : null),
        shown.length
          ? h('div', { style: { display: 'grid', gap: 8, padding: '10px 12px 12px' } },
            shown.map((it, i) => h('div', {
              key: i,
              style: {
                display: 'flex', alignItems: 'flex-start', gap: 8,
                padding: '8px 10px', borderRadius: 8,
                background: 'rgba(255, 255, 255, 0.72)',
                border: '1px solid rgba(245, 158, 11, 0.16)',
              },
            },
              h('span', {
                style: {
                  flexShrink: 0, fontSize: 12.5, lineHeight: '20px', padding: '0 8px',
                  borderRadius: 7, background: 'rgba(245, 158, 11, 0.16)',
                  color: '#92400e', fontWeight: 600, whiteSpace: 'nowrap',
                },
              }, it.label),
              h('span', {
                style: {
                  flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.75,
                  color: '#7c4a03', wordBreak: 'break-word',
                },
              }, it.reason))))
          : null,
        collapsible && !open
          ? h('div', {
            style: { padding: '0 12px 10px', fontSize: 12.5, color: '#a8791a' },
          }, '还有 ' + (list.length - shown.length) + ' 项，点「展开全部」查看')
          : null)
    }

    /* --------------------------------------------- Harness 风格对话输入 */
    function ChatBox({ value, onChange, onSend, placeholder, busy }) {
      const ref = useRef(null)
      const [grown, setGrown] = useState(false)

      useEffect(() => {
        const el = ref.current
        if (!el) return
        el.style.height = '76px'
        el.style.height = Math.min(200, Math.max(76, el.scrollHeight)) + 'px'
        setGrown(el.scrollHeight > 194)
      }, [value])

      const send = () => { if (String(value || '').trim() && !busy) onSend() }
      const canSend = !busy && !!String(value || '').trim()

      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column',
          padding: '10px 10px 8px 12px',
          borderRadius: 12, border: `1px solid ${T.line1}`,
          background: T.bg, boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
        },
      },
        h('textarea', {
          ref, rows: 3, value,
          placeholder: placeholder || '输入修改意见，回车直接发送…',
          onChange: e => onChange(e.target.value),
          onKeyDown: e => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
          },
          style: {
            display: 'block', width: '100%', height: 76, minHeight: 76, maxHeight: 200,
            resize: 'none', border: 'none', outline: 'none', background: 'transparent',
            color: T.text, fontSize: 14.5, lineHeight: '22px', fontFamily: 'inherit',
            padding: '2px 2px 0', boxSizing: 'border-box',
            overflowY: grown ? 'auto' : 'hidden',
          },
        }),
        h('div', {
          style: {
            display: 'flex', justifyContent: 'flex-end', alignItems: 'center',
            paddingTop: 6,
          },
        },
          h('button', {
            onClick: send, disabled: !canSend, title: '发送',
            style: {
              ...S.primary, height: 32, minWidth: 64, padding: '0 16px',
              borderRadius: 9, flexShrink: 0, display: 'inline-flex',
              alignItems: 'center', justifyContent: 'center',
              lineHeight: '32px', textAlign: 'center',
              ...disabledStyle(!canSend),
            },
          }, busy || '发送')))
    }

    /* ------------------------------------------------ 右栏：一通到底 */
    function SidePanel({ title, subtitle, header, children, footer, width, bodyRef }) {
      return h('div', {
        style: {
          width: width || 420, flexShrink: 0, height: '100%', minHeight: 0,
          display: 'flex', flexDirection: 'column',
          borderLeft: `1px solid ${T.line1}`, background: T.layer1,
        },
      },
        (title || subtitle || header)
          ? h('div', {
            style: {
              flexShrink: 0, padding: '12px 16px', borderBottom: `1px solid ${T.line1}`,
            },
          },
            title ? h('div', { style: { fontSize: 15.5, fontWeight: 600 } }, title) : null,
            subtitle
              ? h('div', { style: { fontSize: 13, color: T.sub, marginTop: 3 } }, subtitle)
              : null,
            header || null)
          : null,
        h('div', {
          ref: bodyRef || null,
          style: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 16px' },
        }, children),
        footer
          ? h('div', {
            style: {
              flexShrink: 0, padding: '12px 16px', borderTop: `1px solid ${T.line1}`,
              background: T.layer1,
            },
          }, footer)
          : null)
    }

    /* ==================================================== XML 分块文档 */
    /** 兜底：万一母版里还有 {{fN}}，前端也当等宽下划线显示。 */
    function plainT(t) {
      return String(t == null ? '' : t).replace(/\{\{\s*\w+\s*\}\}/g, '＿＿＿＿')
    }

    function runStyle(r) {
      return {
        fontFamily: r.font ? `'${r.font}', 'Songti SC', 'SimSun', serif` : undefined,
        fontSize: r.sz ? (r.sz * 1.05) + 'px' : undefined,
        fontWeight: r.b ? 700 : 400,
        color: r.color || undefined,
        textDecoration: r.u ? 'underline' : (r.s ? 'line-through' : undefined),
        whiteSpace: 'pre-wrap',
      }
    }

    function groupBlockUnits(page) {
      const units = []
      for (const n of page.nodes || []) {
        const id = n.blockId || null
        if (id && units.length && units[units.length - 1].blockId === id) {
          units[units.length - 1].nodes.push(n)
        } else {
          units.push({ blockId: id, nodes: [n] })
        }
      }
      return units
    }

    function tableGrid(node) {
      const rows = node.rows || []
      return rows.map((row, ri) => {
        const cells = []
        let col = 0
        for (const cell of row.cells || []) {
          const colIndex = col
          col += cell.span || 1
          if (cell.vMerge === 'continue') continue
          let rowSpan = 1
          if (cell.vMerge === 'restart') {
            let k = ri + 1
            while (k < rows.length) {
              const below = rows[k].cells || []
              let acc = 0
              let hit = null
              for (const c of below) {
                if (acc === colIndex) { hit = c; break }
                acc += c.span || 1
              }
              if (!hit || hit.vMerge !== 'continue') break
              rowSpan += 1
              k += 1
            }
          }
          cells.push({
            cell, colSpan: (cell.span || 1) > 1 ? cell.span : undefined,
            rowSpan: rowSpan > 1 ? rowSpan : undefined,
          })
        }
        return { key: ri, cells }
      })
    }

    function BlockBody({ nodes, imageUrl, meta }) {
      return h('div', { style: { display: 'grid', gap: 2 } },
        nodes.map((node, ni) => {
          if (node.kind === 'table') {
            const grid = tableGrid(node)
            return h('table', {
              key: ni,
              style: { width: '100%', borderCollapse: 'collapse', fontSize: 12.6, tableLayout: 'fixed' },
            }, h('tbody', {}, grid.map(row => h('tr', { key: row.key },
              row.cells.map((c, ci) => h('td', {
                key: ci, colSpan: c.colSpan, rowSpan: c.rowSpan,
                style: {
                  border: '1px solid #333', padding: '2px 4px', verticalAlign: 'middle',
                  textAlign: (c.cell.paras[0] && c.cell.paras[0].align) || 'center',
                },
              }, (c.cell.paras || []).map((p2, pi) => h('div', {
                key: pi, style: { textAlign: p2.align },
              }, (p2.runs || []).map((r, r2) => h('span', { key: r2, style: runStyle(r) }, plainT(r.t)))))))))))
          }

          if (node.kind === 'image') {
            const rawW = meta && meta.x1 > meta.x0 ? Math.round((meta.x1 - meta.x0) * 1.15) : 0
            const isSmallLeft = rawW > 0 && rawW < 200 && meta && meta.x0 < 180
            return h('div', {
              key: ni,
              style: { textAlign: isSmallLeft ? 'left' : 'center', padding: '4px 0' },
            },
              imageUrl
                ? h(Img, {
                  src: imageUrl, alt: '插图',
                  style: {
                    width: rawW > 0 ? rawW + 'px' : undefined,
                    maxWidth: '90%', display: 'inline-block',
                  },
                })
                : h('div', {
                  style: {
                    padding: 18, color: '#8a97a6', fontSize: 12,
                    border: '1px dashed #c2ccd6', borderRadius: 6,
                  },
                }, '〔插图〕'))
          }

          const hasTabs = node.tabSegments && node.tabSegments.length > 1
          const border = node.border
          const style = {
            textAlign: node.align === 'center' ? 'center' : node.align === 'right' ? 'right' : 'left',
            textIndent: node.indent ? (node.indent * 1.05) + 'px' : 0,
            paddingTop: node.before ? Math.min(18, node.before) + 'px' : 0,
            lineHeight: node.line ? (node.line * 1.05) + 'px' : 1.75,
            borderBottom: border ? `${border.size}px solid ${border.color}` : undefined,
            paddingBottom: border ? 4 : 0,
          }

          if (hasTabs) {
            return h('div', {
              key: ni,
              style: {
                display: 'flex', justifyContent: 'space-between',
                alignItems: 'baseline', gap: 12, ...style,
              },
            }, node.tabSegments.map((seg, si) => h('span', {
              key: si,
              style: { fontSize: 13.4, fontWeight: node.runs[0] && node.runs[0].b ? 600 : 400 },
            }, plainT(seg))))
          }

          return h('div', { key: ni, style },
            (node.runs || []).map((r, i) => h('span', { key: i, style: runStyle(r) }, plainT(r.t))))
        }))
    }

    function DocView({ doc, blocks, bindings, sel, onPick, imageUrl }) {
      const byId = {}
      for (const b of blocks || []) byId[b.id] = b
      const pg = doc.page || { marginTop: 60 }

      return h('div', { style: S.a4 },
        (doc.pages || []).map((page, pi) => h('div', { key: pi, style: S.sheetBox },
          h('div', {
            style: {
              padding: `${Math.min(64, (pg.marginTop || 60) * 1.05)}px 28px 28px`,
              fontFamily: "'Songti SC', 'SimSun', serif", color: '#111',
            },
          }, groupBlockUnits(page).map((unit, ui) => {
            const meta = unit.blockId ? byId[unit.blockId] : null
            const configurable = !!(meta && meta.configurable)
            const configured = !!(meta && meta.configured)
            const key = meta ? (meta.groupId || meta.id) : null
            const rule = key && bindings && bindings[key] ? bindings[key].rule : ''
            const imageNode = unit.nodes.find(n => n.kind === 'image')
            const imageSrc = imageNode && meta && meta.imageId && imageUrl
              ? imageUrl(meta.imageId) : null
            const active = configurable && sel === key

            return h('div', {
              key: ui,
              onClick: configurable ? () => onPick(key) : undefined,
              style: {
                position: 'relative',
                margin: configurable ? '6px 0' : '2px 0',
                padding: configurable ? '8px 10px' : '0 2px',
                borderRadius: 8,
                border: configurable
                  ? `1px ${configured ? 'solid #2b7de9' : 'dashed #e0a020'}`
                  : '1px solid transparent',
                background: active ? 'rgba(43,125,233,0.12)'
                  : (configurable ? 'rgba(255,255,255,0.6)' : 'transparent'),
                boxShadow: active ? '0 0 0 2px rgba(43,125,233,0.32)' : 'none',
                cursor: configurable ? 'pointer' : 'default',
                transition: 'background .12s, box-shadow .12s',
              },
            },
              configurable
                ? h('span', {
                  style: {
                    position: 'absolute', top: -9, right: 8, fontSize: 10, lineHeight: '17px',
                    padding: '0 6px', borderRadius: 9, color: '#fff',
                    background: configured ? '#2b7de9' : '#e0a020',
                  },
                }, configured ? '✓ 已标注' : '待标注 · 点击配置')
                : null,
              h(BlockBody, { nodes: unit.nodes, imageUrl: imageSrc, meta }),
              configurable && configured && rule
                ? h('div', {
                  style: {
                    marginTop: 6, padding: '5px 8px', borderRadius: 6, fontSize: 11.5,
                    background: 'rgba(43,125,233,0.09)', color: '#2b6bb0', lineHeight: 1.7,
                  },
                }, rule)
                : null)
          })))))
    }

    /* ============================================ 原生 OpenXML 预览与交互画布 (docx-preview) */
    let __docxVendorPromise = null
    function loadScriptTag(src) {
      return new Promise((resolve, reject) => {
        const s = document.createElement('script')
        s.src = src
        s.async = true
        s.onload = () => resolve()
        s.onerror = () => reject(new Error('加载预览组件失败: ' + src))
        document.head.appendChild(s)
      })
    }
    function ensureDocxPreview() {
      if (window.docx && window.docx.parseAsync && window.docx.renderDocument) {
        return Promise.resolve(window.docx)
      }
      if (!__docxVendorPromise) {
        __docxVendorPromise = (window.JSZip
          ? Promise.resolve()
          : loadScriptTag(API + '/vendor/jszip.min.js'))
          .then(() => loadScriptTag(API + '/vendor/docx-preview.min.js'))
          .then(() => {
            if (!window.docx || !window.docx.parseAsync) {
              throw new Error('docx-preview 未正确初始化')
            }
            return window.docx
          })
          .catch((e) => {
            __docxVendorPromise = null
            throw e
          })
      }
      return __docxVendorPromise
    }

    const DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
    const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    const VML_NS = 'urn:schemas-microsoft-com:vml'
    const XPATH_PREFIX = new Map([
      [WORD_NS, 'w'],
      ['http://schemas.openxmlformats.org/officeDocument/2006/math', 'm'],
      ['http://schemas.openxmlformats.org/drawingml/2006/main', 'a'],
      [DRAWING_NS, 'wp'],
      ['http://schemas.openxmlformats.org/drawingml/2006/picture', 'pic'],
      ['http://schemas.openxmlformats.org/markup-compatibility/2006', 'mc'],
      [VML_NS, 'v'],
    ])

    function docxSourceLocation(part, element) {
      const steps = []
      for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
        let index = 1
        for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
          if (sib.localName === node.localName && sib.namespaceURI === node.namespaceURI) index += 1
        }
        const pfx = XPATH_PREFIX.get(node.namespaceURI || '')
        const name = pfx
          ? (pfx + ':' + node.localName)
          : node.namespaceURI
            ? `*[local-name()='${node.localName}' and namespace-uri()='${node.namespaceURI}']`
            : node.localName
        const hasElemParent = !!(node.parentElement && node.parentElement.nodeType === 1)
        steps.unshift(name + (hasElemParent ? '[' + index + ']' : ''))
      }
      return {
        part: String(part || '').replace(/^\//, '').replace(/\\/g, '/'),
        xpath: '/' + steps.join('/'),
      }
    }

    function parseDrawingAnchor(node) {
      if (node.namespaceURI !== DRAWING_NS || node.localName !== 'anchor'
          || node.getAttribute('simplePos') === '1') return null
      const x = node.getElementsByTagNameNS(DRAWING_NS, 'positionH')[0]
      const y = node.getElementsByTagNameNS(DRAWING_NS, 'positionV')[0]
      if (!x || !y) return null
      const relH = x.getAttribute('relativeFrom') || ''
      const relV = y.getAttribute('relativeFrom') || ''
      const readOff = pos => pos.getElementsByTagNameNS(DRAWING_NS, 'posOffset')[0]?.textContent
      const lx = readOff(x)
      const ty = readOff(y)
      if (lx == null || ty == null || !Number.isFinite(Number(lx)) || !Number.isFinite(Number(ty))) {
        return null
      }
      const behind = node.getAttribute('behindDoc')
      const pageRel = relH === 'page' || relV === 'page'
      if (!pageRel && (relH !== 'column' && relH !== 'margin')) return null
      return {
        left: Number(lx) / 12700,
        top: Number(ty) / 12700,
        behind: behind === '1' || behind === 'true',
        scope: pageRel ? 'page' : 'para',
      }
    }

    function parseCenteredTable(node) {
      const props = Array.from(node.children || []).find(
        c => c.localName === 'tblPr' && c.namespaceURI === WORD_NS)
      const pos = props && props.getElementsByTagNameNS(WORD_NS, 'tblpPr')[0]
      if (!pos || pos.getAttributeNS(WORD_NS, 'tblpXSpec') !== 'center'
          || pos.getAttributeNS(WORD_NS, 'vertAnchor') !== 'text') return null
      const horiz = pos.getAttributeNS(WORD_NS, 'horzAnchor')
      if (horiz !== 'page' && horiz !== 'margin' && horiz !== 'text') return null
      const top = Number(pos.getAttributeNS(WORD_NS, 'tblpY'))
      if (Number.isFinite(top) && top >= 0) return { top: top / 20, page: horiz === 'page' }
      return null
    }

    function parsePtVal(v) {
      if (!v) return undefined
      const s = String(v).trim()
      if (/^-?(?:\d+(?:\.\d+)?|\.\d+)pt$/i.test(s)) return Number.parseFloat(s)
      if (/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(s)) return Number.parseFloat(s)
      return undefined
    }

    function parseVmlWeightPt(v) {
      if (!v) return 1.5
      const s = String(v).trim()
      if (/pt$/i.test(s)) return Number.parseFloat(s) || 1.5
      if (/px$/i.test(s)) return (Number.parseFloat(s) || 2) * 0.75
      const num = Number.parseFloat(s)
      if (!Number.isFinite(num) || num <= 0) return 1.5
      // OpenXML / VML <v:stroke weight="28440"> 无单位整数为 EMU（1pt = 12700 EMU）
      return num > 20 ? (num / 12700) : num
    }

    function parseHorizontalVmlLine(node) {
      const line = node.firstElementChild
      if (!line || line.namespaceURI !== VML_NS || line.localName !== 'line') return null
      if (/^(f|false|0)$/i.test(line.getAttribute('stroked') || '')) return null
      const st = document.createElement('span').style
      st.cssText = line.getAttribute('style') || ''
      let width = parsePtVal(st.width)
      let left = (parsePtVal(st.left) || 0) + (parsePtVal(st.marginLeft) || 0)
      let top = (parsePtVal(st.top) || 0) + (parsePtVal(st.marginTop) || 0)
      const fromAttr = line.getAttribute('from')
      const toAttr = line.getAttribute('to')
      if ((width === undefined || width <= 0) && fromAttr && toAttr) {
        const fp = fromAttr.split(',').map(parsePtVal)
        const tp = toAttr.split(',').map(parsePtVal)
        if (fp.length === 2 && tp.length === 2 && fp[0] !== undefined && tp[0] !== undefined) {
          if (Math.abs((tp[1] || 0) - (fp[1] || 0)) <= 3) {
            width = Math.abs(tp[0] - fp[0])
            left += Math.min(fp[0], tp[0])
            top += fp[1] || 0
          }
        }
      }
      if (!width || width <= 0) return null
      const stroke = line.getElementsByTagNameNS(VML_NS, 'stroke')[0]
      const rawColor = (stroke && stroke.getAttribute('color'))
        || line.getAttribute('strokecolor') || '#000000'
      st.color = ''
      st.color = rawColor
      if (!st.color) return null
      const weight = Math.max(0.75,
        parseVmlWeightPt((stroke && stroke.getAttribute('weight')) || line.getAttribute('strokeweight')))
      return { left, top, width, weight, color: st.color, abs: st.position === 'absolute' }
    }

    function applyIframeLayoutFixes(doc) {
      if (!doc) return
      const runScalePass = () => {
        const scaledParas = new Set()
        doc.querySelectorAll('span[data-w-scale]').forEach(sp => {
          const p = sp.closest('p')
          if (p) scaledParas.add(p)
        })
        scaledParas.forEach(p => {
          const spans = Array.from(p.querySelectorAll('span[data-w-scale]'))
          const allCondensed = spans.length > 0 && spans.every(sp => Number(sp.getAttribute('data-w-scale')) < 0.95)
          if (allCondensed) p.style.whiteSpace = 'nowrap'
          spans.forEach(sp => {
            const s = Number.parseFloat(sp.getAttribute('data-w-scale') || '1')
            if (!Number.isFinite(s) || s <= 0 || Math.abs(s - 1) < 0.02) return
            // 先归零重测未缩放的布局像素宽度 offsetWidth（不受父级 CSS zoom 污染），并以合法 CSS 0 50% 左基准缩放
            sp.style.display = 'inline-block'
            sp.style.transform = 'none'
            sp.style.marginRight = '0px'
            sp.style.transformOrigin = '0 50%'
            const w0 = sp.offsetWidth
            sp.style.transform = `scaleX(${s})`
            if (w0 > 0) sp.style.marginRight = `${((s - 1) * w0).toFixed(2)}px`
          })
        })
      }
      runScalePass()
      if (doc.fonts && doc.fonts.ready && typeof doc.fonts.ready.then === 'function') {
        doc.fonts.ready.then(() => { try { runScalePass() } catch {} }).catch(() => {})
      }
    }

    async function renderLocatedDocxHtml(arrayBuffer) {
      const docxLib = await ensureDocxPreview()
      const { parseAsync, renderDocument, defaultOptions } = docxLib
      const options = {
        keepOrigin: true,
        ignoreLastRenderedPageBreak: false,
        renderAltChunks: false,
        useBase64URL: true,
      }
      const doc = await parseAsync(arrayBuffer, options)
      const parser = doc._parser
      const locations = new Map()
      const drawingAnchors = new Map()
      const tablePositions = new Map()
      const vmlLines = new Map()
      const vmlNoStroke = new Set()
      const runScales = new Map()
      const markers = new WeakMap()
      const markerLines = new WeakMap()
      const markerNoStroke = new WeakSet()
      const floatingObjects = new Map()
      const floatingTables = new Map()
      const markerPrefix = 'fs-loc-' + Math.random().toString(36).slice(2, 9) + '-'
      let nextMarker = 0
      let partPath = ''

      // 增强 OpenXML 段落与字符属性解析：遵循 ECMA-376 <w:jc>、<w:w>、<w:spacing>、<w:szCs> 与东亚字体空格宽度规则
      const origParsePPr = parser.parseParagraphProperties
      if (typeof origParsePPr === 'function') {
        parser.parseParagraphProperties = function (elem, paragraph) {
          const r = origParsePPr.call(this, elem, paragraph)
          const jc = elem && elem.getElementsByTagNameNS(WORD_NS, 'jc')[0]
          const jcVal = jc && (jc.getAttributeNS(WORD_NS, 'val') || jc.getAttribute('w:val') || jc.getAttribute('val'))
          if (jcVal === 'distribute' && paragraph && paragraph.cssStyle) {
            paragraph.cssStyle['text-align'] = 'center'
          }
          return r
        }
      }
      const origParseRPr = parser.parseRunProperties
      if (typeof origParseRPr === 'function') {
        parser.parseRunProperties = function (elem, run) {
          const r = origParseRPr.call(this, elem, run)
          if (!elem || !run) return r
          run.cssStyle = run.cssStyle || {}
          const wNode = elem.getElementsByTagNameNS(WORD_NS, 'w')[0]
          const wVal = Number.parseFloat((wNode && (wNode.getAttributeNS(WORD_NS, 'val') || wNode.getAttribute('w:val') || wNode.getAttribute('val'))) || '')
          if (Number.isFinite(wVal) && wVal > 10 && Math.abs(wVal - 100) >= 2) {
            const wTok = markerPrefix + 'w' + (nextMarker++)
            runScales.set(wTok, wVal / 100)
            run.className = run.className ? (run.className + ' ' + wTok) : wTok
          }
          const spNode = elem.getElementsByTagNameNS(WORD_NS, 'spacing')[0]
          const spVal = Number.parseFloat((spNode && (spNode.getAttributeNS(WORD_NS, 'val') || spNode.getAttribute('w:val') || spNode.getAttribute('val'))) || '')
          if (Number.isFinite(spVal) && spVal !== 0) {
            run.cssStyle['letter-spacing'] = (spVal / 20).toFixed(2) + 'pt'
          }
          if (!run.cssStyle['font-size']) {
            const szCs = elem.getElementsByTagNameNS(WORD_NS, 'szCs')[0]
            const szVal = Number.parseFloat((szCs && (szCs.getAttributeNS(WORD_NS, 'val') || szCs.getAttribute('w:val') || szCs.getAttribute('val'))) || '')
            if (Number.isFinite(szVal) && szVal > 0) {
              run.cssStyle['font-size'] = (szVal / 2).toFixed(2) + 'pt'
            }
          }
          // ECMA-376 §17.3.2.26 rFonts：补齐缺省东亚中文字体回退，并让含中文或对齐连空格的 run 优先采用东亚字体半角宽度（0.5em）
          const rf = elem.getElementsByTagNameNS(WORD_NS, 'rFonts')[0]
          if (rf && run.cssStyle['font-family']) {
            const ea = rf.getAttributeNS(WORD_NS, 'eastAsia') || rf.getAttribute('w:eastAsia') || rf.getAttribute('eastAsia') || ''
            const hint = rf.getAttributeNS(WORD_NS, 'hint') || rf.getAttribute('w:hint') || rf.getAttribute('hint') || ''
            const runText = elem.parentElement ? (elem.parentElement.textContent || '') : ''
            const eaFont = ea || '宋体'
            const curFam = run.cssStyle['font-family']
            if (hint === 'eastAsia' || /[\u4e00-\u9fff]/.test(runText) || / {2,}/.test(runText)) {
              const quotedEa = /\s/.test(eaFont) ? `'${eaFont}'` : eaFont
              const rest = curFam.split(',').map(s => s.trim()).filter(s => s && s.replace(/['"]/g, '') !== eaFont)
              run.cssStyle['font-family'] = [quotedEa, ...rest].join(', ')
            } else if (!ea && !curFam.includes('宋体')) {
              run.cssStyle['font-family'] = curFam + ', 宋体'
            }
          }
          return r
        }
      }

      const methods = [
        'parseParagraph', 'parseTable', 'parseTableCell',
        'parsePicture', 'parseVmlPicture', 'parseMathElement', 'parseDrawingWrapper',
      ]
      for (const method of methods) {
        const orig = parser[method]
        if (typeof orig !== 'function') continue
        parser[method] = function (node, ...args) {
          const result = orig.call(this, node, ...args)
          if (!result || (method === 'parseMathElement' && node.localName !== 'oMath')) return result
          const token = markerPrefix + (nextMarker++)
          if (method === 'parseDrawingWrapper') {
            const anc = parseDrawingAnchor(node)
            if (anc) drawingAnchors.set(token, anc)
          } else if (partPath && node && node.nodeType === 1) {
            locations.set(token, docxSourceLocation(partPath, node))
          }
          if (method === 'parseTable') {
            const tpos = parseCenteredTable(node)
            if (tpos) tablePositions.set(token, tpos)
          }
          if (method === 'parseMathElement' || method === 'parseVmlPicture') {
            const line = method === 'parseVmlPicture' ? parseHorizontalVmlLine(node) : null
            if (line) {
              vmlLines.set(token, line)
              result.children = []
            } else if (method === 'parseVmlPicture') {
              const vShape = node && node.firstElementChild
              if (vShape && /^(f|false|0)$/i.test(vShape.getAttribute('stroked') || '')) {
                vmlNoStroke.add(token)
              }
            }
            result.children = result.children || []
            result.children.push({ type: 'bookmarkStart', name: token })
          } else {
            result.className = result.className ? (result.className + ' ' + token) : token
          }
          return result
        }
      }
      const docParts = new Set(['document', 'hdr', 'ftr', 'footnotes', 'endnotes', 'comments'])
      for (const part of (doc.parts || [])) {
        const root = part._xmlDocument && part._xmlDocument.documentElement
        if (!root || part._documentParser !== parser || !docParts.has(root.localName)) continue
        partPath = part.path
        part.parseXml(root)
      }

      const rendered = await renderDocument(doc, {
        ...options,
        h(spec) {
          if (typeof spec === 'string' || spec instanceof Node) return defaultOptions.h(spec)
          const bmId = spec.tagName === 'span' && typeof spec.id === 'string' ? spec.id : undefined
          const bm = bmId ? locations.get(bmId) : undefined
          if (bmId && (bm || vmlLines.has(bmId) || vmlNoStroke.has(bmId))) {
            const comment = document.createComment('')
            if (bm) markers.set(comment, bm)
            const ln = vmlLines.get(bmId)
            if (ln) markerLines.set(comment, ln)
            if (vmlNoStroke.has(bmId)) markerNoStroke.add(comment)
            return comment
          }
          const marker = (spec.children || []).find(ch =>
            ch instanceof Node && (markers.has(ch) || markerLines.has(ch) || markerNoStroke.has(ch)))
          const children = marker ? spec.children.filter(ch => ch !== marker) : spec.children
          const drawingTok = (spec.className || '').split(/\s+/).find(n => drawingAnchors.has(n))
          const line = marker instanceof Node ? markerLines.get(marker) : null
          const noStroke = !!(marker instanceof Node && markerNoStroke.has(marker))
          // HTML5 规范：段落 <p> 内严禁出现块级 <div>（否则 srcdoc 解析器会强制提前闭合 <p>，导致标题居中和绝对定位丢失）
          const clsStr = String(spec.className || '')
          const inlineDiv = spec.tagName === 'div'
            && !clsStr.includes('docx-wrapper') && !clsStr.includes('comment')
          const el = defaultOptions.h({
            ...spec,
            tagName: (drawingTok || line || inlineDiv) ? 'span' : spec.tagName,
            children,
          })
          if (el instanceof HTMLElement && inlineDiv && !line && !el.style.display) {
            el.style.display = 'inline-block'
          }
          if (el instanceof HTMLElement && noStroke) {
            el.dataset.vmlNostroke = '1'
          }
          if (el instanceof HTMLElement && drawingTok) {
            el.classList.remove(drawingTok)
            const anc = drawingAnchors.get(drawingTok)
            if (anc) floatingObjects.set(el, anc)
          }
          if (el instanceof HTMLElement && line) {
            el.dataset.vmlLine = '1'
            el.style.display = 'block'
            el.style.width = line.width + 'pt'
            el.style.borderTop = `${line.weight}pt solid ${line.color}`
            if (line.abs) {
              floatingObjects.set(el, { left: line.left, top: line.top, behind: false, scope: 'para' })
            } else {
              el.style.margin = '4pt auto'
            }
          }
          if (el instanceof Element) {
            const wTok = Array.from(el.classList).find(n => runScales.has(n))
            if (wTok) {
              el.classList.remove(wTok)
              el.setAttribute('data-w-scale', String(runScales.get(wTok)))
            }
            const tok = Array.from(el.classList).find(n => locations.has(n))
            const src = tok ? locations.get(tok) : (marker instanceof Node ? markers.get(marker) : undefined)
            const tpos = tok ? tablePositions.get(tok) : null
            if (tpos && el instanceof HTMLTableElement) floatingTables.set(el, tpos)
            if (tok) el.classList.remove(tok)
            if (src) {
              el.setAttribute('data-docx-loc', src.part + '|' + src.xpath)
            }
          }
          return el
        },
      })

      const bodyWrap = document.createElement('div')
      const styleWrap = document.createElement('div')
      for (const node of rendered) {
        ;(node.nodeName === 'STYLE' ? styleWrap : bodyWrap).appendChild(node)
      }
      for (const [el, anchor] of floatingObjects) {
        const host = anchor.scope === 'page' ? el.closest('section.docx') : el.closest('p')
        if (!host) continue
        host.style.position = 'relative'
        el.style.position = 'absolute'
        el.style.left = anchor.left + 'pt'
        el.style.top = anchor.top + 'pt'
        if (anchor.behind) el.style.zIndex = '0'
        else el.style.zIndex = '3'
      }
      for (const [tbl, pos] of floatingTables) {
        if (!tbl.parentElement || !tbl.parentElement.matches('article')) continue
        tbl.style.float = 'none'
        tbl.style.position = 'relative'
        tbl.style.left = '50%'
        tbl.style.transform = 'translateX(-50%)'
        tbl.style.margin = `${pos.top}pt 0 0`
      }
      bodyWrap.querySelectorAll('svg').forEach(svg => {
        if (!svg.getAttribute('width') && svg.style.width) svg.setAttribute('width', svg.style.width)
        if (!svg.getAttribute('height') && svg.style.height) svg.setAttribute('height', svg.style.height)
        const noStrokeHost = svg.closest('[data-vml-nostroke="1"]')
        // SVG 2 规范：<rect>/<ellipse> 不是容器元素，必须把误嵌其中的 <foreignObject> 提升为同级兄弟节点才能渲染文字
        svg.querySelectorAll('rect, ellipse').forEach(shape => {
          if (noStrokeHost) {
            shape.removeAttribute('stroke')
            shape.removeAttribute('stroke-width')
          }
          Array.from(shape.children || []).forEach(ch => {
            if (ch.localName === 'foreignObject' && shape.parentNode) {
              ch.setAttribute('x', '0')
              ch.setAttribute('y', '0')
              shape.parentNode.insertBefore(ch, shape.nextSibling)
            }
          })
        })
        if (svg.style.position === 'absolute') {
          const p = svg.closest('p')
          if (p) p.style.position = 'relative'
          if (!svg.style.left) svg.style.left = '0pt'
          if (!svg.style.top) svg.style.top = '0pt'
          svg.style.overflow = 'visible'
        }
      })
      bodyWrap.querySelectorAll('a[href]').forEach(a => a.removeAttribute('href'))
      bodyWrap.querySelectorAll('.docx-wrapper > section.docx').forEach(page => {
        if (page.style.width) page.style.setProperty('--page-width', page.style.width)
      })

      return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
${styleWrap.innerHTML}
<style>
  html { overflow-x: hidden; overflow-y: auto; scrollbar-gutter: stable; }
  body { margin: 0; background: #eef1f5; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .docx-wrapper { container-type: inline-size; padding: 16px 12px !important; background: transparent !important; display: flex; flex-direction: column; align-items: center; }
  .docx-wrapper > section.docx {
    max-width: 100%;
    margin-bottom: 14px !important;
    box-shadow: 0 2px 12px rgba(0,0,0,0.14) !important;
    position: relative;
  }
  section.docx p { line-height: 1.35; }
  section.docx svg { overflow: visible; }
  section.docx foreignObject { overflow: visible; text-align: left; text-indent: 0; }
  @supports (zoom: calc(1px / 1px)) {
    .docx-wrapper > section.docx {
      max-width: none;
      zoom: min(1, calc((100cqw - 24px) / var(--page-width, 595pt)));
    }
  }
  [data-fs-rulekey] {
    cursor: pointer !important;
    border-radius: 5px;
    transition: outline .12s, background-color .12s, box-shadow .12s;
  }
  [data-fs-rulekey]:not([style*="position: absolute"]):not([style*="position:absolute"]) {
    position: relative;
  }
  [data-fs-rulekey][data-fs-state="todo"] {
    outline: 1.5px dashed #e0a020;
    outline-offset: 2px;
    background-color: rgba(224, 160, 32, 0.04);
  }
  [data-fs-rulekey][data-fs-state="done"] {
    outline: 1.5px solid #2b7de9;
    outline-offset: 2px;
    background-color: rgba(43, 125, 233, 0.04);
  }
  [data-fs-rulekey][data-fs-static-img="1"]:not(:hover):not([data-fs-active="1"]) {
    outline: none !important;
    background-color: transparent !important;
  }
  [data-fs-rulekey][data-fs-static-img="1"]:not(:hover):not([data-fs-active="1"]) > .fs-loc-badge {
    display: none !important;
  }
  [data-fs-rulekey]:hover {
    background-color: rgba(43, 125, 233, 0.10) !important;
  }
  [data-fs-rulekey][data-fs-active="1"] {
    outline: 2px solid #2b7de9 !important;
    outline-offset: 2px;
    background-color: rgba(43, 125, 233, 0.14) !important;
    box-shadow: 0 0 0 3px rgba(43, 125, 233, 0.20);
  }
  i.fs-loc-badge {
    position: absolute !important; top: -10px !important; right: 4px !important; z-index: 9 !important;
    font-size: 10.5px !important; line-height: 16px !important; min-height: 0 !important;
    padding: 0 6px !important; border-radius: 9px !important; font-style: normal !important;
    font-family: system-ui, -apple-system, "Microsoft YaHei", sans-serif !important;
    font-weight: 600 !important; color: #fff !important; letter-spacing: 0 !important;
    text-indent: 0 !important; pointer-events: none !important; white-space: nowrap !important;
  }
  mark.fs-issue-mark {
    background: rgba(250, 204, 21, 0.45);
    border-bottom: 2px solid #f59e0b;
    border-radius: 2px;
    cursor: pointer;
    color: inherit;
    padding: 0 1px;
  }
  mark.fs-issue-mark[data-on="1"] {
    background: rgba(253, 224, 71, 0.85);
    box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.55);
  }
  @media print {
    @page { size: A4; margin: 0; }
    html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
    .docx-wrapper { padding: 0 !important; display: block !important; }
    .docx-wrapper > section.docx {
      zoom: 1 !important;
      min-height: 0 !important;
      margin: 0 auto !important;
      box-shadow: none !important;
      break-after: page;
      page-break-after: always;
    }
    .docx-wrapper > section.docx:last-child {
      break-after: auto !important;
      page-break-after: auto !important;
    }
    .fs-loc-badge { display: none !important; }
    [data-fs-rulekey] { outline: none !important; background: transparent !important; box-shadow: none !important; }
    mark.fs-issue-mark { background: transparent !important; border: none !important; box-shadow: none !important; }
  }
</style></head><body>${bodyWrap.innerHTML}</body></html>`
    }

    /**
     * 在隐藏离屏容器中完成 docx-preview 渲染与窄体字实测宽度烘焙，输出可直接喂给无头浏览器转矢量 PDF 的独立 HTML。
     * 全程静默，绝不调用 window.print() 调起系统打印机弹窗。
     */
    async function buildPrintReadyDocxHtml(docxUrl) {
      const rawHtml = await renderDocxUrlToHtml(docxUrl)
      return new Promise((resolve) => {
        const ifr = document.createElement('iframe')
        ifr.style.cssText = 'position:fixed;left:-9999px;top:0;width:820px;height:1160px;border:0;visibility:hidden;pointer-events:none;'
        let settled = false
        const finish = (out) => {
          if (settled) return
          settled = true
          try { document.body.removeChild(ifr) } catch {}
          resolve(out)
        }
        const timer = setTimeout(() => finish(rawHtml), 4000)
        ifr.onload = () => {
          setTimeout(() => {
            clearTimeout(timer)
            try {
              const doc = ifr.contentDocument
              if (doc) {
                applyIframeLayoutFixes(doc)
                doc.querySelectorAll('.fs-loc-badge').forEach(b => b.remove())
                finish('<!doctype html>\n' + doc.documentElement.outerHTML)
                return
              }
            } catch {}
            finish(rawHtml)
          }, 80)
        }
        document.body.appendChild(ifr)
        ifr.srcdoc = rawHtml
      })
    }

    function triggerDownloadUrl(url, fileName) {
      const a = document.createElement('a')
      a.href = url
      a.download = fileName || ''
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      setTimeout(() => { try { document.body.removeChild(a) } catch {} }, 1000)
    }

    async function renderDocxUrlToHtml(docxUrl) {
      const res = await fetch(docxUrl)
      if (!res.ok) throw new Error('读取文档失败 (' + res.status + ')')
      const buf = await res.arrayBuffer()
      return renderLocatedDocxHtml(buf)
    }

    function DocxStage({
      docxUrl, interactive, blocks, sel, onPick,
      issues, activeIssue, onIssueBubble, onDismissBubble,
    }) {
      const [html, setHtml] = useState('')
      const [loading, setLoading] = useState(false)
      const [loadErr, setLoadErr] = useState('')
      const iframeRef = useRef(null)
      const [docReady, setDocReady] = useState(0)
      const latestPick = useRef(onPick)
      latestPick.current = onPick
      const latestIssueBubble = useRef(onIssueBubble)
      latestIssueBubble.current = onIssueBubble
      const latestDismiss = useRef(onDismissBubble)
      latestDismiss.current = onDismissBubble
      const latestIssues = useRef(issues)
      latestIssues.current = issues

      useEffect(() => {
        if (!docxUrl) { setHtml(''); return }
        let alive = true
        setLoading(true); setLoadErr('')
        renderDocxUrlToHtml(docxUrl)
          .then(out => { if (alive) setHtml(out) })
          .catch(e => { if (alive) setLoadErr(e.message || String(e)) })
          .finally(() => { if (alive) setLoading(false) })
        return () => { alive = false }
      }, [docxUrl])

      // 同步标注热区状态与角标（无需重渲染 iframe，保持滚动条稳定）
      useEffect(() => {
        const doc = iframeRef.current && iframeRef.current.contentDocument
        if (!doc || !docReady) return
        doc.querySelectorAll('.fs-loc-badge').forEach(b => b.remove())
        doc.querySelectorAll('[data-fs-rulekey]').forEach(el => {
          el.removeAttribute('data-fs-rulekey')
          el.removeAttribute('data-fs-state')
          el.removeAttribute('data-fs-active')
          el.removeAttribute('data-fs-static-img')
        })
        if (!interactive || !Array.isArray(blocks)) return

        const byLoc = new Map()
        doc.querySelectorAll('[data-docx-loc]').forEach(el => {
          const k = el.getAttribute('data-docx-loc')
          if (k && !byLoc.has(k)) byLoc.set(k, el)
        })

        for (const b of blocks) {
          if (!b || !b.configurable || !b.xpath) continue
          const part = b.part || 'word/document.xml'
          let el = byLoc.get(part + '|' + b.xpath)
            || (b.altXpath ? byLoc.get(part + '|' + b.altXpath) : null)
          if (!el) continue
          if (el.tagName === 'IMG' && el.parentElement) {
            const imgEl = el
            el = el.parentElement
            // 若父级浮动锚点容器宽高为 0px，同步为图片实际尺寸，避免选框缩成左上角小点
            if (el.style.width === '0px' && imgEl.style.width) el.style.width = imgEl.style.width
            if (el.style.height === '0px' && imgEl.style.height) el.style.height = imgEl.style.height
          }
          const rkey = b.ruleKey || b.groupId || b.id
          const isStaticImg = b.kind === 'image' && b.configured && (b.defaultMode || 'reuse') === 'reuse'
          el.setAttribute('data-fs-rulekey', rkey)
          el.setAttribute('data-fs-state', b.configured ? 'done' : 'todo')
          el.setAttribute('data-fs-active', sel === rkey ? '1' : '0')
          if (isStaticImg) el.setAttribute('data-fs-static-img', '1')
          if (!el.querySelector(':scope > .fs-loc-badge')) {
            const badge = doc.createElement('i')
            badge.className = 'fs-loc-badge'
            badge.style.background = b.configured ? '#2b7de9' : '#e0a020'
            badge.textContent = isStaticImg
              ? '固定原图 · 点击可改'
              : (b.configured ? '✓ 已标注' : '待标注 · 点击配置')
            el.appendChild(badge)
          }
        }
      }, [interactive, blocks, sel, docReady])

      // 审校模式：在真实 DOM 文字上包裹黄色荧光笔高亮并响应点击气泡
      useEffect(() => {
        const doc = iframeRef.current && iframeRef.current.contentDocument
        if (!doc || !docReady) return
        doc.querySelectorAll('mark.fs-issue-mark').forEach(m => {
          const parent = m.parentNode
          if (!parent) return
          parent.replaceChild(doc.createTextNode(m.textContent || ''), m)
          parent.normalize()
        })
        if (!Array.isArray(issues) || !issues.length) return

        const wrapper = doc.querySelector('.docx-wrapper')
        if (!wrapper) return

        // 校验数字/英文词边界，彻底杜绝把 "-58" 误匹配进电话号码 "0532-58750688"
        const hasValidBoundary = (str, idx, len, needleStr) => {
          const prev = idx > 0 ? str[idx - 1] : ''
          const next = (idx + len) < str.length ? str[idx + len] : ''
          if (/^[-+]?\d/.test(needleStr) && /[0-9A-Za-z]/.test(prev)) return false
          if (/\d$/.test(needleStr) && /[0-9A-Za-z]/.test(next)) return false
          if (/^[A-Za-z]/.test(needleStr) && /[A-Za-z0-9]/.test(prev)) return false
          if (/[A-Za-z]$/.test(needleStr) && /[A-Za-z0-9]/.test(next)) return false
          return true
        }

        // 结合 issue.where 的语义位置（所属行、表格、邻近标题）为候选节点打分，选最匹配的一处
        const scoreCandidate = (textNode, whereStr) => {
          let score = 0
          const el = textNode.parentElement
          if (!el) return score
          const tr = el.closest('tr')
          const tbl = el.closest('table')
          const p = el.closest('p')
          const rowText = tr ? (tr.textContent || '').replace(/\s+/g, '') : ''
          const pText = p ? (p.textContent || '').replace(/\s+/g, '') : ''
          let tblCtx = ''
          if (tbl) {
            const prevEl = tbl.previousElementSibling
            tblCtx = ((prevEl && prevEl.textContent) || '') + ' ' + ((tbl.rows && tbl.rows[0] && tbl.rows[0].textContent) || '')
            tblCtx = tblCtx.replace(/\s+/g, '')
          }
          // 固定签发电话/传真栏降权（除非问题本身就在讲电话/传真）
          if (/预报值班|预报发送|联系电话|传\s*真/.test(rowText || pText) && !/电话|传真|值班/.test(whereStr)) {
            score -= 25
          }
          const tokens = (String(whereStr || '').match(/[\u4e00-\u9fa5]{2,8}|\d{1,4}/g) || [])
            .filter(t => !/^(表格|一段|一行|一处|正文|部分|此处)$/.test(t))
          for (const tok of tokens) {
            if (rowText && rowText.includes(tok)) score += 10
            if (pText && pText.includes(tok)) score += 6
            if (tblCtx && tblCtx.includes(tok)) score += 4
          }
          return score
        }

        const findBestMatch = (candNeedle, whereStr) => {
          if (!candNeedle) return null
          const walker = doc.createTreeWalker(wrapper, NodeFilter.SHOW_TEXT)
          let best = null
          let cur
          while ((cur = walker.nextNode())) {
            if (cur.parentElement && cur.parentElement.closest('mark.fs-issue-mark')) continue
            if (cur.parentElement && cur.parentElement.closest('.fs-loc-badge')) continue
            const val = cur.nodeValue || ''
            let from = 0
            while (from <= val.length - candNeedle.length) {
              const idx = val.indexOf(candNeedle, from)
              if (idx < 0) break
              if (hasValidBoundary(val, idx, candNeedle.length, candNeedle)) {
                const sc = scoreCandidate(cur, whereStr)
                if (!best || sc > best.score) {
                  best = { node: cur, idx, len: candNeedle.length, score: sc }
                }
              }
              from = idx + 1
            }
          }
          return best
        }

        for (const it of issues) {
          const rawNeedle = String(it.targetText || '').replace(/[…＿_·]/g, '').trim()
          if (!rawNeedle) continue
          const tryNeedles = [rawNeedle]
          if (rawNeedle.includes('/')) {
            const firstSeg = rawNeedle.split(/\s*\/\s*/)[0].trim()
            if (firstSeg.length >= 2) tryNeedles.push(firstSeg)
          }
          let hit = null
          for (const nd of tryNeedles) {
            hit = findBestMatch(nd, it.where || '')
            if (hit) break
          }
          if (hit && hit.node && hit.idx >= 0) {
            const after = hit.node.splitText(hit.idx)
            after.splitText(hit.len)
            const mark = doc.createElement('mark')
            mark.className = 'fs-issue-mark'
            mark.setAttribute('data-issue-id', it.id)
            mark.setAttribute('data-on', activeIssue === it.id ? '1' : '0')
            hit.node.parentNode.insertBefore(mark, after)
            mark.appendChild(after)
          }
        }
      }, [issues, activeIssue, docReady])

      if (loadErr) return h(Empty, { text: '预览加载失败：' + loadErr })
      if (loading && !html) return h(Empty, { text: '正在渲染原版文档…' })
      if (!html) return h(Empty, { text: '暂无可预览的文档' })

      return h('iframe', {
        ref: iframeRef,
        title: '文档预览画布',
        sandbox: 'allow-same-origin allow-modals',
        srcDoc: html,
        style: {
          flex: 1, width: '100%', height: '100%', minHeight: 0,
          border: `1px solid ${T.line1}`, borderRadius: 8, background: '#eef1f5',
        },
        onLoad: e => {
          const doc = e.currentTarget.contentDocument
          if (!doc) return
          try { applyIframeLayoutFixes(doc) } catch {}
          if (doc.defaultView) {
            doc.defaultView.addEventListener('scroll', () => {
              if (latestDismiss.current) latestDismiss.current()
            }, { passive: true })
          }
          doc.addEventListener('click', (ev) => {
            const mark = ev.target && ev.target.closest ? ev.target.closest('mark.fs-issue-mark') : null
            if (mark && latestIssueBubble.current) {
              ev.stopPropagation()
              const issueId = mark.getAttribute('data-issue-id')
              const hostW = doc.documentElement.clientWidth || 700
              const hostH = doc.documentElement.clientHeight || 800
              // 直接使用浏览器真实视口点击坐标 clientX/clientY，不受 CSS zoom 缩放坐标系差异影响
              const xp = Math.max(4, Math.min(92, (ev.clientX / hostW) * 100))
              const yp = Math.max(4, Math.min(94, (ev.clientY / hostH) * 100))
              const curIssues = latestIssues.current || []
              const found = curIssues.find(x => String(x.id) === String(issueId))
              latestIssueBubble.current(found
                ? {
                  ...found,
                  x0p: Math.max(4, xp - 3),
                  x1p: Math.min(96, xp + 3),
                  ytopP: Math.max(2, yp - 2),
                  ybotP: Math.min(96, yp + 2),
                }
                : null)
              return
            }
            const blk = ev.target && ev.target.closest ? ev.target.closest('[data-fs-rulekey]') : null
            if (blk && latestPick.current) {
              ev.stopPropagation()
              latestPick.current(blk.getAttribute('data-fs-rulekey'))
              return
            }
            if (latestDismiss.current) latestDismiss.current()
          })
          setDocReady(n => n + 1)
        },
      })
    }

    /* ============================================ 真版面画布（页图 + 覆盖层） */
    /** 一页一张白纸，按百分比叠加覆盖层。 */
    function PageStack({ pages, dims, children, maxWidth }) {
      return h('div', {
        style: {
          display: 'grid', gap: 14, justifyItems: 'center',
          padding: '16px 10px', background: '#eef1f5', borderRadius: 8,
          flex: 1, minHeight: 0, overflowY: 'auto',
        },
      },
        (pages || []).map((src, i) => {
          const d = (dims && dims[i]) || { width: 595.3, height: 841.9 }
          return h('div', {
            key: i,
            style: {
              position: 'relative', width: '100%',
              maxWidth: maxWidth || 760, background: '#fff',
              boxShadow: '0 2px 12px rgba(0,0,0,0.16)', borderRadius: 3,
            },
          },
            h(Img, { src, alt: '第 ' + (i + 1) + ' 页', style: S.sheet }),
            children ? children(i + 1, d) : null)
        }))
    }

    /** 审校高亮层：黄色荧光块 + 贴靠气泡。 */
    function HighlightLayer({ highlights, issues, page, dims, active, onActivate, bubble, onBubble }) {
      const mine = (highlights || []).filter(x => x.page === page)
      return h('div', { style: { position: 'absolute', inset: 0 } },
        mine.map((x, i) => {
          const w = Math.max(1.2, x.x1p - x.x0p)
          const hgt = Math.max(1.4, x.ybotP - x.ytopP)
          const on = active === x.issueId
          return h('button', {
            key: x.issueId + '-' + i,
            id: i === 0 ? 'hl-' + x.issueId : undefined,
            title: '点击查看问题',
            onClick: e => {
              e.stopPropagation()
              onActivate(x.issueId)
              const it = (issues || []).find(t => t.id === x.issueId) || null
              onBubble(it
                ? { ...it, page, ytopP: x.ytopP, ybotP: x.ybotP, x0p: x.x0p, x1p: x.x1p }
                : { id: x.issueId, where: '此处', reason: '这一处需要再核对一下', page,
                  ytopP: x.ytopP, ybotP: x.ybotP, x0p: x.x0p, x1p: x.x1p })
            },
            style: {
              position: 'absolute',
              left: x.x0p + '%', top: x.ytopP + '%',
              width: w + '%', height: hgt + '%',
              background: on ? 'rgba(253,224,71,0.75)' : 'rgba(250,204,21,0.42)',
              border: 'none', borderBottom: '2px solid #f59e0b',
              borderRadius: 2, cursor: 'pointer', padding: 0,
              boxShadow: on ? '0 0 0 2px rgba(245,158,11,0.55)' : 'none',
            },
          })
        }))
    }

    /** 贴着高亮的小气泡卡片（靠近视口下半区时自动向上弹出，避免被底边裁切）。 */
    function IssueBubble({ bubble, onClose, onTakeToChat }) {
      if (!bubble) return null
      const rightSide = (bubble.x0p || 0) > 52
      const flipUp = (bubble.ybotP || 0) > 58
      return h('div', {
        onClick: e => e.stopPropagation(),
        style: {
          position: 'absolute',
          top: flipUp ? 'auto' : `calc(${Math.min(90, bubble.ybotP || 0)}% + 8px)`,
          bottom: flipUp ? `calc(${Math.max(6, 100 - (bubble.ytopP != null ? bubble.ytopP : (bubble.ybotP || 60)))}% + 10px)` : 'auto',
          left: rightSide ? 'auto' : `calc(${Math.min(85, Math.max(2, bubble.x0p || 0))}% - 4px)`,
          right: rightSide ? `calc(${Math.max(2, 100 - (bubble.x1p || 100))}% - 4px)` : 'auto',
          width: 340, maxWidth: 'calc(100% - 16px)', zIndex: 20,
          background: '#fffdf5', border: '1px solid #f0b429', borderRadius: 10,
          padding: '10px 12px', boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
          fontSize: 14, lineHeight: 1.7, color: '#5b4100',
        },
      },
        h('div', {
          style: { display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: 4 },
        },
          h('div', { style: { flex: 1, fontSize: 14, fontWeight: 600, color: '#8a6100' } },
            bubble.where || '这处可能要改'),
          h('button', {
            onClick: onClose, title: '关闭',
            style: {
              border: 'none', background: 'transparent', color: '#a8791a',
              fontSize: 15, lineHeight: 1, padding: '2px', cursor: 'pointer',
            },
          }, '✕')),
        bubble.reason
          ? h('div', { style: { fontSize: 14 } }, stripCodes(bubble.reason))
          : null,
        bubble.suggestion
          ? h('div', { style: { fontSize: 14, color: '#7a5a00', marginTop: 4 } },
            '建议：' + stripCodes(bubble.suggestion))
          : null,
        h('div', { style: { display: 'flex', gap: 8, justifyContent: 'center', marginTop: 10 } },
          h(Btn, { primary: true, style: { padding: '0 14px' }, onClick: () => onTakeToChat(bubble) },
            '带入对话框修改'),
          h(Btn, { style: { padding: '0 14px' }, onClick: onClose }, '关闭')))
    }

    /* ============================================================ 主框架 */
    function Studio() {
      const [state, setState] = useState({ scenarios: [], templates: [], drafts: [] })
      const [tab, setTab] = useState('produce')   // produce | results | library
      const [flowId, setFlowId] = useState(null)
      const [err, setErr] = useState('')
      const [jobs, setJobs] = useState([])
      const [openDraft, setOpenDraft] = useState(null)
      const [focusTplId, setFocusTplId] = useState(null)
      const handled = useRef(new Set())
      const prevJobPhases = useRef(null)

      const refresh = useCallback(async () => {
        setState(await api('/state'))
      }, [])

      useEffect(() => { refresh().catch(e => setErr(e.message)) }, [refresh])

      const pollJobs = useCallback(async (isStop) => {
        try {
          const data = await api('/jobs')
          if (isStop && isStop()) return
          const list = data.jobs || []
          setJobs(list)

          if (prevJobPhases.current === null) {
            const init = {}
            for (const j of list) init[j.id] = j.phase
            prevJobPhases.current = init
          } else {
            let needRefresh = false
            const next = { ...prevJobPhases.current }
            for (const j of list) {
              if (next[j.id] !== j.phase && (j.phase === 'done' || j.phase === 'failed')) {
                needRefresh = true
              }
              next[j.id] = j.phase
            }
            prevJobPhases.current = next
            if (needRefresh) refresh().catch(() => {})
          }

          for (const j of list) {
            const pend = j.pendingData
            if (!pend || handled.current.has(pend.id)) continue
            handled.current.add(pend.id)
            const out = {}
            for (const q of pend.queries || []) {
              try {
                const raw = await fetch('/dbstudio/query', {
                  method: 'POST', headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ id: q.profileId || '', sql: q.sql }),
                }).then(r => r.json())
                const payload = raw.value || raw
                if (raw.ok === false || payload.ok === false) {
                  out[q.key] = { error: (raw.error && raw.error.message) || '查询失败' }
                  continue
                }
                let rows = payload.rows || []
                if (rows.length && !Array.isArray(rows[0])) {
                  const cols = payload.columns || Object.keys(rows[0])
                  rows = rows.map(r => cols.map(c => r[c]))
                }
                out[q.key] = { columns: payload.columns || [], rows: rows.slice(0, 200) }
              } catch (e) { out[q.key] = { error: e.message } }
            }
            await api('/job/data', { id: pend.id, data: out }).catch(() => {})
          }
        } catch {}
      }, [refresh])

      useEffect(() => {
        let stop = false
        const checkStop = () => stop
        pollJobs(checkStop)
        const timer = setInterval(() => pollJobs(checkStop), 1200)
        return () => { stop = true; clearInterval(timer) }
      }, [pollJobs])

      const tabBtn = (key, label, badge) => h('button', {
        key,
        onClick: () => { setTab(key); setFlowId(null); setOpenDraft(null) },
        style: {
          height: 38, padding: '0 18px', borderRadius: 9, cursor: 'pointer',
          border: `1px solid ${tab === key && !flowId ? T.brand : T.line1}`,
          background: tab === key && !flowId ? T.brand : 'transparent',
          color: tab === key && !flowId ? T.onBrand : T.sub,
          fontSize: 15.5, fontWeight: 600, fontFamily: 'inherit',
          display: 'inline-flex', alignItems: 'center', gap: 7,
          justifyContent: 'center',
        },
      }, label, badge
        ? h('span', {
          style: {
            fontSize: 10.5, padding: '0 5px', borderRadius: 9, lineHeight: '15px',
            background: tab === key && !flowId ? 'rgba(255,255,255,0.28)' : '#e0a020',
            color: tab === key && !flowId ? T.onBrand : '#fff',
          },
        }, badge)
        : null)

      const pending = (state.drafts || []).filter(
        d => d.status === 'pending_review' || d.status === 'producing').length

      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0,
          background: T.bg, color: T.text,
        },
      },
        h('div', {
          style: {
            height: 56, flexShrink: 0, display: 'flex', alignItems: 'center',
            gap: 8, padding: '0 16px', borderBottom: `1px solid ${T.line1}`,
          },
        },
          h('div', { style: { display: 'flex', gap: 8 } },
            tabBtn('produce', '预警报单制作'),
            tabBtn('results', '制作成果', pending || null),
            tabBtn('library', '模板库'))),

        h('div', {
          style: {
            flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
            // 分栏工作视图（模板流程 / 单期审校）要一通到底，外面不留缝
            padding: (flowId || openDraft) ? 0 : 14,
          },
        },
          err ? h(Err, { msg: err }) : null,
          flowId
            ? h(Flow, {
              id: flowId, setErr, refresh,
              onClose: () => { setFlowId(null); setErr('') },
            })
            : openDraft
              ? h(IssueView, {
                draftId: openDraft, jobs,
                onBack: (templateId) => {
                  if (templateId) setFocusTplId(templateId)
                  setOpenDraft(null)
                  setTab('results')
                },
                setErr, refresh,
              })
              : tab === 'library'
                ? h(Library, {
                  state, jobs, refresh, refreshJobs: () => pollJobs(),
                  setErr, onEdit: id => setFlowId(id),
                })
                : tab === 'results'
                  ? h(Results, {
                    state, jobs, focusTplId, refresh, setErr,
                    onOpen: id => setOpenDraft(id),
                  })
                  : h(Produce, {
                    state, jobs, setErr, refresh,
                    onEdit: id => setFlowId(id),
                    onStarted: (firstTplId) => {
                      if (firstTplId) setFocusTplId(firstTplId)
                      setTab('results')
                      pollJobs()
                    },
                  })))
    }

    /* ============================================================ 模板库 */
    function Library({ state, jobs, refresh, refreshJobs, setErr, onEdit }) {
      const [uploading, setUploading] = useState(false)
      const [dec, setDec] = useState(null)
      const [name, setName] = useState('')
      const [fileNamePattern, setFileNamePattern] = useState('')
      const [busy, setBusy] = useState('')
      const [starting, setStarting] = useState(false)
      const [now, setNow] = useState(() => Date.now())
      const [ansMap, setAnsMap] = useState({})

      const tplJobs = (jobs || []).filter(j => j.kind === 'ai-template' || j.kind === 'reparse')
      const hasActiveTplJob = tplJobs.some(j => j.phase === 'running' || j.phase === 'waiting')

      useEffect(() => {
        if (!hasActiveTplJob) return
        setNow(Date.now())
        const t = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(t)
      }, [hasActiveTplJob])

      const upload = async file => {
        if (!file) return
        const fname = file.name || ''
        if (/\.doc$/i.test(fname)) {
          setErr('旧版 .doc 为私有二进制格式，请先在 Word 或 WPS 中「文件 → 另存为 → Word 文档 (.docx)」后再上传，即可走 OpenXML 原生零损通道保留全部字体与版式。')
          return
        }
        if (!/\.(docx|pdf)$/i.test(fname)) {
          setErr('支持上传 Word (.docx) 或 PDF (.pdf) 模板（旧版 .doc 请先另存为 .docx）。')
          return
        }
        setBusy('正在读取文件…'); setErr('')
        try {
          const dataBase64 = await readFileBase64(file)
          const d = await api('/template/upload', { fileName: fname, dataBase64 })
          setDec(d)
          const rawStem = (d.fileName || fname).replace(/\.(docx|pdf)$/i, '')
          const naming = d.naming || {}
          setName(naming.suggestedTemplateName || rawStem)
          setFileNamePattern(naming.fileNamePattern || (rawStem + '_{YYYYMMDD}'))
          setUploading(true)
        } catch (e) { setErr(e.message) } finally { setBusy('') }
      }

      const startDecompose = async () => {
        if (!dec || !name.trim() || starting) return
        setStarting(true); setErr('')
        try {
          await api('/template/ai', {
            token: dec.token,
            name: name.trim(),
            fileNamePattern: fileNamePattern.trim(),
          })
          setUploading(false)
          setDec(null)
          if (refreshJobs) await refreshJobs()
        } catch (e) { setErr(e.message) } finally { setStarting(false) }
      }

      const answerJob = async (qId, answer) => {
        if (!qId) return
        try {
          await api('/job/answer', { id: qId, answer })
          if (refreshJobs) await refreshJobs()
        } catch (e) { setErr(e.message) }
      }

      const dismissJob = async (jobId) => {
        try {
          await api('/job/dismiss', { id: jobId })
          if (refreshJobs) await refreshJobs()
        } catch (e) { setErr(e.message) }
      }

      const grid = {
        display: 'grid', gap: 14, alignContent: 'start', overflow: 'auto',
        gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
      }

      const uploadCard = h('label', {
        key: 'upload',
        style: {
          border: `2px dashed ${T.line1}`, borderRadius: 12, minHeight: 190,
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', gap: 8, cursor: 'pointer', color: T.sub,
          background: 'rgba(127,127,127,0.04)', padding: 16,
        },
      },
        h('div', { style: { fontSize: 34, lineHeight: 1, color: T.brand } }, '＋'),
        h('div', { style: { fontSize: 16, fontWeight: 600, color: T.text } },
          busy || '上传新预警报单模板'),
        h('div', { style: { fontSize: 13, textAlign: 'center', lineHeight: 1.7 } },
          '支持 Word (.docx 原生零损通道) 与 PDF (.pdf 版面重建通道)；旧版 .doc 请先另存为 .docx'),
        h('input', {
          type: 'file',
          accept: '.docx,.pdf,.doc,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,application/msword',
          'aria-label': '上传预警报单（Word .docx 或 PDF）',
          style: { display: 'none' },
          onChange: e => {
            const f = e.target.files && e.target.files[0]
            e.target.value = ''
            upload(f)
          },
        }))

      const jobProgressCard = (job, existingTpl) => {
        const failed = job.phase === 'failed'
        const waiting = job.phase === 'waiting'
        const steps = job.steps || []
        const isOxmlJob = /\.docx$/i.test(job.sourceName || '')
        const expectedTotal = isOxmlJob ? 4 : 5
        const doneCount = steps.filter(s => s.status === 'done').length
        const pct = failed
          ? 100
          : Math.min(94, Math.max(8, Math.round((doneCount + 0.45) / expectedTotal * 100)))
        const sec = Math.max(1, Math.round(((job.finishedAt || now) - (job.startedAt || now)) / 1000))
        const title = (existingTpl && existingTpl.name) || job.label || '未命名模板'
        const q = job.question

        return h('div', {
          key: 'job-' + job.id,
          style: {
            ...S.card, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 190,
            border: `1px solid ${failed ? T.danger : 'rgba(43,125,233,0.45)'}`,
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8 } },
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontSize: 16, fontWeight: 600, lineHeight: 1.4 } }, title),
              h('div', {
                style: {
                  fontSize: 12.5, color: T.sub, marginTop: 3,
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                },
              }, job.sourceName
                ? '源文件：' + job.sourceName
                : (job.kind === 'reparse' ? '正在按原稿重新拆解版面' : '正在自动拆解版面并校准母版'))),
            h('span', {
              style: {
                flexShrink: 0, fontSize: 12, fontWeight: 600,
                padding: '2px 9px', borderRadius: 999, lineHeight: '18px',
                background: failed
                  ? 'rgba(229,72,77,0.14)'
                  : waiting ? 'rgba(224,160,32,0.18)' : 'rgba(43,125,233,0.14)',
                color: failed ? T.danger : waiting ? '#a8791a' : '#2b7de9',
              },
            }, failed ? '拆解失败' : (waiting ? '待确认 · ' + sec + 's' : '拆解中 · ' + sec + 's'))),

          h('div', {
            style: {
              height: 6, borderRadius: 4, background: 'rgba(127,127,127,0.16)',
              overflow: 'hidden',
            },
          }, h('div', {
            style: {
              width: pct + '%', height: '100%', borderRadius: 4,
              background: failed ? T.danger : (waiting ? '#e0a020' : T.brand),
              transition: 'width .35s ease',
            },
          })),

          h('div', {
            style: {
              background: 'rgba(127,127,127,0.05)', border: `1px solid ${T.line1}`,
              borderRadius: 8, padding: '8px 10px', display: 'grid', gap: 5,
              fontSize: 12.5, lineHeight: 1.55,
            },
          },
            steps.length
              ? steps.map((s, i) => {
                const isDone = s.status === 'done'
                const isLast = i === steps.length - 1
                const isFailStep = failed && isLast && !isDone
                return h('div', {
                  key: i,
                  style: { display: 'flex', alignItems: 'flex-start', gap: 7 },
                },
                  h('span', {
                    style: {
                      flexShrink: 0, width: 14, textAlign: 'center', fontWeight: 700,
                      color: isDone ? T.ok : (isFailStep ? T.danger : T.brand),
                    },
                  }, isDone ? '✓' : (isFailStep ? '✕' : '●')),
                  h('span', {
                    style: {
                      color: isDone ? T.sub : T.text,
                      fontWeight: isDone ? 400 : 600,
                      wordBreak: 'break-word',
                    },
                  }, s.label + (!isDone && !failed && !waiting ? '…' : '')))
              })
              : h('div', { style: { color: T.sub } }, '● 正在启动拆解任务…')),

          waiting && q
            ? h('div', {
              style: {
                padding: '8px 10px', borderRadius: 8,
                background: 'rgba(224,160,32,0.12)', border: '1px solid rgba(224,160,32,0.45)',
                display: 'grid', gap: 7, fontSize: 12.5,
              },
            },
              h('div', { style: { fontWeight: 600, color: T.text, lineHeight: 1.6 } },
                'AI 需要确认：' + q.question),
              (q.options || []).length
                ? h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                  q.options.map(opt => h(Btn, {
                    key: opt, style: { height: 28, fontSize: 12.5, padding: '0 10px' },
                    onClick: () => answerJob(q.id, opt),
                  }, opt)))
                : null,
              h('div', { style: { display: 'flex', gap: 6 } },
                h('input', {
                  style: { ...S.input, height: 30, fontSize: 12.5, flex: 1 },
                  placeholder: '或直接输入说明…',
                  value: ansMap[q.id] || '',
                  onChange: e => setAnsMap(m => ({ ...m, [q.id]: e.target.value })),
                  onKeyDown: e => {
                    if (e.key === 'Enter' && (ansMap[q.id] || '').trim()) {
                      answerJob(q.id, ansMap[q.id].trim())
                    }
                  },
                }),
                h(Btn, {
                  primary: true, style: { height: 30, fontSize: 12.5, padding: '0 12px' },
                  disabled: !(ansMap[q.id] || '').trim(),
                  onClick: () => answerJob(q.id, (ansMap[q.id] || '').trim()),
                }, '确认')))
            : null,

          failed
            ? h('div', {
              style: {
                fontSize: 12.5, color: T.danger, lineHeight: 1.6,
                background: 'rgba(229,72,77,0.08)', borderRadius: 7, padding: '6px 9px',
                wordBreak: 'break-word',
              },
            }, job.error || '拆解过程中发生错误')
            : null,

          h('div', { style: { flex: 1 } }),

          failed
            ? h('div', { style: { display: 'flex', gap: 8 } },
              existingTpl
                ? h(Btn, {
                  primary: true, style: { flex: 1 },
                  onClick: () => { dismissJob(job.id); onEdit(existingTpl.id) },
                }, '打开模板')
                : null,
              h(Btn, {
                style: { flex: 1 },
                onClick: () => dismissJob(job.id),
              }, '关闭提示'))
            : h(Btn, {
              disabled: true, style: { width: '100%' },
            }, waiting ? '等待你在上方确认后继续…' : '正在自动拆解并生成母版，请稍候…'))
      }

      const activeJobByTpl = {}
      for (const j of tplJobs) {
        if (j.templateId && (j.phase === 'running' || j.phase === 'waiting')) {
          if (!activeJobByTpl[j.templateId]) activeJobByTpl[j.templateId] = j
        }
      }

      const existingIds = new Set((state.templates || []).map(t => t.id))
      const pendingNewJobs = tplJobs.filter(j =>
        j.kind === 'ai-template'
        && (j.phase === 'running' || j.phase === 'waiting' || j.phase === 'failed')
        && (!j.templateId || !existingIds.has(j.templateId)))

      const tplCard = t => {
        const activeJob = activeJobByTpl[t.id]
        if (activeJob) return jobProgressCard(activeJob, t)

        const total = t.configurableCount || 0
        const done = t.configuredCount || 0
        const pct = total ? Math.round(done / total * 100) : 0
        return h('div', {
          key: t.id,
          style: {
            ...S.card, display: 'flex', flexDirection: 'column', gap: 10, minHeight: 190,
          },
        },
          h('div', {},
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
              h('div', { style: { fontSize: 16, fontWeight: 600, lineHeight: 1.4, flex: 1, minWidth: 0 } }, t.name),
              h('span', {
                style: {
                  flexShrink: 0, fontSize: 11, fontWeight: 600,
                  padding: '1px 7px', borderRadius: 999, lineHeight: '17px',
                  background: t.oxml ? 'rgba(43,125,233,0.12)' : 'rgba(127,127,127,0.12)',
                  color: t.oxml ? '#2b7de9' : T.sub,
                },
              }, t.oxml ? 'DOCX 原生' : 'PDF 重建')),
            h('div', { style: { fontSize: 13, color: T.sub, marginTop: 4 } },
              t.pageCount + ' 页 · ' + t.fieldCount + ' 个可变项 · ' + (t.imageCount || 0) + ' 张图')),

          h('div', {},
            h('div', {
              style: {
                display: 'flex', justifyContent: 'space-between', fontSize: 13,
                color: T.sub, marginBottom: 5,
              },
            },
              h('span', {}, '标注进度'),
              h('span', {}, done + ' / ' + total)),
            h('div', {
              style: {
                height: 7, borderRadius: 4, background: 'rgba(127,127,127,0.18)',
                overflow: 'hidden',
              },
            }, h('div', {
              style: {
                width: pct + '%', height: '100%', borderRadius: 4,
                background: pct === 100 ? T.ok : T.brand, transition: 'width .25s',
              },
            }))),

          (t.dataSources || []).length
            ? h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              t.dataSources.map(x => h('span', { key: x, style: S.tag }, x)))
            : h('div', { style: { fontSize: 13, color: T.sub } }, '还没配置数据来源'),

          h('div', { style: { flex: 1 } }),

          h('div', { style: { display: 'flex', gap: 8 } },
            h(Btn, {
              primary: true, style: { flex: 1 },
              onClick: () => onEdit(t.id),
            }, '拆解与标注'),
            h(Btn, {
              danger: true, style: { flex: 0.6 },
              onClick: async () => {
                if (!window.confirm('删除模板「' + t.name + '」？')) return
                await api('/template/delete', { id: t.id })
                await refresh()
              },
            }, '删除')))
      }

      return h('div', {},
        h('div', { style: grid },
          uploadCard,
          pendingNewJobs.map(j => jobProgressCard(j, null)),
          (state.templates || []).map(tplCard)),

        uploading && dec
          ? h(Modal, { title: '新建预警报单模板', onClose: () => setUploading(false), width: 520 },
            h(Field, {
              label: '模板显示名称（用于模板库卡片展示）', value: name, onChange: setName, autoFocus: true,
              onKeyDown: e => { if (e.key === 'Enter' && name.trim()) startDecompose() },
            }),
            h('div', { style: { marginBottom: 14 } },
              h('label', { style: S.label }, '成果导出文件命名规则（已按上传文件名自动识别日期位，可随时修改）'),
              h(FileNamePatternBox, {
                value: fileNamePattern,
                onChange: setFileNamePattern,
                tplName: name.trim(),
              })),
            h('div', { style: { display: 'flex', gap: 8, justifyContent: 'center' } },
              h(Btn, {
                style: { flex: 1 }, disabled: starting,
                onClick: () => setUploading(false),
              }, '取消'),
              h(Btn, {
                primary: true, disabled: !name.trim() || starting, style: { flex: 1 },
                onClick: startDecompose,
              }, starting ? '正在启动…' : '开始拆解')))
          : null)
    }

    /* ---------------------------------------------------------- 阶段条 */
    function Stepper({ step, onPick }) {
      const items = ['拆解与版面核对', '数据来源标注', '完成并生成规范']
      return h('div', {
        style: {
          display: 'flex', alignItems: 'center', padding: '4px 0 14px',
          flexShrink: 0, flexWrap: 'wrap', rowGap: 8,
        },
      }, items.map((label, i) => {
        const n = i + 1
        const done = n < step
        const active = n === step
        return h('div', { key: label, style: { display: 'flex', alignItems: 'center' } },
          h('button', {
            onClick: () => onPick(n),
            style: {
              display: 'flex', alignItems: 'center', gap: 8, background: 'transparent',
              border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: 0,
            },
          },
            h('span', {
              style: {
                width: 26, height: 26, borderRadius: '50%', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 13, fontWeight: 700,
                background: active ? T.brand : (done ? T.ok : 'rgba(127,127,127,0.20)'),
                color: (active || done) ? T.onBrand : T.sub,
              },
            }, done ? '✓' : String(n)),
            h('span', {
              style: {
                fontSize: 14.5, marginLeft: 8, whiteSpace: 'nowrap',
                fontWeight: active ? 700 : 500,
                color: active ? T.text : T.sub,
              },
            }, label)),
          i < items.length - 1
            ? h('div', {
              key: 'line' + i,
              style: {
                width: 42, height: 2, margin: '0 14px', flexShrink: 0,
                background: done ? T.ok : T.line1,
              },
            })
            : null)
      }))
    }

    /* ======================================================= 模板流程 */
    function Flow({ id, setErr, refresh, onClose }) {
      const [step, setStep] = useState(1)
      const [detail, setDetail] = useState(null)
      const [info, setInfo] = useState(null)
      const [xml, setXml] = useState(null)
      const [sel, setSel] = useState(null)
      const [reparsing, setReparsing] = useState(false)
      const [memoryOpen, setMemoryOpen] = useState(false)
      const [chat, setChat] = useState('')
      const [chatBusy, setChatBusy] = useState('')
      const [log, setLog] = useState([])
      const [busy, setBusy] = useState('')

      const load = async () => {
        setBusy('载入中…')
        try {
          const [d, b] = await Promise.all([
            api('/template?id=' + id), api('/template/bindings?id=' + id),
          ])
          setDetail(d); setInfo(b)
        } catch (e) { setErr(e.message) } finally { setBusy('') }
      }
      useEffect(() => { load() }, [id])

      useEffect(() => {
        if (step !== 2 || xml || (detail && detail.oxml)) return
        api('/template/xml?id=' + id)
          .then(r => setXml(r.doc))
          .catch(e => setErr(e.message))
      }, [step, xml, detail && detail.oxml])

      const saveBinding = async (key, binding) => {
        const r = await api('/template/binding', { id, blockId: key, binding })
        setInfo(i => {
          const blocks = { ...i.bindings.blocks }
          if (r.binding) blocks[r.ruleKey] = r.binding
          else delete blocks[r.ruleKey]
          return {
            ...i, counts: r.counts, bindings: { ...i.bindings, blocks },
            blocks: i.blocks.map(x => ((x.groupId || x.id) === r.ruleKey
              ? { ...x, configured: !!r.configured } : x)),
          }
        })
        await refresh()
      }

      const uploadBoundFile = async (file, saved) => {
        if (!file) return
        setBusy('正在保存常驻文件…'); setErr('')
        try {
          const text = await readFileText(file)
          const r = await api('/template/file', { id, name: file.name, text })
          setInfo(i => ({
            ...i,
            bindings: { ...i.bindings, files: r.files },
            memory: i.memory,
          }))
          const m = await api('/template/memory?id=' + id)
          setInfo(i => ({ ...i, memory: m.memory }))
          await refresh()
        } catch (e) { setErr(e.message) } finally { setBusy('') }
      }

      const sendChatMsg = async (rawText) => {
        const msg = String(rawText != null ? rawText : chat).trim()
        if (!msg || chatBusy) return
        const prevHistory = log.slice(-8).map(m => ({ role: m.role, text: m.text }))
        if (rawText == null) setChat('')
        setChatBusy('AI 正在改版面…'); setErr('')
        setLog(l => l.concat([{ role: 'me', text: msg }]))
        try {
          const r = await api('/template/chat', { id, message: msg, history: prevHistory })
          for (let i = 0; i < 80; i += 1) {
            await new Promise(res => setTimeout(res, 1500))
            const data = await api('/jobs')
            const j = (data.jobs || []).find(x => x.id === r.jobId)
            if (!j) break
            if (j.phase === 'failed') {
              setErr(j.error || '改版失败')
              setLog(l => l.concat([{ role: 'ai', text: '没改成：' + (j.error || '') }]))
              break
            }
            if (j.phase === 'done') {
              if (j.result && j.result.onlyReply) {
                setLog(l => l.concat([{
                  role: 'ai',
                  text: j.result.reply || '请补充说明要调整的位置：',
                  options: Array.isArray(j.result.options) ? j.result.options : [],
                }]))
                break
              }
              const applied = (j.result && j.result.applied) || []
              setLog(l => l.concat([{
                role: 'ai',
                text: applied.length ? applied.map(x => '✓ ' + x).join('\n') : '✓ 已按你说的改了',
              }]))
              await load()
              setXml(null)
              await refresh()
              break
            }
          }
        } catch (e) { setErr(e.message) } finally { setChatBusy('') }
      }
      const sendChat = () => sendChatMsg()

      if (!detail || !info) return h(Empty, { text: busy || '载入中…' })

      const tpl = detail.template
      const block = info.blocks.find(x => (x.groupId || x.id) === sel) || null

      const onReparse = async () => {
        if (reparsing) return
        setReparsing(true)
        setErr('')
        try {
          const r = await api('/template/reparse', { id })
          for (let i = 0; i < 120; i += 1) {
            await new Promise(res => setTimeout(res, 2000))
            const data = await api('/jobs')
            const j = (data.jobs || []).find(x => x.id === r.jobId)
            if (!j) break
            if (j.phase === 'failed') { setErr(j.error || '重新拆解失败'); break }
            if (j.phase === 'done') {
              await load()
              setXml(null)
              await refresh()
              break
            }
          }
        } catch (e) { setErr(e.message) } finally { setReparsing(false) }
      }

      const header = h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
          flexShrink: 0, marginBottom: 8,
        },
      },
        h(Btn, { onClick: onClose }, '← 返回'),
        h('div', { style: { fontSize: 16, fontWeight: 600 } }, tpl.name),
        h('span', {
          style: {
            fontSize: 11.5, fontWeight: 600, padding: '2px 8px', borderRadius: 999,
            background: detail.oxml ? 'rgba(43,125,233,0.12)' : 'rgba(224,160,32,0.18)',
            color: detail.oxml ? '#2b7de9' : '#a8791a',
          },
        }, detail.oxml ? 'DOCX 原生零损' : 'PDF 版面重建'),
        step === 2
          ? h('span', { style: S.tag }, '已标注 ' + info.counts.done + '/' + info.counts.total)
          : null,
        h('div', { style: { flex: 1 } }),
        step === 1
          ? h('div', { style: { display: 'flex', gap: 8 } },
            h(Btn, { onClick: onReparse, disabled: reparsing }, reparsing ? '正在重新拆解…' : '重新 AI 拆解'),
            h(Btn, { primary: true, onClick: () => setStep(2) }, '下一步：配置数据标注 →'))
          : h('div', { style: { display: 'flex', gap: 8 } },
            h(Btn, { onClick: () => setStep(1) }, '← 上一步'),
            h(Btn, { onClick: () => setMemoryOpen(true) }, '查看制作规范'),
            h(Btn, { primary: true, onClick: async () => { await refresh(); onClose() } },
              '完成模板配置')))

      const pageSrc = detail.pages || []
      const pageDims = (detail.template && detail.template.spec
        && detail.template.spec.pages) || []
      const useDocxStage = !!(detail.oxml && detail.docxUrl)
      const docSummary = detail.docSummary || (tpl.spec && tpl.spec.docSummary) || ''

      const summaryBar = docSummary
        ? h('div', {
          style: {
            marginBottom: 8, padding: '8px 12px', borderRadius: 8, flexShrink: 0,
            background: 'rgba(43,125,233,0.08)', border: '1px solid rgba(43,125,233,0.22)',
            fontSize: 13, lineHeight: 1.65, color: T.text,
          },
        },
          h('strong', { style: { color: '#2b7de9' } }, 'AI 预报单结构识别：'),
          docSummary)
        : null

      const stageCanvas = useDocxStage
        ? h(DocxStage, {
          docxUrl: detail.docxUrl,
          interactive: step === 2,
          blocks: info && info.blocks,
          sel,
          onPick: key => setSel(key),
        })
        : step === 1
          ? (pageSrc.length
            ? h(PageStack, { pages: pageSrc, dims: pageDims })
            : (detail.docxUrl
              ? h(DocxStage, { docxUrl: detail.docxUrl, interactive: false })
              : h(Empty, { text: '母版还在生成' })))
          : h('div', { style: S.paper },
            xml
              ? h(DocView, {
                doc: xml,
                blocks: info && info.blocks,
                bindings: (info && info.bindings && info.bindings.blocks) || {},
                sel,
                onPick: key => setSel(key),
                imageUrl: imageId => API + '/img/' + id + '/' + imageId,
              })
              : h(Empty, { text: '正在解析母版结构…' }))

      const legacyWordWarn = (!detail.oxml && /\.(doc|docx)$/i.test(tpl.sourceName || ''))
        ? h('div', {
          style: {
            marginBottom: 8, padding: '7px 12px', borderRadius: 8, flexShrink: 0,
            background: 'rgba(224,160,32,0.14)', border: '1px solid rgba(224,160,32,0.45)',
            fontSize: 12.5, lineHeight: 1.65, color: '#8a6100',
          },
        }, '⚠️ 当前打开的是旧版架构下转成 PDF 留存的历史模板（仅存有 source.pdf，故点击「重新 AI 拆解」仍走 PDF 重建）。请返回「模板库」删除此旧卡片，重新上传对应的 .docx 文件，即可启用 100% 原生零损排版！')
        : null

      const leftPane = h('div', {
        style: {
          display: 'flex', flexDirection: 'column', minHeight: 0,
          padding: '12px 14px 14px 16px',
        },
      },
        header,
        h(Stepper, {
          step, onPick: n => {
            if (n === 3) { setMemoryOpen(true); return }
            setStep(n)
          },
        }),
        legacyWordWarn,
        summaryBar,
        stageCanvas)

      const rightPane = step === 1
        ? h(SidePanel, {
          title: '和 AI 说说哪里要调整',
          subtitle: '① 拆解与版面核对',
          width: 380,
          footer: h(ChatBox, {
            value: chat, onChange: setChat, onSend: sendChat, busy: chatBusy,
          }),
        },
          log.length
            ? log.map((m, i) => h('div', {
              key: i,
              style: {
                fontSize: 14, lineHeight: 1.8, padding: '8px 10px', borderRadius: 8,
                marginBottom: 8, whiteSpace: 'pre-wrap',
                background: m.role === 'me' ? 'rgba(127,127,127,0.10)' : 'rgba(43,125,233,0.10)',
              },
            },
              m.text,
              Array.isArray(m.options) && m.options.length
                ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 } },
                  m.options.map(opt => h('button', {
                    key: opt,
                    disabled: !!chatBusy,
                    onClick: () => sendChatMsg(opt),
                    style: {
                      fontSize: 12.5, padding: '4px 10px', borderRadius: 999,
                      border: '1px solid rgba(43,125,233,0.4)', background: T.layer1,
                      color: '#2b7de9', cursor: chatBusy ? 'default' : 'pointer', fontFamily: 'inherit',
                    },
                  }, opt)))
                : null))
            : h('div', { style: { fontSize: 14, color: T.sub, lineHeight: 1.9 } },
              '左边是模板母版，下划线位置就是要填的数据。'
              + '检查有没有漏拆或多拆——比如「表格中的日期列也设为可变模板」「把落款预报员也拆出来」'
              + '「第一节固定不变不要拆」，直接说，我改完左边会跟着变。'))
        : h(SpecPanel, {
          block, sel, templateId: id, tplName: tpl.name,
          fileNamePattern: info.effectiveFileNamePattern
            || (info.bindings && info.bindings.global && info.bindings.global.fileNamePattern) || '',
          onSavedPattern: (res) => {
            setInfo(i => ({
              ...i,
              memory: res.memory || i.memory,
              bindings: res.bindings || i.bindings,
              effectiveFileNamePattern: res.effectiveFileNamePattern || i.effectiveFileNamePattern,
            }))
            refresh()
          },
          binding: sel ? (info.bindings.blocks || {})[sel] : null,
          counts: info.counts,
          files: (info.bindings && info.bindings.files) || [],
          onSave: saveBinding, setErr,
          onUploadFile: uploadBoundFile,
          imageSrc: block && block.imageId ? API + '/img/' + id + '/' + block.imageId : null,
        })

      return h('div', {
        style: {
          display: 'grid', height: '100%', minHeight: 0,
          gridTemplateColumns: 'minmax(0,1fr) ' + (step === 1 ? 380 : 420) + 'px',
        },
      },
        leftPane,
        rightPane,
        memoryOpen
          ? h(MemoryPanel, {
            templateId: id, tplName: tpl.name, memory: info.memory,
            onClose: () => setMemoryOpen(false),
            onChange: (md, extraRes) => {
              setInfo(i => ({
                ...i,
                memory: md,
                ...(extraRes && extraRes.bindings ? { bindings: extraRes.bindings } : {}),
                ...(extraRes && extraRes.effectiveFileNamePattern
                  ? { effectiveFileNamePattern: extraRes.effectiveFileNamePattern } : {}),
              }))
              refresh()
            },
            setErr,
          })
          : null)
    }

    /* ==================================================== 右栏标注面板 */
    const CHIPS = [
      '查数据库：用 [连接名] 查明日南澳站位的最大有效波高，保留 1 位小数（不用写表名，AI 会自动找表）',
      '查数据库：查询各岸段潮位站明日 14:45 的潮位、涨落潮与超警情况',
      '读已绑定的常驻文件：从天文潮表里取预报发布日起逐时潮位',
      '按目录读每日新文件：去 E:/forecast_data/ 读 wave_YYYYMMDD.txt 的南澳波高',
      '规则推算：期号在上一期基础上 +1；日期按预报发布时间推算',
    ]

    function SpecPanel({
      block, sel, binding, counts, files, onSave, setErr, onUploadFile,
      imageSrc, templateId, tplName, fileNamePattern, onSavedPattern,
    }) {
      const [text, setText] = useState('')
      const [mode, setMode] = useState('reuse')
      const [busy, setBusy] = useState(false)
      const [fnPat, setFnPat] = useState(fileNamePattern || '')
      const [fnSaving, setFnSaving] = useState(false)
      const [fnSavedHint, setFnSavedHint] = useState('')

      useEffect(() => {
        setFnPat(fileNamePattern || '')
        setFnSavedHint('')
      }, [templateId, fileNamePattern])

      const saveFnPattern = async () => {
        setFnSaving(true); setErr(''); setFnSavedHint('')
        try {
          const r = await api('/template/memory/edit', {
            id: templateId,
            global: { fileNamePattern: fnPat.trim() },
          })
          if (onSavedPattern) onSavedPattern(r)
          setFnSavedHint('✓ 已保存')
          setTimeout(() => setFnSavedHint(''), 2600)
        } catch (e) { setErr(e.message) } finally { setFnSaving(false) }
      }

      useEffect(() => {
        setText((binding && binding.rule) || '')
        setMode((binding && binding.mode) || 'reuse')
      }, [sel, binding])

      const save = async () => {
        setBusy(true); setErr('')
        try {
          const payload = { kind: block.kind, rule: text.trim() }
          if (block.kind === 'table' && !payload.source) {
            payload.source = /查(库|询)|数据库|数据表|select\s|sql/i.test(text) ? 'db' : 'file'
          }
          if (block.kind === 'image') payload.mode = mode
          await onSave(sel, payload)
        } catch (e) { setErr(e.message) } finally { setBusy(false) }
      }

      const clear = async () => {
        setBusy(true); setErr('')
        try { await onSave(sel, null); setText(''); setMode('reuse') }
        catch (e) { setErr(e.message) } finally { setBusy(false) }
      }

      const fields = (block && block.fieldMeta || [])
        .map(m => m.label + '（' + m.sample + '）').join('　')

      const editable = block && (block.kind !== 'image' || mode !== 'reuse')

      const footer = h('div', {},
        h('div', { style: { display: 'flex', gap: 8 } },
          h(Btn, {
            primary: true, style: { flex: 2 }, disabled: busy || (editable && !text.trim()),
            onClick: save,
          }, busy ? '保存中…' : '保存批注'),
          h(Btn, { style: { flex: 1 }, disabled: busy, onClick: clear }, '清除')),
        !block
          ? h('div', { style: { fontSize: 13, color: T.sub, textAlign: 'center', marginTop: 8 } },
            '先在左边点一个块')
          : null)

      const globalAssetsSection = h('div', {
        style: {
          marginTop: 12, paddingTop: 12, borderTop: `1px solid ${T.line1}`,
          display: 'grid', gap: 14,
        },
      },
        h('div', { style: { display: 'grid', gap: 6 } },
          h('div', { style: { fontSize: 15, fontWeight: 600 } }, '📄 成果文件命名规则'),
          h('div', { style: { fontSize: 12.8, color: T.sub, lineHeight: 1.65 } },
            '按所选预报发布时间与当期填出字段自动生成 Word / PDF 文件名，配置一次长期生效。'),
          h(FileNamePatternBox, {
            value: fnPat,
            onChange: v => { setFnPat(v); setFnSavedHint('') },
            tplName,
            compact: true,
            onSave: saveFnPattern,
            saving: fnSaving,
            savedHint: fnSavedHint,
          })),

        h('div', {
          style: {
            paddingTop: 12, borderTop: `1px dashed ${T.line1}`,
            display: 'grid', gap: 8,
          },
        },
          h('div', { style: { fontSize: 15, fontWeight: 600 } }, '📎 常驻数据文件'),
          h('div', { style: { fontSize: 13, color: T.sub, lineHeight: 1.7 } },
            '只传一次、长期复用的文件（如全年天文潮表）。每次制作会按预报日期从中取对应时段。'),
          h('label', {
            style: {
              ...S.btn, display: 'flex', cursor: 'pointer', justifyContent: 'center',
              width: '100%',
            },
          }, '📎 上传绑定常驻数据文件',
            h('input', {
              type: 'file', accept: '.txt,.csv,.tsv,.nc', 'aria-label': '上传常驻数据文件',
              style: { display: 'none' },
              onChange: e => onUploadFile(e.target.files && e.target.files[0]),
            })),
          files.length
            ? h('div', { style: { display: 'grid', gap: 4 } },
              files.map(f => h('div', {
                key: f.savedAs || f.name,
                style: {
                  fontSize: 13, display: 'flex', gap: 8, alignItems: 'center',
                  padding: '4px 0',
                },
              },
                h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' } },
                  f.name + (f.rowCount ? '（' + f.rowCount + ' 行）' : '')),
                h('button', {
                  style: { ...S.quiet, height: 22, color: T.sub },
                  onClick: async () => {
                    try {
                      await api('/template/file/delete', { id: templateId, savedAs: f.savedAs })
                      setErr('')
                    } catch (e) { setErr(e.message) }
                  },
                }, '✕'))))
            : null))

      return h(SidePanel, {
        title: '数据来源标注',
        subtitle: '已标注 ' + counts.done + ' / ' + counts.total
          + (files.length ? ' · 常驻文件 ' + files.length : ''),
        width: 420,
        footer,
      },
        !block
          ? h('div', { style: { fontSize: 14, color: T.sub, lineHeight: 2 } },
            '在左边文档上点一下要填数据的位置——带下划线的文字、表格、图片都可以点。',
            h('div', { style: { marginTop: 8 } }, '灰底无边框的块是固定内容，不用标注。'),
            h('div', { style: { marginTop: 8 } }, '续表（跨页拆开的同一张表）共用一条规则，标一次即可。'),
            globalAssetsSection)
          : h('div', { style: { display: 'grid', gap: 10 } },
            h('div', { style: { fontSize: 15.5, fontWeight: 600 } },
              block.kind === 'text' ? '这段文字要填什么'
                : block.kind === 'table' ? '这张表的数据从哪来' : '这张图怎么来'),

            block.aiInsight
              ? h('div', {
                style: {
                  fontSize: 13, lineHeight: 1.7, padding: '8px 11px', borderRadius: 8,
                  background: 'rgba(43,125,233,0.08)', border: '1px solid rgba(43,125,233,0.24)',
                  color: T.text,
                },
              },
                h('div', { style: { fontWeight: 600, color: '#2b7de9', marginBottom: 2 } },
                  '💡 AI 版块结构解读'),
                block.aiInsight)
              : null,

            block.kind === 'table' && Array.isArray(block.columns) && block.columns.length
              ? h('div', {
                style: {
                  fontSize: 12.5, lineHeight: 1.7, padding: '7px 10px', borderRadius: 8,
                  background: T.bg, border: `1px solid ${T.line1}`, color: T.sub,
                },
              },
                '识别表头：' + [...new Set(block.columns.filter(Boolean))].join(' · ')
                + ((block.emptyCols || []).length
                  ? `（已锁定保护 ${block.emptyCols.length} 列预留空白列，不会被删改）` : ''))
              : null,

            block.kind === 'text'
              ? h('div', {
                style: {
                  fontSize: 14, lineHeight: 1.95, padding: '10px 12px', borderRadius: 8,
                  background: T.bg, border: `1px solid ${T.line1}`, whiteSpace: 'pre-wrap',
                },
              }, String(block.text || '').split(/(\{\{f\d+\}\})/).map((piece, i) => (
                /^\{\{f\d+\}\}$/.test(piece)
                  ? h('span', {
                    key: i,
                    style: {
                      background: 'rgba(43,125,233,0.16)', color: '#2b7de9',
                      borderRadius: 4, padding: '0 4px', fontWeight: 600,
                    },
                  }, '＿＿')
                  : h('span', { key: i }, piece))))
              : null,

            fields
              ? h('div', { style: { fontSize: 13, color: T.sub, lineHeight: 1.9 } },
                '拆出字段：' + fields)
              : null,

            block.kind === 'image'
              ? h('div', {},
                imageSrc
                  ? h('div', { style: { textAlign: 'center', marginBottom: 10 } },
                    h(Img, {
                      src: imageSrc, alt: '原图',
                      style: { maxWidth: '100%', maxHeight: 170, borderRadius: 6 },
                    }))
                  : null,
                h('div', { style: { display: 'flex', gap: 8 } },
                  h(Btn, {
                    primary: mode === 'reuse', style: { flex: 1 },
                    onClick: () => setMode('reuse'),
                  }, '固定沿用原图'),
                  h(Btn, {
                    primary: mode !== 'reuse', style: { flex: 1 },
                    onClick: () => setMode('update'),
                  }, '每次动态更新')))
              : null,

            editable
              ? (() => {
                const customPrompts = Array.isArray(block.suggestedPrompts) && block.suggestedPrompts.length
                  ? block.suggestedPrompts : null
                const chipList = customPrompts || CHIPS
                return h('div', {},
                  h('div', { style: { ...S.label, marginBottom: 6 } },
                    customPrompts ? '✨ AI 为当前块定制的标注建议（点击直接填入）' : '用一句话说清楚（点击示例快速填入）'),
                  h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 } },
                    chipList.map(c => h('button', {
                      key: c,
                      onClick: () => setText(c),
                      style: {
                        fontSize: 13, padding: '5px 11px', borderRadius: 9,
                        border: customPrompts ? '1px solid rgba(43,125,233,0.35)' : `1px dashed ${T.line1}`,
                        background: customPrompts ? 'rgba(43,125,233,0.06)' : 'transparent',
                        color: customPrompts ? T.text : T.sub,
                        cursor: 'pointer', fontFamily: 'inherit',
                        textAlign: 'left', lineHeight: 1.55, maxWidth: '100%',
                      },
                    }, c))),
                  h('textarea', {
                    style: { ...S.area, minHeight: 110, resize: 'none' }, value: text,
                    placeholder: '描述这块的数据来源、时间条件、单位与保留小数位数…',
                    onChange: e => setText(e.target.value),
                  }))
              })()
              : null,

            globalAssetsSection))
    }

    /* ============================================================ 制作 */
    function Produce({ state, jobs, setErr, refresh, onEdit, onStarted }) {
      const [baseDate, setBaseDate] = useState(() => {
        const d = new Date()
        const p2 = n => String(n).padStart(2, '0')
        return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate())
      })
      const [releaseTime, setReleaseTime] = useState('10:00')
      const [timeTouched, setTimeTouched] = useState(false)
      const [picked, setPicked] = useState([])
      const [starting, setStarting] = useState(false)
      const templates = state.templates || []

      useEffect(() => {
        const alive = templates.map(t => t.id)
        setPicked(list => list.filter(id => alive.includes(id)))
      }, [templates.length])

      const byTpl = {}
      for (const j of jobs || []) {
        if (j.kind === 'produce' && j.templateId) byTpl[j.templateId] = j
      }

      const allOn = templates.length > 0 && picked.length === templates.length
      const toggle = id => {
        setPicked(list => {
          const next = list.includes(id) ? list.filter(x => x !== id) : list.concat([id])
          if (!timeTouched && next.length > 0) {
            const lastTpl = templates.find(t => t.id === id && next.includes(id))
              || templates.find(t => next.includes(t.id) && t.defaultReleaseHour)
            if (lastTpl && lastTpl.defaultReleaseHour) {
              setReleaseTime(String(lastTpl.defaultReleaseHour).padStart(2, '0') + ':00')
            }
          }
          return next
        })
      }

      const produce = async () => {
        if (!picked.length || starting) return
        setStarting(true); setErr('')
        try {
          const r = await api('/draft/produce', {
            templateIds: picked,
            baseDate,
            releaseTime,
            releaseAt: baseDate + ' ' + releaseTime,
          })
          await refresh()
          const firstTpl = (r && r.jobs && r.jobs[0] && r.jobs[0].templateId) || picked[0]
          if (onStarted) onStarted(firstTpl)
        } catch (e) { setErr(e.message) } finally { setStarting(false) }
      }

      if (!templates.length) {
        return h(Empty, {
          text: '还没有模板。先去「模板库」上传一份预警报单，拆解并标注好数据来源。',
        })
      }

      const control = h('div', {
        style: {
          ...S.card, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
          marginBottom: 12, flexShrink: 0,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h('span', { style: { fontSize: 13, color: T.sub, fontWeight: 500 } }, '预报发布时间'),
          h('input', {
            type: 'date', value: baseDate, 'aria-label': '预报发布日期',
            style: { ...S.input, width: 146 },
            onChange: e => setBaseDate(e.target.value),
          }),
          h('input', {
            type: 'time', step: 1800, value: releaseTime, 'aria-label': '预报发布时次',
            style: { ...S.input, width: 112 },
            onChange: e => { setTimeTouched(true); setReleaseTime(e.target.value) },
          })),
        h('div', { style: { width: 1, height: 22, background: T.line1 } }),
        h(Btn, {
          onClick: () => setPicked(allOn ? [] : templates.map(t => t.id)),
        }, allOn ? '清空选择' : '全选'),
        h('span', { style: { fontSize: 12.5, color: T.sub } }, '已选 ' + picked.length + ' 个模板'),
        h('div', { style: { flex: 1 } }),
        h(Btn, {
          primary: true, disabled: !picked.length || starting,
          style: { height: 36, fontSize: 14, padding: '0 18px' },
          onClick: produce,
        }, starting ? '正在启动…' : '一键制作选中报单'))

      const card = tpl => {
        const job = byTpl[tpl.id]
        const on = picked.includes(tpl.id)
        const activeRunning = job && (job.phase === 'running' || job.phase === 'waiting')

        return h('div', {
          key: tpl.id,
          onClick: () => toggle(tpl.id),
          style: {
            ...S.card, cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 12,
            padding: 18,
            border: `1px solid ${on ? T.brand : T.line1}`,
            boxShadow: on ? '0 0 0 1px inset ' + T.brand : 'none',
            minHeight: 190,
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8 } },
            h('span', {
              style: {
                width: 18, height: 18, borderRadius: 4, flexShrink: 0, marginTop: 3,
                border: `1.5px solid ${on ? T.brand : T.line1}`,
                background: on ? T.brand : 'transparent',
                color: T.onBrand, fontSize: 12, lineHeight: '16px', textAlign: 'center',
              },
            }, on ? '✓' : ''),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontSize: 15.5, fontWeight: 600, lineHeight: 1.4 } }, tpl.name),
              h('div', { style: { fontSize: 12.5, color: T.sub, marginTop: 4 } },
                tpl.pageCount + ' 页 · ' + tpl.fieldCount + ' 字段'))),

          (tpl.dataSources || []).length
            ? h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              tpl.dataSources.map(x => h('span', {
                key: x, style: { ...S.tag, fontSize: 12.5, padding: '3px 10px' },
              }, x)))
            : h('div', { style: { fontSize: 12.5, color: T.sub } }, '还没配置数据来源'),

          h('div', { style: { flex: 1 } }),

          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 } },
            h('button', {
              onClick: e => { e.stopPropagation(); onEdit(tpl.id) },
              style: {
                ...S.btn, height: 32, padding: '0 14px', fontSize: 13,
                color: T.brand, borderColor: T.brand, background: T.bg,
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer',
              },
            }, '编辑模板 / 标注'),
            activeRunning
              ? h('span', {
                style: { fontSize: 12, color: '#2b7de9', fontWeight: 600 },
              }, '● 后台制作中')
              : null))
      }

      return h('div', {
        style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 },
      },
        control,
        h('div', {
          style: {
            flex: 1, minHeight: 0, overflow: 'auto',
            display: 'grid', gap: 16,
            gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))',
            alignContent: 'start',
          },
        }, templates.map(card)))
    }

    /* ============================================================ 成果 */
    function Results({ state, jobs, focusTplId, refresh, setErr, onOpen }) {
      const [openTpl, setOpenTpl] = useState(() => focusTplId || null)
      const [pdfBusyId, setPdfBusyId] = useState('')
      useEffect(() => {
        if (focusTplId) setOpenTpl(focusTplId)
      }, [focusTplId])

      const jobByDraft = {}
      for (const j of jobs || []) {
        if (j.kind === 'produce' && j.draftId) jobByDraft[j.draftId] = j
      }

      const drafts = (state.drafts || []).slice().sort(
        (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))

      const groups = []
      for (const d of drafts) {
        let g = groups.find(x => x.templateId === d.templateId)
        if (!g) {
          g = { templateId: d.templateId, name: d.templateName || '未命名模板', items: [] }
          groups.push(g)
        }
        g.items.push(d)
      }

      const remove = async d => {
        if (!window.confirm('删除这一期成果？')) return
        try { await api('/draft/delete', { id: d.id }); await refresh() }
        catch (e) { setErr(e.message) }
      }

      const fileUrl = (d, name, dl = false) => name
        ? (API + '/file/' + d.id + '/' + encodeURIComponent(name) + (dl ? '?download=1' : ''))
        : null

      const exportPdfDirect = async (d) => {
        if (!d || pdfBusyId) return
        setPdfBusyId(d.id); setErr('')
        try {
          let html = ''
          if (d.oxml || d.docx) {
            html = await buildPrintReadyDocxHtml(
              API + '/docx?id=' + encodeURIComponent(d.id) + '&kind=draft&t=' + Date.now()
            )
          }
          const r = await api('/draft/export-pdf', { id: d.id, html })
          await refresh()
          if (r && r.pdfUrl) {
            triggerDownloadUrl(r.pdfUrl, r.pdf || ((d.outputName || d.baseDate || '预报单') + '.pdf'))
          }
        } catch (e) {
          setErr(e.message)
        } finally {
          setPdfBusyId('')
        }
      }

      if (!groups.length) {
        return h(Empty, { text: '还没有制作成果。去「预警报单制作」选模板做一份。' })
      }

      const current = openTpl !== null
        ? openTpl
        : (groups.find(g => g.items.some(d => d.status === 'producing' || d.status === 'pending_review')) || groups[0]).templateId

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10, overflow: 'auto' } },
        groups.map(g => {
          const opened = current === g.templateId
          const producingCnt = g.items.filter(d => {
            const pj = jobByDraft[d.id]
            return d.status === 'producing' || (pj && (pj.phase === 'running' || pj.phase === 'waiting'))
          }).length
          const pending = g.items.filter(d => d.status === 'pending_review').length
          return h('div', { key: g.templateId, style: S.card },
            h('div', {
              onClick: () => setOpenTpl(opened ? '' : g.templateId),
              style: {
                display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer',
              },
            },
              h('span', { style: { fontSize: 12, color: T.sub, width: 12 } }, opened ? '▾' : '▸'),
              h('div', { style: { fontSize: 13.5, fontWeight: 600 } }, g.name),
              h('span', { style: { fontSize: 11.5, color: T.sub } }, '共 ' + g.items.length + ' 期'),
              producingCnt
                ? h('span', {
                  style: {
                    fontSize: 10.5, padding: '1px 8px', borderRadius: 9, lineHeight: '16px',
                    background: 'rgba(43,125,233,0.15)', color: '#2b7de9', fontWeight: 600,
                  },
                }, producingCnt + ' 期正在制作…')
                : null,
              pending
                ? h('span', {
                  style: {
                    fontSize: 10.5, padding: '1px 7px', borderRadius: 9, lineHeight: '16px',
                    background: 'rgba(224,160,32,0.18)', color: '#a8791a',
                  },
                }, pending + ' 期待审校')
                : null),

            opened
              ? h('div', { style: { marginTop: 10, display: 'grid', gap: 6 } },
                g.items.map(d => {
                  const pJob = jobByDraft[d.id]
                  const isProducing = (pJob && (pJob.phase === 'running' || pJob.phase === 'waiting'))
                    || d.status === 'producing'
                  const isFailed = (pJob && pJob.phase === 'failed') || d.status === 'failed'
                  const confirmed = d.status === 'confirmed'
                  const liveSteps = (pJob && pJob.steps && pJob.steps.length)
                    ? pJob.steps : ((d.produceLog && d.produceLog.steps) || [])
                  const lastStep = liveSteps.length ? liveSteps[liveSteps.length - 1].label : ''

                  return h('div', {
                    key: d.id,
                    style: {
                      display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px',
                      borderRadius: 8,
                      border: `1px solid ${isProducing ? 'rgba(43,125,233,0.45)' : (isFailed ? T.danger : T.line1)}`,
                      background: isProducing ? 'rgba(43,125,233,0.03)' : 'transparent',
                      flexWrap: 'wrap',
                    },
                  },
                    h('div', { style: { flex: 1, minWidth: 200 } },
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                        h('span', { style: { fontSize: 13.5, fontWeight: isProducing ? 600 : 500 } },
                          d.outputName || ((d.baseDate ? d.baseDate + ' ' : '') + (d.templateName || ''))),
                        formatDraftRelease(d)
                          ? h('span', {
                            style: {
                              fontSize: 11, padding: '1px 7px', borderRadius: 6,
                              background: T.layer2, color: T.sub, border: `1px solid ${T.line1}`,
                            },
                          }, '预报发布时间 ' + formatDraftRelease(d))
                          : null),
                      h('div', {
                        style: {
                          fontSize: 11.5, marginTop: 2,
                          color: isProducing ? '#2b7de9' : (isFailed ? T.danger : T.sub),
                        },
                      }, isProducing
                        ? ('● 当前进度：' + (lastStep || '正在启动 AI 制作流程…'))
                        : isFailed
                          ? ('✕ 失败：' + ((pJob && pJob.error) || (d.produceLog && d.produceLog.error) || '制作中断'))
                          : ('生成于 ' + String(d.createdAt || '').slice(5, 16).replace('T', ' ')
                            + ' · ' + ((d.pages || []).length || d.pageCount || 1) + ' 页'))),

                    h('span', {
                      style: {
                        fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 9, lineHeight: '17px',
                        background: isProducing
                          ? 'rgba(43,125,233,0.14)'
                          : isFailed
                            ? 'rgba(229,72,77,0.14)'
                            : confirmed ? 'rgba(43,125,233,0.14)' : 'rgba(224,160,32,0.18)',
                        color: isProducing
                          ? '#2b7de9'
                          : isFailed ? T.danger : (confirmed ? '#2b7de9' : '#a8791a'),
                      },
                    }, isProducing
                      ? '● AI 制作中'
                      : isFailed ? '✕ 制作失败' : (confirmed ? '✓ 已确认定稿' : '待审校确认')),

                    isProducing || isFailed || !confirmed
                      ? h(Btn, {
                        primary: true, onClick: () => onOpen(d.id),
                      }, isProducing ? '查看制作过程' : (isFailed ? '查看过程与原因' : '预览与审校'))
                      : h('div', { style: { display: 'flex', gap: 6 } },
                        h('a', {
                          href: fileUrl(d, d.docx, true), download: '',
                          style: { ...S.btn, textDecoration: 'none' },
                        }, '导出 Word'),
                        d.pdf
                          ? h('a', {
                            href: fileUrl(d, d.pdf, true), download: '',
                            style: { ...S.btn, textDecoration: 'none' },
                          }, '导出 PDF')
                          : h(Btn, {
                            disabled: pdfBusyId === d.id,
                            onClick: () => exportPdfDirect(d),
                          }, pdfBusyId === d.id ? '生成 PDF…' : '导出 PDF'),
                        h(Btn, { onClick: () => onOpen(d.id) }, '查看 / 再次调整')),
                    h(Btn, { danger: true, onClick: () => remove(d) }, '删除'))
                }))
              : null)
        }))
    }

    /* ======================================================= 单期审校与制作过程 */
    function fmtMsgTime(iso) {
      if (!iso) return ''
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return ''
      const pad = n => String(n).padStart(2, '0')
      return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
    }

    function IssueView({ draftId, jobs, onBack, setErr, refresh }) {
      const [draft, setDraft] = useState(null)
      const [panelTab, setPanelTab] = useState('review') // 'review' | 'chat'
      const [feedback, setFeedback] = useState('')
      const [fbBusy, setFbBusy] = useState('')
      const [fbSteps, setFbSteps] = useState([])
      const [pendingUserMsg, setPendingUserMsg] = useState(null)
      const [suggest, setSuggest] = useState(null)
      const [busy, setBusy] = useState('')
      const [active, setActive] = useState(null)
      const [bubble, setBubble] = useState(null)
      const [now, setNow] = useState(() => Date.now())
      const [logOpen, setLogOpen] = useState(null)
      const [renaming, setRenaming] = useState(false)
      const [renameVal, setRenameVal] = useState('')
      const [renameBusy, setRenameBusy] = useState(false)
      const sideBodyRef = useRef(null)

      const pJob = (jobs || []).find(j => j.kind === 'produce' && j.draftId === draftId) || null
      const pJobStepLen = pJob && Array.isArray(pJob.steps) ? pJob.steps.length : 0
      const pJobPhase = pJob ? pJob.phase : ''

      const fbJob = (jobs || []).find(j => j.kind === 'feedback' && j.draftId === draftId) || null
      const fbJobStepLen = fbJob && Array.isArray(fbJob.steps) ? fbJob.steps.length : 0
      const fbJobPhase = fbJob ? fbJob.phase : ''

      const load = useCallback(async () => {
        const st = await api('/state')
        setDraft((st.drafts || []).find(x => x.id === draftId) || null)
      }, [draftId])

      useEffect(() => {
        load().catch(e => setErr(e.message))
      }, [load, pJobStepLen, pJobPhase, fbJobStepLen, fbJobPhase])

      const isProducing = !!(
        (pJob && (pJob.phase === 'running' || pJob.phase === 'waiting'))
        || (draft && draft.status === 'producing' && (!pJob || pJob.phase !== 'done'))
      )
      const isFailed = !!((pJob && pJob.phase === 'failed') || (draft && draft.status === 'failed'))
      const isFbRunning = !!(
        fbBusy
        || (fbJob && (fbJob.phase === 'running' || fbJob.phase === 'waiting'))
      )

      useEffect(() => {
        if (!isProducing) return
        setNow(Date.now())
        const t = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(t)
      }, [isProducing])

      const rawChatLog = (draft && Array.isArray(draft.chatLog)) ? draft.chatLog : []
      const chatMessages = useMemo(() => {
        const list = rawChatLog.slice()
        if (pendingUserMsg) {
          const alreadySaved = list.some(m => m.role === 'user'
            && m.text === pendingUserMsg.text
            && Math.abs(new Date(m.at || 0).getTime() - pendingUserMsg.ts) < 15000)
          if (!alreadySaved) list.push(pendingUserMsg)
        }
        return list
      }, [rawChatLog, pendingUserMsg])

      const liveFbSteps = (fbSteps && fbSteps.length)
        ? fbSteps
        : ((fbJob && Array.isArray(fbJob.steps)) ? fbJob.steps : [])

      useEffect(() => {
        if (panelTab !== 'chat') return
        const el = sideBodyRef.current
        if (!el) return
        const t = setTimeout(() => {
          try { el.scrollTop = el.scrollHeight } catch {}
        }, 30)
        return () => clearTimeout(t)
      }, [panelTab, chatMessages.length, isFbRunning, liveFbSteps.length])

      if (!draft) return h(Empty, { text: busy || '载入中…' })

      const review = draft.review || {}
      const issues = review.issues || []
      const highs = review.highlights || []
      const missingItems = parseMissingItems(draft.missing)
      const statusPending = draft.status === 'pending_review'
      const pLog = draft.produceLog || {}
      const steps = (pJob && pJob.steps && pJob.steps.length) ? pJob.steps : (pLog.steps || [])
      const startedAt = (pJob && pJob.startedAt) || pLog.startedAt || now
      const finishedAt = (pJob && pJob.finishedAt) || pLog.finishedAt || (isProducing ? now : startedAt)
      const elapsedSec = Math.max(1, Math.round((finishedAt - startedAt) / 1000))
      const errText = (pJob && pJob.error) || pLog.error || ''
      const showLogBody = logOpen !== null ? logOpen : (isProducing || isFailed || !review.markdown)

      const send = async (overrideMsg) => {
        const msg = String(typeof overrideMsg === 'string' ? overrideMsg : feedback).trim()
        if (!msg || isFbRunning || isProducing) return
        setPanelTab('chat')
        setFbBusy('AI 处理中…')
        setFbSteps([{ label: '提交修改指令…', status: 'running' }])
        setPendingUserMsg({
          id: 'opt_' + Date.now(),
          role: 'user',
          text: msg,
          at: new Date().toISOString(),
          ts: Date.now(),
        })
        setErr('')
        if (typeof overrideMsg !== 'string') setFeedback('')
        setSuggest(null)

        try {
          const r = await api('/draft/feedback', { id: draft.id, message: msg })
          await load()
          for (let i = 0; i < 90; i += 1) {
            await new Promise(res => setTimeout(res, 1200))
            const data = await api('/jobs')
            const j = (data.jobs || []).find(x => x.id === r.jobId)
            if (!j) break
            if (Array.isArray(j.steps) && j.steps.length) {
              setFbSteps(j.steps)
            }
            if (j.phase === 'failed') {
              await load()
              setErr(j.error || '修改失败')
              break
            }
            if (j.phase === 'done') {
              await load()
              if (j.result && j.result.general && j.result.memoryRule) {
                setSuggest({ rule: j.result.memoryRule })
              }
              break
            }
          }
        } catch (e) {
          setErr(e.message)
        } finally {
          setFbBusy('')
          setFbSteps([])
          setPendingUserMsg(null)
        }
      }

      const applyRule = async (ruleText, msgId) => {
        const rule = String(ruleText || (suggest && suggest.rule) || '').trim()
        if (!rule) return
        try {
          await api('/draft/memory/apply', { id: draft.id, rule, msgId })
          setSuggest(null)
          await load()
          await refresh()
        } catch (e) { setErr(e.message) }
      }

      const rerunReview = async () => {
        setBusy('正在重新研判…'); setErr('')
        try {
          const r = await api('/draft/review', { id: draft.id })
          for (let i = 0; i < 60; i += 1) {
            await new Promise(res => setTimeout(res, 1200))
            const data = await api('/jobs')
            const j = (data.jobs || []).find(x => x.id === r.jobId)
            if (!j) break
            if (j.phase === 'done') { await load(); break }
            if (j.phase === 'failed') { setErr(j.error || '研判失败'); break }
          }
        } catch (e) { setErr(e.message) } finally { setBusy('') }
      }

      const confirm = async () => {
        setBusy('正在生成 Word 和 PDF…'); setErr('')
        try {
          let html = ''
          if (draft.oxml) {
            try {
              html = await buildPrintReadyDocxHtml(
                API + '/docx?id=' + encodeURIComponent(draft.id) + '&kind=draft&t=' + Date.now()
              )
            } catch {}
          }
          await api('/draft/confirm', { id: draft.id, html })
          await refresh()
          onBack(draft.templateId)
        } catch (e) { setErr(e.message) } finally { setBusy('') }
      }

      const takeToChat = m => {
        const it = (m && m.id ? m : issues.find(x => String(x.id) === String(m && m.issueId))) || {}
        const parts = []
        const where = String(it.where || '').trim()
        const reason = String(it.reason || '').trim()
        const fix = String(it.suggestion || '').trim()
        if (where) parts.push(where.replace(/[「」]/g, ''))
        if (reason) parts.push('问题：' + stripCodes(reason))
        if (fix) parts.push('请按这个思路改：' + stripCodes(fix))
        setFeedback(prev => (prev ? prev + '；' : '')
          + (parts.length ? parts.join('；') : '这一处请再核对并修正'))
        setBubble(null)
        setPanelTab('chat')
      }

      const hasDraftDoc = !!(draft.docx || (draft.pages && draft.pages.length))
      const reviewAlertCount = issues.length + missingItems.length
      const userTurnCount = chatMessages.filter(m => m.role === 'user').length

      const processCard = (steps.length || isProducing || isFailed)
        ? h('div', {
          style: {
            marginBottom: 12, borderRadius: 10, overflow: 'hidden',
            border: `1px solid ${isFailed ? T.danger : (isProducing ? 'rgba(43,125,233,0.45)' : T.line1)}`,
            background: isProducing ? 'rgba(43,125,233,0.04)' : T.bg,
          },
        },
          h('div', {
            onClick: () => { if (!isProducing) setLogOpen(!showLogBody) },
            style: {
              padding: '9px 12px', display: 'flex', alignItems: 'center', gap: 8,
              cursor: isProducing ? 'default' : 'pointer',
              borderBottom: showLogBody ? `1px solid ${T.line1}` : 'none',
            },
          },
            h('span', { style: { fontSize: 12, color: T.sub, width: 12 } }, showLogBody ? '▾' : '▸'),
            h('div', { style: { flex: 1, fontSize: 13.5, fontWeight: 600 } },
              isProducing ? 'AI 实时制作输出' : 'AI 制作过程记录'),
            h('span', {
              style: {
                fontSize: 11.5, fontWeight: 600, padding: '1px 8px', borderRadius: 999,
                background: isFailed
                  ? 'rgba(229,72,77,0.14)'
                  : isProducing ? 'rgba(43,125,233,0.15)' : 'rgba(46,160,67,0.14)',
                color: isFailed ? T.danger : (isProducing ? '#2b7de9' : T.ok),
              },
            }, isFailed
              ? ('失败 · ' + elapsedSec + 's')
              : isProducing
                ? ('执行中 · ' + elapsedSec + 's')
                : ('已完成 · ' + steps.length + ' 步 · ' + elapsedSec + 's'))),

          showLogBody
            ? h('div', {
              style: { padding: '10px 12px', display: 'grid', gap: 6, fontSize: 12.8, lineHeight: 1.65 },
            },
              steps.length
                ? steps.map((s, idx) => {
                  const isDone = s.status === 'done' && !(isFailed && idx === steps.length - 1)
                  const isCurErr = isFailed && idx === steps.length - 1
                  return h('div', {
                    key: idx,
                    style: { display: 'flex', alignItems: 'flex-start', gap: 7 },
                  },
                    h('span', {
                      style: {
                        flexShrink: 0, width: 14, textAlign: 'center', fontWeight: 700,
                        color: isCurErr ? T.danger : (isDone ? T.ok : '#2b7de9'),
                      },
                    }, isCurErr ? '✕' : (isDone ? '✓' : '●')),
                    h('span', {
                      style: {
                        color: isDone ? T.sub : T.text,
                        fontWeight: isDone ? 400 : 600,
                        wordBreak: 'break-word',
                      },
                    }, s.label + (!isDone && !isCurErr ? '…' : '')))
                })
                : h('div', { style: { color: T.sub } }, '● 正在初始化制作上下文…'),

              (draft.sourceFiles && draft.sourceFiles.length)
                ? h('div', {
                  style: {
                    marginTop: 4, paddingTop: 6, borderTop: `1px dashed ${T.line1}`,
                    fontSize: 12, color: T.sub,
                  },
                }, '📎 读取数据源文件：' + draft.sourceFiles.join('、'))
                : null,

              (draft.dbTrace && draft.dbTrace.explain)
                ? h('div', {
                  style: {
                    marginTop: 2, padding: '6px 9px', borderRadius: 7,
                    background: 'rgba(127,127,127,0.06)', fontSize: 12, color: T.sub,
                    lineHeight: 1.6, wordBreak: 'break-word',
                  },
                }, '🗄️ 查库说明：' + draft.dbTrace.explain)
                : null,

              errText
                ? h('div', {
                  style: {
                    marginTop: 4, padding: '6px 9px', borderRadius: 7,
                    background: 'rgba(229,72,77,0.08)', color: T.danger,
                    fontSize: 12.5, wordBreak: 'break-word',
                  },
                }, '错误详情：' + errText)
                : null)
            : null)
        : null

      const panelHeader = h('div', {},
        h('div', {
          style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
        },
          h('div', { style: { fontSize: 15, fontWeight: 600 } }, 'AI 审校与对话工作台'),
          h('span', {
            style: {
              fontSize: 11.5, fontWeight: 600, padding: '2px 8px', borderRadius: 999,
              background: isProducing
                ? 'rgba(43,125,233,0.14)'
                : isFailed
                  ? 'rgba(229,72,77,0.14)'
                  : statusPending ? 'rgba(224,160,32,0.18)' : 'rgba(43,125,233,0.14)',
              color: isProducing
                ? '#2b7de9'
                : isFailed ? T.danger : (statusPending ? '#a8791a' : '#2b7de9'),
            },
          }, isProducing
            ? ('制作中 · ' + elapsedSec + 's')
            : isFailed ? '制作中断' : (statusPending ? '待审校确认' : '已定稿'))),

        h('div', {
          style: {
            display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4,
            marginTop: 10, padding: 3, borderRadius: 10,
            background: 'rgba(127,127,127,0.10)',
          },
        },
          h('button', {
            type: 'button',
            onClick: () => setPanelTab('review'),
            style: {
              border: 'none', cursor: 'pointer', height: 33, borderRadius: 8,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              fontSize: 13, fontWeight: panelTab === 'review' ? 600 : 500, fontFamily: 'inherit',
              background: panelTab === 'review' ? T.bg : 'transparent',
              color: panelTab === 'review' ? T.text : T.sub,
              boxShadow: panelTab === 'review' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
            },
          },
            h('span', {}, '📊 研判与过程'),
            isProducing
              ? h('span', {
                style: {
                  fontSize: 11, padding: '0 6px', borderRadius: 999, lineHeight: '17px',
                  background: 'rgba(43,125,233,0.16)', color: '#2b7de9',
                },
              }, '进行中')
              : reviewAlertCount > 0
                ? h('span', {
                  style: {
                    fontSize: 11, padding: '0 6px', borderRadius: 999, lineHeight: '17px',
                    background: 'rgba(224,160,32,0.20)', color: '#a8791a',
                  },
                }, String(reviewAlertCount))
                : h('span', {
                  style: {
                    fontSize: 11, padding: '0 6px', borderRadius: 999, lineHeight: '17px',
                    background: 'rgba(46,160,67,0.14)', color: T.ok,
                  },
                }, '✓')),

          h('button', {
            type: 'button',
            onClick: () => setPanelTab('chat'),
            style: {
              border: 'none', cursor: 'pointer', height: 33, borderRadius: 8,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              fontSize: 13, fontWeight: panelTab === 'chat' ? 600 : 500, fontFamily: 'inherit',
              background: panelTab === 'chat' ? T.bg : 'transparent',
              color: panelTab === 'chat' ? '#2b7de9' : T.sub,
              boxShadow: panelTab === 'chat' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
            },
          },
            h('span', {}, '💬 对话修改'),
            isFbRunning
              ? h('span', {
                style: {
                  fontSize: 11, padding: '0 6px', borderRadius: 999, lineHeight: '17px',
                  background: 'rgba(43,125,233,0.18)', color: '#2b7de9',
                },
              }, '处理中')
              : userTurnCount > 0
                ? h('span', {
                  style: {
                    fontSize: 11, padding: '0 6px', borderRadius: 999, lineHeight: '17px',
                    background: panelTab === 'chat'
                      ? 'rgba(43,125,233,0.14)' : 'rgba(127,127,127,0.14)',
                    color: panelTab === 'chat' ? '#2b7de9' : T.sub,
                  },
                }, String(userTurnCount))
                : null)))

      const reviewTabBody = h('div', {},
        processCard,
        !isProducing ? h(MissingCard, { items: missingItems }) : null,
        h('div', {
          style: {
            marginTop: (!isProducing && missingItems.length) ? 12 : 0,
            borderRadius: 10, border: `1px solid ${T.line1}`, background: T.bg,
            overflow: 'hidden',
          },
        },
          h('div', {
            style: {
              padding: '9px 12px', borderBottom: `1px solid ${T.line1}`,
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
              background: 'rgba(127,127,127,0.03)',
            },
          },
            h('div', { style: { fontSize: 13.5, fontWeight: 600 } }, 'AI 数据研判与前后期对比'),
            !isProducing
              ? h('button', {
                type: 'button',
                disabled: !!busy || isFbRunning,
                onClick: rerunReview,
                style: {
                  ...S.btn, height: 26, padding: '0 10px', fontSize: 12,
                  ...disabledStyle(!!busy || isFbRunning),
                },
              }, busy === '正在重新研判…' ? '研判中…' : '↻ 重新研判')
              : null),

          h('div', { style: { padding: '12px 13px' } },
            isProducing && !review.markdown
              ? h('div', { style: { fontSize: 13.5, color: T.sub, lineHeight: 1.85 } },
                '初稿渲染完成后，AI 将自动对比历史期次与上下文逻辑，并在此处输出审校研判报告。')
              : review.markdown
                ? h(Md, { text: stripCodes(review.markdown) })
                : h('div', { style: { fontSize: 13.5, color: T.sub, lineHeight: 1.85 } },
                  review.error ? '研判暂不可用（' + review.error + '）' : '本期还没有研判结果，可点击右上角「重新研判」。'))))

      const quickActions = [
        {
          label: '🔄 重新读取天文潮与常驻文件',
          prompt: '天文潮与常驻数据文件重新读取一下，按本期预测时段补齐潮位表及相关数据',
        },
        {
          label: '🗄️ 重新查询数据库',
          prompt: '请重新去数据库查询本期缺失的海浪、水温等预报数据并填入',
        },
      ]

      const chatTabBody = h('div', {
        style: { display: 'flex', flexDirection: 'column', gap: 12 },
      },
        h('div', {
          style: {
            display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center',
            paddingBottom: 8, borderBottom: `1px dashed ${T.line1}`,
          },
        },
          h('span', { style: { fontSize: 12, color: T.sub, marginRight: 2 } }, '快捷执行：'),
          quickActions.map((qa, qi) => h('button', {
            key: qi,
            type: 'button',
            disabled: isFbRunning || isProducing,
            onClick: () => send(qa.prompt),
            style: {
              border: `1px solid ${T.line1}`, background: T.bg, color: T.text,
              borderRadius: 999, padding: '4px 10px', fontSize: 12, cursor: 'pointer',
              fontFamily: 'inherit', lineHeight: '18px',
              ...disabledStyle(isFbRunning || isProducing),
            },
          }, qa.label))),

        (!chatMessages.length && !isFbRunning)
          ? h('div', {
            style: {
              padding: '14px 14px', borderRadius: 10, border: `1px dashed ${T.line1}`,
              background: T.bg, fontSize: 13, color: T.sub, lineHeight: 1.85,
            },
          },
            h('div', { style: { fontWeight: 600, color: T.text, marginBottom: 4 } },
              '直接用自然语言指挥 AI 修改本期预报单'),
            h('div', {}, '• 重读数据源：「天文潮数据重新读取一下」「重新去库里查一下浪高」'),
            h('div', {}, '• 修改具体数值：「把渤海有效波高改成 1.0~1.5，新户水温改成 8.2」'),
            h('div', {}, '• 沉淀长期规范：「以后浪高统一保留一位小数」'),
            h('div', { style: { marginTop: 6, fontSize: 12 } },
              '提示：点击左侧正文里的黄色可疑标记，也可一键带入对话框修改。'))
          : null,

        chatMessages.map((m, idx) => {
          const isUser = m.role === 'user'
          if (isUser) {
            return h('div', {
              key: m.id || ('u_' + idx),
              style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end' },
            },
              h('div', {
                style: { fontSize: 11.5, color: T.sub, marginBottom: 4, paddingRight: 2 },
              }, '我' + (m.at ? ' · ' + fmtMsgTime(m.at) : '')),
              h('div', {
                style: {
                  maxWidth: '88%', padding: '9px 13px',
                  borderRadius: '14px 14px 3px 14px',
                  background: '#2b7de9', color: '#ffffff',
                  fontSize: 13.5, lineHeight: 1.65, whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word', boxShadow: '0 1px 2px rgba(43,125,233,0.2)',
                },
              }, m.text))
          }

          const app = m.applied || {}
          const badges = []
          if (app.tables > 0) badges.push({ text: `✓ 已更新 ${app.tables} 张数据表`, ok: true })
          if (app.values > 0) badges.push({ text: `✓ 已修改 ${app.values} 个字段`, ok: true })
          if (app.text > 0) badges.push({ text: `✓ 已改写 ${app.text} 处段落`, ok: true })
          if (app.reviewUpdated) badges.push({ text: '↻ 研判报告已同步更新', blue: true })
          if (!m.error && !badges.length && m.applied) {
            badges.push({ text: '未改动文档槽位', muted: true })
          }

          return h('div', {
            key: m.id || ('a_' + idx),
            style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start' },
          },
            h('div', {
              style: {
                fontSize: 11.5,
                color: m.error ? T.danger : '#2b7de9',
                fontWeight: 600, marginBottom: 4, paddingLeft: 2,
              },
            }, (m.error ? '✕ AI 执行异常' : '✦ AI 修改反馈')
              + (m.at ? ' · ' + fmtMsgTime(m.at) : '')),

            h('div', {
              style: {
                maxWidth: '95%', padding: '10px 13px',
                borderRadius: '3px 14px 14px 14px',
                background: m.error ? 'rgba(229,72,77,0.06)' : T.bg,
                border: `1px solid ${m.error ? 'rgba(229,72,77,0.4)' : T.line1}`,
                fontSize: 13.5, lineHeight: 1.72, color: m.error ? T.danger : T.text,
                whiteSpace: 'pre-wrap', wordBreak: 'break-word',
              },
            },
              h('div', {}, stripCodes(m.text || '')),

              badges.length
                ? h('div', {
                  style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 },
                }, badges.map((b, bi) => h('span', {
                  key: bi,
                  style: {
                    fontSize: 11.5, fontWeight: 600, padding: '2px 8px', borderRadius: 999,
                    background: b.ok
                      ? 'rgba(46,160,67,0.13)'
                      : b.blue ? 'rgba(43,125,233,0.13)' : 'rgba(127,127,127,0.12)',
                    color: b.ok ? T.ok : (b.blue ? '#2b7de9' : T.sub),
                  },
                }, b.text)))
                : null,

              m.suggestRule
                ? h('div', {
                  style: {
                    marginTop: 10, padding: '8px 10px', borderRadius: 8,
                    background: m.ruleApplied ? 'rgba(46,160,67,0.09)' : 'rgba(43,125,233,0.09)',
                    fontSize: 12.5, lineHeight: 1.65,
                  },
                },
                  m.ruleApplied
                    ? h('div', { style: { color: T.ok, fontWeight: 600 } },
                      '✓ 已沉淀进模板制作规范：' + m.suggestRule)
                    : h('div', {},
                      h('div', { style: { fontWeight: 600, color: '#2b6bb0' } },
                        '💡 是否将此要求沉淀为长期制作规范？'),
                      h('div', { style: { color: T.text, marginTop: 3 } }, m.suggestRule),
                      h('div', { style: { marginTop: 6 } },
                        h(Btn, {
                          primary: true,
                          style: { height: 27, fontSize: 12, padding: '0 10px' },
                          onClick: () => applyRule(m.suggestRule, m.id),
                        }, '确认沉淀到规范记忆'))))
                : null))
        }),

        isFbRunning
          ? h('div', {
            style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start' },
          },
            h('div', {
              style: { fontSize: 11.5, color: '#2b7de9', fontWeight: 600, marginBottom: 4, paddingLeft: 2 },
            }, '● AI 正在处理你的指令…'),
            h('div', {
              style: {
                width: '95%', boxSizing: 'border-box', padding: '10px 13px',
                borderRadius: '3px 14px 14px 14px',
                border: '1px solid rgba(43,125,233,0.42)',
                background: 'rgba(43,125,233,0.05)',
                display: 'grid', gap: 6, fontSize: 12.8, lineHeight: 1.6,
              },
            },
              liveFbSteps.length
                ? liveFbSteps.map((s, si) => {
                  const done = s.status === 'done'
                  return h('div', {
                    key: si,
                    style: { display: 'flex', alignItems: 'flex-start', gap: 7 },
                  },
                    h('span', {
                      style: {
                        flexShrink: 0, width: 14, textAlign: 'center', fontWeight: 700,
                        color: done ? T.ok : '#2b7de9',
                      },
                    }, done ? '✓' : '●'),
                    h('span', {
                      style: {
                        color: done ? T.sub : T.text,
                        fontWeight: done ? 400 : 600,
                        wordBreak: 'break-word',
                      },
                    }, s.label + (done ? '' : '…')))
                })
                : h('div', { style: { color: '#2b7de9', fontWeight: 600 } },
                  '● 正在读取数据文件与解析指令…')))
          : null)

      const saveRename = async (nextName) => {
        if (!draft || renameBusy) return
        setRenameBusy(true); setErr('')
        try {
          const r = await api('/draft/rename', { id: draft.id, customFileName: nextName })
          if (r && r.draft) setDraft(r.draft)
          setRenaming(false)
          await refresh()
        } catch (e) { setErr(e.message) } finally { setRenameBusy(false) }
      }

      const curFileName = (draft && (draft.outputName
        || (draft.docx ? String(draft.docx).replace(/\.docx$/i, '') : '')
        || ((draft.baseDate ? draft.baseDate + '_' : '') + (draft.templateName || '')))) || ''

      return h('div', {
        style: {
          display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 456px',
          gap: 0, height: '100%', minHeight: 0,
        },
      },
        h('div', {
          style: {
            display: 'flex', flexDirection: 'column', minHeight: 0, gap: 8,
            padding: '12px 14px 14px 16px',
          },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h(Btn, { onClick: () => onBack(draft.templateId) }, '← 返回成果列表'),
            renaming
              ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 260 } },
                h('input', {
                  style: { ...S.input, height: 32, flex: 1, fontSize: 13.5 },
                  value: renameVal,
                  autoFocus: true,
                  placeholder: '输入本期导出文件名称（不含后缀）',
                  onChange: e => setRenameVal(e.target.value),
                  onKeyDown: e => {
                    if (e.key === 'Enter') saveRename(renameVal)
                    if (e.key === 'Escape') setRenaming(false)
                  },
                }),
                h(Btn, {
                  primary: true, disabled: renameBusy || !renameVal.trim(),
                  onClick: () => saveRename(renameVal),
                }, renameBusy ? '保存…' : '保存'),
                draft.customFileName
                  ? h(Btn, {
                    disabled: renameBusy,
                    onClick: () => saveRename(''),
                  }, '恢复自动规则')
                  : null,
                h(Btn, { disabled: renameBusy, onClick: () => setRenaming(false) }, '取消'))
              : h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
                h('div', {
                  style: {
                    fontSize: 15.5, fontWeight: 600,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  },
                  title: curFileName,
                }, curFileName),
                !isProducing
                  ? h(Btn, {
                    style: { height: 26, padding: '0 9px', fontSize: 12 },
                    onClick: () => { setRenameVal(curFileName); setRenaming(true) },
                  }, '改名')
                  : null),
            formatDraftRelease(draft)
              ? h('span', {
                style: {
                  fontSize: 12, padding: '2px 8px', borderRadius: 8, lineHeight: '18px',
                  background: T.layer2, color: T.sub, border: `1px solid ${T.line1}`,
                },
              }, '预报发布时间 ' + formatDraftRelease(draft))
              : null,
            h('span', {
              style: {
                fontSize: 13, padding: '2px 10px', borderRadius: 9, lineHeight: '19px',
                background: isProducing
                  ? 'rgba(43,125,233,0.16)'
                  : isFailed
                    ? 'rgba(229,72,77,0.16)'
                    : statusPending ? 'rgba(224,160,32,0.20)' : 'rgba(43,125,233,0.16)',
                color: isProducing
                  ? '#2b7de9'
                  : isFailed ? T.danger : (statusPending ? '#a8791a' : '#2b7de9'),
              },
            }, isProducing
              ? '● AI 正在制作…'
              : isFailed ? '✕ 制作失败' : (statusPending ? '待审校确认' : '✓ 已确认定稿')),
            !isProducing && issues.length
              ? h('span', { style: { fontSize: 13, color: '#a8791a' } },
                '黄色标记 ' + (draft.oxml ? issues.length : highs.length) + ' 处可疑')
              : null),

          isProducing && !hasDraftDoc
            ? h('div', {
              style: {
                padding: '8px 12px', borderRadius: 8, flexShrink: 0,
                background: 'rgba(43,125,233,0.08)', border: '1px solid rgba(43,125,233,0.25)',
                fontSize: 13, color: '#2b7de9', lineHeight: 1.6,
              },
            }, '⏳ 正在按规则取数并生成本期初稿（下方先展示空白母版，初稿生成后将自动切换为填值预览；右侧实时查看 AI 制作过程）')
            : null,

          h('div', {
            style: { flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, position: 'relative' },
            onClick: () => setBubble(null),
          },
            !hasDraftDoc
              ? (draft.oxml
                ? h(DocxStage, {
                  docxUrl: API + '/docx?id=' + encodeURIComponent(draft.templateId) + '&kind=master',
                  interactive: false,
                })
                : h(Empty, { text: isProducing ? '正在生成初稿文档，请看右侧实时进度…' : '暂无文档预览' }))
              : (draft.oxml || (!draft.pages?.length && draft.docx))
                ? h(React.Fragment, {},
                  h(DocxStage, {
                    docxUrl: API + '/docx?id=' + encodeURIComponent(draft.id)
                      + '&kind=draft&t=' + encodeURIComponent(draft.updatedAt || ''),
                    issues,
                    activeIssue: active,
                    onIssueBubble: b => {
                      if (b) { setActive(b.id); setBubble(b) }
                    },
                    onDismissBubble: () => setBubble(null),
                  }),
                  bubble
                    ? h(IssueBubble, {
                      bubble, onClose: () => setBubble(null),
                      onTakeToChat: takeToChat,
                    })
                    : null)
                : h(PageStack, {
                  pages: draft.pages || [],
                  dims: draft.pageDims || [],
                },
                  (page, d) => h('div', { style: { position: 'absolute', inset: 0 } },
                    h(HighlightLayer, {
                      highlights: highs, issues, page, dims: d,
                      active, onActivate: setActive,
                      onBubble: setBubble,
                    }),
                    bubble && bubble.page === page
                      ? h(IssueBubble, {
                        bubble, onClose: () => setBubble(null),
                        onTakeToChat: takeToChat,
                      })
                      : null)))),

        h(SidePanel, {
          header: panelHeader,
          bodyRef: sideBodyRef,
          width: 456,
          footer: h('div', {},
            suggest && panelTab !== 'chat'
              ? h('div', {
                style: {
                  marginBottom: 10, padding: 10, borderRadius: 8, fontSize: 13,
                  lineHeight: 1.8, background: 'rgba(43,125,233,0.10)',
                },
              },
                h('div', { style: { fontSize: 13.5, fontWeight: 600 } },
                  '是否将本次调整整理成模板规范，更新到制作规范记忆中？'),
                h('div', { style: { fontSize: 13, color: '#2b6bb0', marginTop: 4 } }, suggest.rule),
                h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } },
                  h(Btn, { primary: true, style: { flex: 1 }, onClick: () => applyRule(suggest.rule) }, '确认更新规范'),
                  h(Btn, { style: { flex: 1 }, onClick: () => setSuggest(null) }, '仅改本期')))
              : null,
            h(ChatBox, {
              value: feedback, onChange: setFeedback, onSend: () => send(),
              busy: isFbRunning
                ? 'AI 处理中…'
                : (isProducing ? '等待初稿完成…' : ''),
              placeholder: panelTab === 'chat'
                ? '继续输入修改指令（如：把新户水温改成 8.2），回车发送…'
                : '输入修改指令（如：天文潮数据重新读取一下），回车发送并进入对话…',
            }),
            h(Btn, {
              primary: true, disabled: !!busy || !statusPending || isProducing || isFbRunning,
              style: { height: 42, fontSize: 14.5, width: '100%', marginTop: 10 },
              onClick: confirm,
            }, busy || (isProducing
              ? '正在生成初稿与研判…'
              : (statusPending ? '✓ 确认无误，生成 Word 和 PDF' : '已定稿 · 可在成果列表导出')))),
        },
          panelTab === 'chat' ? chatTabBody : reviewTabBody))
    }

    /* ======================================================= 规范记忆 */
    function MemoryPanel({ templateId, tplName, memory, onClose, onChange, setErr }) {
      const [fnPattern, setFnPattern] = useState('')
      const [extra, setExtra] = useState('')
      const [hist, setHist] = useState([])
      const [busy, setBusy] = useState(false)

      useEffect(() => {
        api('/template/bindings?id=' + templateId).then(d => {
          setFnPattern(d.effectiveFileNamePattern
            || (d.bindings.global && d.bindings.global.fileNamePattern) || '')
          setExtra((d.bindings.global && d.bindings.global.extra) || '')
          setHist((d.bindings.history || []).slice())
        }).catch(() => {})
      }, [templateId])

      const save = async () => {
        setBusy(true); setErr('')
        try {
          const r = await api('/template/memory/edit', {
            id: templateId,
            global: { fileNamePattern: fnPattern.trim(), extra },
            history: hist.filter(x => x && x.text),
          })
          onChange(r.memory, r)
        } catch (e) { setErr(e.message) } finally { setBusy(false) }
      }

      return h('div', {
        onMouseDown: e => { if (e.target === e.currentTarget) onClose() },
        style: {
          position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(0,0,0,0.45)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
        },
      },
        h('div', {
          style: {
            width: 'min(980px, 96%)', height: '80vh', background: T.bg,
            borderRadius: 12, border: `1px solid ${T.line1}`, display: 'flex',
            flexDirection: 'column', overflow: 'hidden',
          },
        },
          h('div', {
            style: {
              height: 48, flexShrink: 0, display: 'flex', alignItems: 'center',
              gap: 8, padding: '0 16px', borderBottom: `1px solid ${T.line1}`,
            },
          },
            h('div', { style: { fontSize: 13.5, fontWeight: 600 } }, '制作规范（记忆文件）'),
            h('div', { style: { flex: 1 } }),
            h(Btn, { primary: true, disabled: busy, onClick: save },
              busy ? '保存中…' : '保存并重编'),
            h(Btn, { onClick: onClose }, '关闭')),

          h('div', { style: { flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 380px' } },
            h('div', { style: { overflow: 'auto', padding: '18px 22px' } },
              memory ? h(Md, { text: memory }) : h(Empty, { text: '还没有生成规范' })),

            h('div', {
              style: {
                borderLeft: `1px solid ${T.line1}`, overflow: 'auto', padding: 14,
                background: T.layer1, display: 'grid', alignContent: 'start', gap: 10,
              },
            },
              h('div', { style: S.label }, '成果导出文件命名规则'),
              h(FileNamePatternBox, {
                value: fnPattern,
                onChange: setFnPattern,
                tplName,
                compact: true,
              }),
              h('div', { style: { ...S.label, marginTop: 4 } }, '全局补充规范'),
              h('textarea', {
                style: { ...S.area, minHeight: 90 }, value: extra,
                placeholder: '跨块的通用要求，例：潮位一律 85 高程并取整',
                onChange: e => setExtra(e.target.value),
              }),
              h('div', { style: S.label }, '历史修正'),
              hist.map((x, i) => h('div', { key: i, style: { display: 'flex', gap: 6, marginBottom: 4 } },
                h('input', {
                  style: { ...S.input, width: 96 }, value: x.at || '',
                  onChange: e => setHist(list => list.map((y, yi) =>
                    yi === i ? { ...y, at: e.target.value } : y)),
                }),
                h('input', {
                  style: { ...S.input, flex: 1 }, value: x.text || '',
                  onChange: e => setHist(list => list.map((y, yi) =>
                    yi === i ? { ...y, text: e.target.value } : y)),
                }),
                h('button', {
                  style: { ...S.quiet, width: 24 },
                  onClick: () => setHist(list => list.filter((_, yi) => yi !== i)),
                }, '✕'))),
              h(Btn, {
                onClick: () => setHist(list => list.concat([{
                  at: new Date().toISOString().slice(0, 10), text: '',
                }])),
              }, '+ 加一条')))))
    }

    function PanelIcon(props) {
      const size = (props && props.size) || 18
      const active = !!(props && props.active)
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: active ? T.brand : T.sub, strokeWidth: 1.8,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
        style: { display: 'block' },
      },
        h('path', { d: 'M7 3h7l5 5v13H7z' }),
        h('path', { d: 'M14 3v5h5' }),
        h('path', { d: 'M10 13h6M10 17h4' }))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'forecast-studio', order: 12,
          label: '预警报单',
        }, PanelIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: 'forecast-studio',
        }, Studio))
      },
    }
  },
})
