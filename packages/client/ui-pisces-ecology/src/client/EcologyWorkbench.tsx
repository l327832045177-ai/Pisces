/** Project-scoped marine ecology assessment workbench. */

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import * as L from 'leaflet'
import * as XLSX from 'xlsx'
import 'leaflet/dist/leaflet.css'
import type {
  EcologyAssessmentFieldValue, EcologyAssessmentForm, EcologyAssessmentSelection, EcologyEcosystem, EcologyAssetPreview,
  EcologyMonitoringSummary, EcologyPhaseAsset, EcologyPhaseId, EcologyPhaseImportResult,
  EcologyPluginStatus, EcologyResult, EcologySnapshot, EcologyStation,
} from '@deepseek-ai/dsh-api-pisces-ecology/types'
import {
  Button, IconCheckCircleOutlineRegular, IconFolderOpenOutlineRegular, IconPlusOutlineRegular,
  IconRefreshOutlineRegular, IconUploadOutlineRegular, IconWarningTriangleOutlineRegular, PiscesMarkShape, StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PiscesEcologyKey } from './locales.ts'
import { AssessmentFormPanel } from './AssessmentFormPanel.tsx'
import { stationTone } from './geometry.ts'
import css from './EcologyWorkbench.module.css'

const NS = 'pisces.ecology'

export interface EcologyAgentUpdate {
  readonly state: 'running' | 'complete' | 'input-required'
  readonly text?: string
  readonly sequence?: number
  readonly sessionId?: SessionId
  readonly messages?: readonly EcologyChatMessage[]
}

export interface EcologyChatMessage {
  readonly id: string
  readonly role: 'user' | 'assistant' | 'activity'
  readonly text: string
}

/** Browser actions supplied by the Cordis client entry. */
export interface EcologyWorkbenchInjected {
  loadSnapshot: () => Promise<EcologySnapshot>
  chooseProject: () => Promise<EcologySnapshot | null>
  createProject: (name: string, projectId: string, assessment: EcologyAssessmentSelection) => Promise<EcologySnapshot | null>
  configureAssessment: (assessment: EcologyAssessmentSelection) => Promise<EcologySnapshot>
  importPhase: (phase: EcologyPhaseId, replaceExisting: boolean) => Promise<EcologyPhaseImportResult | null>
  previewAsset: (path: string) => Promise<EcologyAssetPreview>
  readStatus: () => Promise<EcologyPluginStatus>
  loadAssessmentForm: () => Promise<EcologyAssessmentForm>
  saveAssessmentForm: (system: string, values: Record<string, EcologyAssessmentFieldValue>) => Promise<EcologyAssessmentForm>
  loadAgentHistory: (sessionId: SessionId) => Promise<readonly EcologyChatMessage[]>
  sendPrompt: (text: string, onUpdate: (update: EcologyAgentUpdate) => void, sessionId?: SessionId) => Promise<SessionId>
}

export type EcologyWorkbenchProps = PropsLocale<typeof NS> & InjectFace<EcologyWorkbenchInjected>
type Translate = EcologyWorkbenchProps['t']

const ecosystemOptions: readonly EcologyEcosystem[] = ['seagrass', 'mangrove', 'tidal_flat', 'bay', 'estuary']

function AssessmentChoices({ value, onChange, disabled, t }: {
  value: EcologyAssessmentSelection
  onChange: (value: EcologyAssessmentSelection) => void
  disabled: boolean
  t: Translate
}): ReactNode {
  return <fieldset className={css.assessmentChoices} disabled={disabled}>
    <legend>{t('assessment.choose')}</legend>
    <div className={css.ecosystemChoices}>{ecosystemOptions.map(system => <label key={system}>
      <input type="checkbox" checked={value.ecosystems.includes(system)} onChange={(event) => {
        onChange({ ...value, ecosystems: event.target.checked
          ? [...value.ecosystems, system] : value.ecosystems.filter(item => item !== system) })
      }} /><span>{t(`assessment.${system}`)}</span>
    </label>)}</div>
    <label className={css.compositeChoice}><input type="checkbox" checked={value.composite} onChange={(event) => { onChange({ ...value, composite: event.target.checked }) }} /><span>{t('assessment.composite')}</span></label>
    <small>{t('assessment.hint')}</small>
  </fieldset>
}

function phaseKey(id: EcologyPhaseId): PiscesEcologyKey {
  return `phase.${id}` as PiscesEcologyKey
}

function numberText(value: number | null, unit: string): string {
  if (value === null) return '—'
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(value)}${unit === '' ? '' : ` ${unit}`}`
}

function fileSize(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

function base64Bytes(value: string): Uint8Array {
  const binary = window.atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function FilePreview({ preview, loading, t }: { preview: EcologyAssetPreview | null; loading: boolean; t: Translate }): ReactNode {
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [sheet, setSheet] = useState('')
  const workbook = useMemo(() => {
    if (preview?.kind !== 'spreadsheet' || preview.dataBase64 === null) return null
    try { return XLSX.read(base64Bytes(preview.dataBase64), { type: 'array', cellDates: true }) }
    catch { return null }
  }, [preview])

  useEffect(() => {
    setSheet(workbook?.SheetNames[0] ?? '')
  }, [workbook])

  useEffect(() => {
    if (preview?.dataBase64 === null || (preview?.kind !== 'pdf' && preview?.kind !== 'image')) {
      setObjectUrl(null)
      return
    }
    const bytes = base64Bytes(preview.dataBase64)
    const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type: preview.mimeType }))
    setObjectUrl(url)
    return () => { URL.revokeObjectURL(url) }
  }, [preview])

  const rows = useMemo(() => {
    if (workbook === null || sheet === '' || workbook.Sheets[sheet] === undefined) return [] as unknown[][]
    return XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheet], { header: 1, raw: false, defval: '' }).slice(0, 200)
  }, [sheet, workbook])

  if (loading) return <div className={css.previewEmpty}>{t('preview.loading')}</div>
  if (preview === null) return <div className={css.previewEmpty}>{t('preview.empty')}</div>

  return <section className={css.previewPanel}>
    <header className={css.previewHeader}>
      <div><strong>{preview.name}</strong><span>{preview.path}</span></div>
      <small>{preview.extension.toUpperCase()} · {fileSize(preview.sizeBytes)}</small>
    </header>
    <div className={css.previewBody}>
      {preview.kind === 'pdf' && objectUrl !== null && <iframe className={css.pdfFrame} src={objectUrl} title={preview.name} />}
      {preview.kind === 'image' && objectUrl !== null && <img className={css.imagePreview} src={objectUrl} alt={preview.name} />}
      {preview.kind === 'text' && <pre className={css.textPreview}>{preview.text}</pre>}
      {preview.kind === 'spreadsheet' && workbook !== null && <>
        <nav className={css.sheetTabs} aria-label={t('preview.sheets')}>
          {workbook.SheetNames.map(name => <button key={name}
            data-active={name === sheet} onClick={() => { setSheet(name) }}>{name}</button>)}
        </nav>
        <div className={css.sheetScroll}><table className={css.sheetTable}><tbody>
          {rows.map((row, rowIndex) => <tr key={rowIndex}>{row.slice(0, 40).map((cell, columnIndex) =>
            <td key={columnIndex}>{cell === null || cell === undefined ? '' : String(cell)}</td>)}</tr>)}
        </tbody></table></div>
        {rows.length >= 200 && <p className={css.previewLimit}>{t('preview.limit')}</p>}
      </>}
      {((preview.kind === 'spreadsheet' && workbook === null) || preview.kind === 'unsupported') &&
        <div className={css.previewEmpty}>{t('preview.unsupported', { extension: preview.extension || '—' })}</div>}
    </div>
  </section>
}

function popupContent(station: EcologyStation, monitoring: readonly EcologyMonitoringSummary[], t: Translate): HTMLElement {
  const root = document.createElement('section')
  root.className = css.stationPopup ?? ''
  const heading = document.createElement('div')
  const title = document.createElement('strong')
  title.textContent = station.code
  const meta = document.createElement('span')
  meta.textContent = [station.zone, station.unit, station.section].filter(Boolean).join(' · ')
  heading.append(title, meta)
  root.append(heading)
  if (monitoring.length === 0) {
    const empty = document.createElement('p')
    empty.textContent = t('station.phaseEmpty')
    root.append(empty)
    return root
  }
  for (const row of monitoring.slice(0, 12)) {
    const item = document.createElement('article')
    const label = document.createElement('span')
    label.textContent = `${row.campaign} · ${row.label}`
    const value = document.createElement('b')
    value.textContent = numberText(row.value, row.unit)
    item.append(label, value)
    root.append(item)
  }
  if (monitoring.length > 12) {
    const note = document.createElement('small')
    note.textContent = t('station.more', { count: monitoring.length - 12 })
    root.append(note)
  }
  return root
}

const TIANDITU_TOKEN_STORAGE_KEY = 'pisces.ecology.tianditu-token'

/**
 * Basemap the layer tree arms on entry. Imagery carries the reef, seagrass and
 * boundary edges an assessor reads directly, so it wins over the street tiles.
 */
const DEFAULT_BASEMAP_ID = 'imagery'

function savedTiandituToken(): string {
  try {
    const persisted = localStorage.getItem(TIANDITU_TOKEN_STORAGE_KEY)
    if (persisted !== null && persisted !== '') return persisted
    const legacy = sessionStorage.getItem(TIANDITU_TOKEN_STORAGE_KEY) ?? ''
    if (legacy !== '') {
      localStorage.setItem(TIANDITU_TOKEN_STORAGE_KEY, legacy)
      sessionStorage.removeItem(TIANDITU_TOKEN_STORAGE_KEY)
    }
    return legacy
  } catch {
    return ''
  }
}

function SpatialMap({ snapshot, phase, t }: { snapshot: EcologySnapshot; phase: EcologyPhaseId; t: Translate }): ReactNode {
  const container = useRef<HTMLDivElement | null>(null)
  const [token, setToken] = useState(savedTiandituToken)
  const [draft, setDraft] = useState(token)
  const stations = useMemo(() => snapshot.stations.filter((station): station is EcologyStation & { lon: number; lat: number } =>
    station.lon !== null && station.lat !== null), [snapshot.stations])

  useEffect(() => {
    if (container.current === null) return
    const map = L.map(container.current, { zoomControl: true, attributionControl: true })
    map.attributionControl.setPrefix(false)
    // Leaflet's SVG renderer needs a projected view before GeoJSON paths are attached.
    map.setView([22.6, 114.1], 8)
    const baseLayers: Array<{ id: string; label: string; layer: L.Layer }> = []
    if (token !== '') {
      const encoded = encodeURIComponent(token)
      const vector = L.layerGroup([
        L.tileLayer(`https://t{s}.tianditu.gov.cn/DataServer?T=vec_w&x={x}&y={y}&l={z}&tk=${encoded}`, {
          subdomains: ['0', '1', '2', '3', '4', '5', '6', '7'], maxZoom: 18, attribution: '天地图',
        }),
        L.tileLayer(`https://t{s}.tianditu.gov.cn/DataServer?T=cva_w&x={x}&y={y}&l={z}&tk=${encoded}`, {
          subdomains: ['0', '1', '2', '3', '4', '5', '6', '7'], maxZoom: 18,
        }),
      ])
      const imagery = L.layerGroup([
        L.tileLayer(`https://t{s}.tianditu.gov.cn/DataServer?T=img_w&x={x}&y={y}&l={z}&tk=${encoded}`, {
          subdomains: ['0', '1', '2', '3', '4', '5', '6', '7'], maxZoom: 18, attribution: '天地图',
        }),
        L.tileLayer(`https://t{s}.tianditu.gov.cn/DataServer?T=cia_w&x={x}&y={y}&l={z}&tk=${encoded}`, {
          subdomains: ['0', '1', '2', '3', '4', '5', '6', '7'], maxZoom: 18,
        }),
      ])
      baseLayers.push(
        { id: 'vector', label: t('map.layer.vector'), layer: vector },
        { id: 'imagery', label: t('map.layer.imagery'), layer: imagery },
      )
    }
    // One default drives both the mounted tiles and the checked radio below.
    const defaultBase = baseLayers.find(item => item.id === DEFAULT_BASEMAP_ID)?.layer
    defaultBase?.addTo(map)

    const bounds = L.latLngBounds([])
    const boundaryGroup = L.layerGroup().addTo(map)
    const stationGroups = {
      restore: L.layerGroup().addTo(map),
      control: L.layerGroup().addTo(map),
      reference: L.layerGroup().addTo(map),
    }
    if (snapshot.boundaryGeojson !== null) {
      try {
        const boundary = L.geoJSON(JSON.parse(snapshot.boundaryGeojson) as GeoJSON.GeoJsonObject, {
          style: { color: '#087b74', weight: 2, opacity: .9, fillColor: '#26a69a', fillOpacity: .08, dashArray: '5 4' },
        }).addTo(boundaryGroup)
        const boundaryBounds = boundary.getBounds()
        if (boundaryBounds.isValid()) bounds.extend(boundaryBounds)
      } catch { /* An invalid optional boundary must not hide station evidence. */ }
    }
    for (const station of stations) {
      const tone = stationTone(station)
      const color = tone === 'control' ? '#df8b36' : tone === 'reference' ? '#4f8fb7' : '#087b74'
      const rows = snapshot.monitoring.filter(row => row.station === station.code && row.phase === phase)
      L.circleMarker([station.lat, station.lon], {
        radius: 7, color: '#ffffff', weight: 2, fillColor: color, fillOpacity: .95,
      }).bindTooltip(station.code, { direction: 'top', offset: [0, -7] })
        .bindPopup(popupContent(station, rows, t), { maxWidth: 360, minWidth: 260, className: css.leafletPopup })
        .addTo(stationGroups[tone])
      bounds.extend([station.lat, station.lon])
    }
    const overlayLayers = [
      { label: t('map.layer.boundary'), layer: boundaryGroup },
      { label: t('map.legend.restore'), layer: stationGroups.restore },
      { label: t('map.legend.control'), layer: stationGroups.control },
      { label: t('map.legend.reference'), layer: stationGroups.reference },
    ]
    class LayerTreeControl extends L.Control {
      override onAdd(): HTMLElement {
        const root = document.createElement('section')
        root.className = css.layerTreeControl ?? ''
        root.dataset.collapsed = 'false'
        const toggle = document.createElement('button')
        toggle.type = 'button'
        toggle.className = css.layerTreeToggle ?? ''
        toggle.title = t('map.layersCollapse')
        toggle.setAttribute('aria-expanded', 'true')
        toggle.textContent = '⌃'
        const body = document.createElement('div')
        body.className = css.layerTreeBody ?? ''
        const heading = document.createElement('strong')
        heading.textContent = t('map.layers')
        body.append(heading)
        let activeBase = defaultBase
        for (const item of baseLayers) {
          const label = document.createElement('label')
          const input = document.createElement('input')
          input.type = 'radio'
          input.name = `pisces-ecology-basemap-${L.Util.stamp(map)}`
          input.checked = item.layer === activeBase
          input.addEventListener('change', () => {
            if (!input.checked) return
            if (activeBase !== undefined && map.hasLayer(activeBase)) map.removeLayer(activeBase)
            item.layer.addTo(map)
            activeBase = item.layer
          })
          label.append(input, document.createTextNode(item.label))
          body.append(label)
        }
        for (const item of overlayLayers) {
          const label = document.createElement('label')
          const input = document.createElement('input')
          input.type = 'checkbox'
          input.checked = true
          input.addEventListener('change', () => {
            if (input.checked) item.layer.addTo(map)
            else map.removeLayer(item.layer)
          })
          label.append(input, document.createTextNode(item.label))
          body.append(label)
        }
        toggle.addEventListener('click', () => {
          const collapsed = root.dataset.collapsed !== 'true'
          root.dataset.collapsed = String(collapsed)
          toggle.textContent = collapsed ? '⌄' : '⌃'
          toggle.title = collapsed ? t('map.layersExpand') : t('map.layersCollapse')
          toggle.setAttribute('aria-expanded', String(!collapsed))
        })
        L.DomEvent.disableClickPropagation(root)
        L.DomEvent.disableScrollPropagation(root)
        root.append(toggle, body)
        return root
      }
    }
    new LayerTreeControl({ position: 'topleft' }).addTo(map)
    L.control.scale({ position: 'bottomleft', metric: true, imperial: false, maxWidth: 140 }).addTo(map)
    class NorthControl extends L.Control {
      override onAdd(): HTMLElement {
        const root = document.createElement('div')
        root.className = css.northControl ?? ''
        const letter = document.createElement('b')
        letter.textContent = 'N'
        const arrow = document.createElement('i')
        root.append(letter, arrow)
        root.title = t('map.north')
        return root
      }
    }
    new NorthControl({ position: 'topright' }).addTo(map)
    if (bounds.isValid()) map.fitBounds(bounds.pad(.16), { maxZoom: 15 })
    window.setTimeout(() => { map.invalidateSize() }, 0)
    return () => { map.remove() }
  }, [phase, snapshot, stations, t, token])

  const applyToken = (): void => {
    const next = draft.trim()
    if (next === '') return
    localStorage.setItem(TIANDITU_TOKEN_STORAGE_KEY, next)
    sessionStorage.removeItem(TIANDITU_TOKEN_STORAGE_KEY)
    setToken(next)
  }

  return <section className={css.mapPanel}>
    <div className={css.sectionHeading}>
      <span>{t('section.map')}</span><small>{t('map.stationCount', { count: stations.length, total: snapshot.stations.length })}</small>
    </div>
    <div className={css.mapWrap}>
      <div ref={container} className={css.leafletMap} />
      {token === '' && <details className={css.mapTokenSettings}>
        <summary>{t('map.tokenTitle')}</summary>
        <div><input type="password" value={draft} onChange={(event) => { setDraft(event.target.value) }} placeholder={t('map.tokenPlaceholder')} />
          <Button size="sm" variant="primary" disabled={draft.trim() === ''} onClick={applyToken}>{t('map.load')}</Button></div>
      </details>}
      {stations.length === 0 && <div className={css.mapEmpty}>{t('map.noCoordinates')}</div>}
    </div>
    <div className={css.mapLegend}>
      {(['restore', 'control', 'reference'] as const).map(tone =>
        <span key={tone}><i data-tone={tone} />{t(`map.legend.${tone}` as PiscesEcologyKey)}</span>)}
      <em>{t('map.popupHint')}</em>
    </div>
  </section>
}

function Metric({ value, label }: { value: number; label: string }): ReactNode {
  return <div className={css.metric}><strong>{value.toLocaleString()}</strong><span>{label}</span></div>
}

/**
 * Keep the full rule id, label, value and verdict readable in a narrow pane;
 * a refusal reason adds its own wrapped note.
 */
function ResultRow({ result, t }: { result: EcologyResult; t: Translate }): ReactNode {
  const status = result.status.toLowerCase()
  const note = result.reason === null || result.reason === '' ? null : result.reason
  const badge = result.grade ?? (status === 'partial' || status === 'refused' || status === 'gap'
    ? t(`results.${status}`)
    : null)
  return <article className={css.resultRow} data-status={status}
    title={[result.label, note, ...result.warnings].filter(Boolean).join(' · ')}>
    <span className={css.resultCode}>{result.id}</span>
    <strong>{result.label}</strong>
    <b className={css.resultValue}>{numberText(result.value, result.unit)}</b>
    {badge !== null && <em className={css.resultGrade} data-tone={result.grade === null ? 'warn' : 'ok'}>{badge}</em>}
    {note !== null && <p className={css.resultNote}>{note}</p>}
  </article>
}

function PiscesMark({ className }: { className?: string | undefined }): ReactNode {
  return <svg className={className} viewBox="0 0 34 34" aria-hidden="true"><PiscesMarkShape /></svg>
}

/** Render staged material, the geographic field table, embedded agent, and deterministic results ledger. */
export function EcologyWorkbench({
  loadSnapshot, chooseProject, createProject, configureAssessment, importPhase, previewAsset, readStatus,
  loadAssessmentForm, saveAssessmentForm, loadAgentHistory, sendPrompt, t,
}: EcologyWorkbenchProps): ReactNode {
  const [snapshot, setSnapshot] = useState<EcologySnapshot | null>(null)
  const [status, setStatus] = useState<EcologyPluginStatus | null>(null)
  const [phase, setPhase] = useState<EcologyPhaseId>('baseline')
  const [busy, setBusy] = useState<'load' | 'pick' | 'create' | 'configure' | 'import' | 'run' | null>('load')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [projectName, setProjectName] = useState('')
  const [projectId, setProjectId] = useState('')
  const [assessment, setAssessment] = useState<EcologyAssessmentSelection>({ version: 1, ecosystems: [], composite: false })
  const [editingAssessment, setEditingAssessment] = useState(false)
  const [agentSessionId, setAgentSessionId] = useState<SessionId | undefined>()
  const [agentState, setAgentState] = useState<'idle' | 'running' | 'complete' | 'input-required'>('idle')
  const [messages, setMessages] = useState<readonly EcologyChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [centerView, setCenterView] = useState<'map' | 'preview' | 'input'>('map')
  const [preview, setPreview] = useState<EcologyAssetPreview | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [inputForm, setInputForm] = useState<EcologyAssessmentForm | null>(null)
  const [inputBusy, setInputBusy] = useState(false)
  const [pendingImport, setPendingImport] = useState<EcologyPhaseId | null>(null)
  const chatLog = useRef<HTMLDivElement | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    setBusy('load'); setError(null)
    try {
      const nextStatus = await readStatus()
      setStatus(nextStatus)
      setSnapshot(nextStatus.projectRoot === null ? null : await loadSnapshot())
    } catch (cause: unknown) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(null) }
  }, [loadSnapshot, readStatus])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    if (status?.mcpState !== 'connecting') return
    let cancelled = false
    const timer = setTimeout(() => {
      void readStatus().then((next) => {
        if (!cancelled) setStatus(next)
      }).catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      })
    }, 1_000)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [readStatus, status])

  useEffect(() => {
    const projectRoot = snapshot?.project.root
    if (projectRoot === undefined) return
    let cancelled = false
    setAgentState('idle')
    setMessages([])
    const saved = localStorage.getItem(`pisces.ecology.agent-session:${projectRoot}`)
    if (saved === null || saved === '') {
      setAgentSessionId(undefined)
      return
    }
    const sessionId = saved as SessionId
    setAgentSessionId(sessionId)
    void loadAgentHistory(sessionId).then((history) => {
      if (!cancelled) setMessages(history)
    }).catch(() => {
      if (!cancelled) {
        localStorage.removeItem(`pisces.ecology.agent-session:${projectRoot}`)
        setAgentSessionId(undefined)
      }
    })
    return () => { cancelled = true }
  }, [loadAgentHistory, snapshot?.project.root])

  useEffect(() => {
    const node = chatLog.current
    if (node !== null) node.scrollTop = node.scrollHeight
  }, [agentState, messages])

  const resetAgent = (): void => {
    setAgentState('idle'); setDraft('')
    setPreview(null); setCenterView('map'); setInputForm(null)
  }

  const pick = async (): Promise<void> => {
    setBusy('pick'); setError(null)
    try {
      const next = await chooseProject()
      if (next !== null) { setSnapshot(next); setStatus(await readStatus()); resetAgent() }
    } catch (cause: unknown) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(null) }
  }

  const create = async (): Promise<void> => {
    if (projectName.trim() === '' || assessment.ecosystems.length === 0 && !assessment.composite) return
    setBusy('create'); setError(null)
    try {
      const next = await createProject(projectName.trim(), projectId.trim(), assessment)
      if (next !== null) { setSnapshot(next); setStatus(await readStatus()); resetAgent() }
    } catch (cause: unknown) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(null) }
  }

  const saveAssessment = async (): Promise<void> => {
    setBusy('configure'); setError(null)
    try {
      const next = await configureAssessment(assessment)
      setSnapshot(next); setEditingAssessment(false); setNotice(t('assessment.saved')); setInputForm(null)
    } catch (cause: unknown) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(null) }
  }

  const importData = async (target: EcologyPhaseId, replaceExisting: boolean): Promise<void> => {
    setPendingImport(null)
    setBusy('import'); setError(null); setNotice(null)
    try {
      const result = await importPhase(target, replaceExisting)
      if (result !== null) {
        setSnapshot(result.snapshot); setPhase(target)
        setCenterView('map')
        setNotice(replaceExisting
          ? t('import.replaced', { count: result.filesCopied, removed: result.replacedFiles })
          : t('import.complete', { count: result.filesCopied, renamed: result.renamedConflicts }))
      }
    } catch (cause: unknown) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(null) }
  }

  const openPreview = async (asset: Pick<EcologyPhaseAsset, 'path'>): Promise<void> => {
    setCenterView('preview'); setPreviewBusy(true); setError(null)
    try { setPreview(await previewAsset(asset.path)) }
    catch (cause: unknown) { setPreview(null); setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setPreviewBusy(false) }
  }

  const openInput = async (): Promise<void> => {
    setCenterView('input'); setInputBusy(true); setError(null)
    try { setInputForm(await loadAssessmentForm()) }
    catch (cause: unknown) { setInputForm(null); setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setInputBusy(false) }
  }

  const reloadInput = async (): Promise<void> => {
    setInputBusy(true); setError(null)
    try { setInputForm(await loadAssessmentForm()) }
    catch (cause: unknown) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setInputBusy(false) }
  }

  const saveInput = async (system: string, values: Record<string, EcologyAssessmentFieldValue>): Promise<void> => {
    setInputBusy(true); setError(null); setNotice(null)
    try {
      setInputForm(await saveAssessmentForm(system, values))
      setNotice(t('form.saved'))
      setSnapshot(await loadSnapshot())
    } catch (cause: unknown) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setInputBusy(false) }
  }

  const runText = async (text: string): Promise<void> => {
    const trimmed = text.trim()
    const projectRoot = snapshot?.project.root
    if (trimmed === '' || busy === 'run' || projectRoot === undefined) return
    setMessages(current => [...current, { id: `user-${Date.now()}`, role: 'user', text: trimmed }])
    setBusy('run'); setError(null); setNotice(null); setAgentState('running'); setDraft('')
    try {
      const nextSession = await sendPrompt(trimmed, (update) => {
        setAgentState(update.state)
        if (update.sessionId !== undefined) {
          setAgentSessionId(update.sessionId)
          localStorage.setItem(`pisces.ecology.agent-session:${projectRoot}`, String(update.sessionId))
        }
        if (update.messages !== undefined) {
          setMessages(update.messages)
          return
        }
        const text = update.text
        if (text === undefined || text.trim() === '') return
        const id = `assistant-${update.sequence ?? Date.now()}`
        setMessages(current => current.some(message => message.id === id)
          ? current.map(message => message.id === id ? { ...message, text } : message)
          : [...current, { id, role: 'assistant', text }])
      }, agentSessionId)
      setAgentSessionId(nextSession)
      localStorage.setItem(`pisces.ecology.agent-session:${projectRoot}`, String(nextSession))
    } catch (cause: unknown) {
      setAgentState('idle'); setError(cause instanceof Error ? cause.message : t('run.failed'))
    } finally { setBusy(null) }
  }

  const submitChat = (event: FormEvent): void => { event.preventDefault(); void runText(draft) }

  if (busy === 'load' && snapshot === null && error === null) {
    return <div className={css.centerState}><PiscesMark className={css.loadingMark} /><span>{t('loading')}</span></div>
  }
  if (snapshot === null) {
    return <div className={css.centerState}>
      <h2>{error === null ? t('empty.title') : t('error.title')}</h2><p>{error ?? t('empty.body')}</p>
      <div className={css.projectCreator}>
        <label><span>{t('project.name')}</span><input value={projectName} onChange={(event) => { setProjectName(event.target.value) }} placeholder={t('project.namePlaceholder')} /></label>
        <label><span>{t('project.id')}</span><input value={projectId} onChange={(event) => { setProjectId(event.target.value) }} placeholder={t('project.idPlaceholder')} /></label>
        <AssessmentChoices value={assessment} onChange={setAssessment} disabled={busy !== null} t={t} />
        <div><Button variant="primary" icon={<IconPlusOutlineRegular />} disabled={busy !== null || projectName.trim() === '' || assessment.ecosystems.length === 0 && !assessment.composite} onClick={() => { void create() }}>{t('action.createProject')}</Button>
          <Button variant="outline" icon={<IconFolderOpenOutlineRegular />} disabled={busy !== null} onClick={() => { void pick() }}>{t('action.openProject')}</Button>
          {status?.projectRoot != null && <Button disabled={busy !== null} onClick={() => { void refresh() }}>{t('assessment.cancel')}</Button>}</div>
        <small>{t('project.createHint')}</small>
      </div>
    </div>
  }

  const selectedPhase = snapshot.phases.find(item => item.id === phase)
  const phaseAssets = selectedPhase?.assets ?? []
  const phaseReports = snapshot.reports.filter(report => report.phase === phase)
  const stateKey = `agent.${agentState}` as PiscesEcologyKey

  return <main className={css.root}>
    <header className={css.header}>
      <div className={css.identity}><div><h1>{t('title')}</h1><p>{snapshot.project.id} · {t('subtitle')}</p></div></div>
      <div className={css.headerActions}>
        <Button size="sm" icon={<IconPlusOutlineRegular />} onClick={() => { setProjectName(''); setProjectId(''); setAssessment({ version: 1, ecosystems: [], composite: false }); setEditingAssessment(false); setSnapshot(null); setError(null) }} disabled={busy !== null}>{t('action.createProject')}</Button>
        <Button size="sm" onClick={() => { setAssessment(snapshot.project.assessment ?? { version: 1, ecosystems: [], composite: false }); setEditingAssessment(true) }} disabled={busy !== null}>{t('assessment.edit')}</Button>
        <span className={css.mcpStatus}><StateDot state={status?.mcpState === 'connected' ? 'done' : 'idle'} />{t('status.mcp', { state: status?.mcpState ?? '—' })}</span>
        <Button size="sm" icon={<IconFolderOpenOutlineRegular />} onClick={() => { void pick() }} disabled={busy !== null}>{t('action.changeProject')}</Button>
        <Button size="sm" icon={<IconRefreshOutlineRegular />} onClick={() => { void refresh() }} disabled={busy !== null}>{t('action.refresh')}</Button>
      </div>
    </header>
    <section className={css.assessmentBar}>
      {editingAssessment ? <>
        <AssessmentChoices value={assessment} onChange={setAssessment} disabled={busy !== null} t={t} />
        <div className={css.assessmentActions}>
          <Button variant="primary" size="sm" disabled={busy !== null || assessment.ecosystems.length === 0 && !assessment.composite} onClick={() => { void saveAssessment() }}>{t('assessment.save')}</Button>
          <Button size="sm" disabled={busy !== null} onClick={() => { setEditingAssessment(false) }}>{t('assessment.cancel')}</Button>
        </div>
      </> : <span>{snapshot.project.assessment == null ? t('assessment.legacy') : [...snapshot.project.assessment.ecosystems.map(system => t(`assessment.${system}`)), ...(snapshot.project.assessment.composite ? [t('assessment.composite')] : [])].join(' · ')}</span>}
    </section>
    <section className={css.metrics} aria-label={t('title')}>
      <Metric value={snapshot.project.campaigns} label={t('project.campaigns')} /><Metric value={snapshot.project.stations} label={t('project.stations')} />
      <Metric value={snapshot.project.reports} label={t('project.reports')} /><Metric value={snapshot.project.observations} label={t('project.observations')} />
    </section>

    <div className={css.workbench}>
      <aside className={css.materials}>
        <div className={css.sectionHeading}><span>{t('section.materials')}</span><small>{snapshot.generatedAt.slice(0, 10)}</small></div>
        <nav className={css.phaseList}>
          {snapshot.phases.map(item => <div className={css.phaseRow} key={item.id}>
            <button className={css.phaseSelect} data-active={phase === item.id} onClick={() => { setPhase(item.id); setCenterView('map') }}><span>{t(phaseKey(item.id))}</span><small>{t('phase.files', { count: item.files })}</small></button>
            <button className={css.importButton} aria-label={t('action.importPhase', { phase: t(phaseKey(item.id)) })} title={t('action.importPhase', { phase: t(phaseKey(item.id)) })}
              disabled={busy !== null} onClick={() => { setPhase(item.id); setPendingImport(item.id) }}>
              <IconUploadOutlineRegular /></button>
          </div>)}
        </nav>
        {(notice !== null || error !== null) && <div className={error === null ? css.notice : css.error}>
          {error === null ? <IconCheckCircleOutlineRegular /> : <IconWarningTriangleOutlineRegular />}{error ?? notice}
        </div>}
        <div className={css.assetList}>
          <h3>{t('section.files')}</h3>
          {phaseAssets.length === 0 && <p className={css.muted}>{t('files.none')}</p>}
          {phaseAssets.slice(0, 80).map(asset => <button className={css.assetButton} key={asset.path} title={asset.path}
            onClick={() => { void openPreview(asset) }}>
            <i>{asset.extension.slice(0, 5).toUpperCase()}</i><div><strong>{asset.name}</strong><span>{asset.path}</span></div>
            <small>{fileSize(asset.sizeBytes)}</small>
          </button>)}
        </div>
        <div className={css.reportList}>
          <h3>{t('section.reports')}</h3>
          {phaseReports.length === 0 && <p className={css.muted}>{t('report.none')}</p>}
          {phaseReports.slice(0, 20).map(report => <button className={css.reportButton} key={`${report.file}:${report.sheet}`} onClick={() => { void openPreview({ path: report.file }) }}><strong>{report.title}</strong><span>{report.campaign || '—'} · {report.sheet}</span><small>{t('report.indicators', { count: report.indicators.length })}</small></button>)}
        </div>
      </aside>

      <section className={css.fieldDesk}>
        <section className={css.centerSurface}>
          <nav className={css.centerTabs} aria-label={t('center.views')}>
            <button data-active={centerView === 'map'} onClick={() => { setCenterView('map') }}>{t('center.map')}</button>
            <button data-active={centerView === 'preview'} disabled={preview === null && !previewBusy} onClick={() => { setCenterView('preview') }}>{t('center.preview')}</button>
            <button data-active={centerView === 'input'} disabled={busy !== null}
              onClick={() => { if (inputForm === null) void openInput(); else setCenterView('input') }}>{t('center.input')}</button>
          </nav>
          <div className={css.centerContent}>
            {centerView === 'map' && <SpatialMap snapshot={snapshot} phase={phase} t={t} />}
            {centerView === 'preview' && <FilePreview preview={preview} loading={previewBusy} t={t} />}
            {centerView === 'input' && (inputForm !== null
              ? <AssessmentFormPanel form={inputForm} busy={inputBusy} t={t}
                onSave={(system, values) => { void saveInput(system, values) }} onReload={() => { void reloadInput() }} />
              : <div className={css.centerState}><span>{inputBusy ? t('form.loading') : t('form.empty')}</span></div>)}
          </div>
        </section>
        <section className={css.agentPanel}>
          <div className={css.agentHeader}>
            <div><strong>{t('section.agent')}</strong><span><StateDot state={agentState === 'running' ? 'ongoing' : agentState === 'complete' ? 'done' : 'idle'} />{t(stateKey)}</span></div>
            <div><Button size="sm" variant="primary" disabled={busy === 'run'} onClick={() => { void runText(t('run.fullPrompt')) }}>{t('action.fullAssessment')}</Button>
              <Button size="sm" variant="outline" disabled={busy === 'run'} onClick={() => { void runText(t('run.qcPrompt')) }}>{t('action.qualityCheck')}</Button>
              <Button size="sm" variant="outline" disabled={busy === 'run'} onClick={() => { void runText(t('run.reportPrompt')) }}>{t('action.buildReport')}</Button></div>
          </div>
          <div ref={chatLog} className={css.chatLog}>
            {messages.length === 0 && <div className={css.chatEmpty}><strong>{t('agent.emptyTitle')}</strong><p>{t('agent.emptyBody')}</p></div>}
            {messages.map(message => <article key={message.id} data-role={message.role}><span>{message.role === 'user' ? t('agent.you') : message.role === 'assistant' ? t('agent.name') : t('agent.activity')}</span><p>{message.text}</p></article>)}
            {agentState === 'running' && <div className={css.agentWorking}><i />{t('agent.running')}</div>}
          </div>
          <form className={css.chatInput} onSubmit={submitChat}><textarea rows={2} value={draft} onChange={(event) => { setDraft(event.target.value) }} placeholder={t('agent.placeholder')} />
            <Button type="submit" variant="primary" disabled={draft.trim() === '' || busy === 'run'}>{t('agent.send')}</Button></form>
        </section>
      </section>

      <aside className={css.resultsPane}>
        <div className={css.sectionHeading}><span>{t('section.results')}</span><b data-blocking={snapshot.qc.blocking}>{snapshot.qc.blocking ? t('status.blocked') : t('status.ready')}</b></div>
        <div className={css.resultExplanation}><strong>{t('results.precomputed')}</strong><p>{t('results.precomputedBody')}</p></div>
        <div className={css.qcStrip}>{t('qc.summary', { error: snapshot.qc.error, warn: snapshot.qc.warn, info: snapshot.qc.info })}</div>
        <div className={css.resultList}>
          {snapshot.results.length === 0 && snapshot.gaps.length === 0 && <p className={css.muted}>{t('results.none')}</p>}
          {snapshot.results.map(result => <ResultRow key={result.id} result={result} t={t} />)}
        </div>
        {snapshot.gaps.length > 0 && <div className={css.gapList}>
          <div className={css.gapHeading}><span>{t('results.gap')}</span><small>{snapshot.gaps.length}</small></div>
          {snapshot.gaps.map((gap, index) => <article className={css.gapItem} key={`${gap.item}:${index}`} title={gap.suggestion}>
            <strong>{gap.item}</strong>
            <p>{gap.effect || gap.suggestion}</p>
          </article>)}
        </div>}
      </aside>
    </div>
    {pendingImport !== null && <div className={css.modalBackdrop} role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setPendingImport(null)
    }}>
      <section className={css.importDialog} role="dialog" aria-modal="true" aria-labelledby="ecology-import-title">
        <h2 id="ecology-import-title">{t('import.title', { phase: t(phaseKey(pendingImport)) })}</h2>
        <p>{t('import.body', { count: snapshot.phases.find(item => item.id === pendingImport)?.files ?? 0 })}</p>
        <div className={css.importChoices}>
          <button onClick={() => { setPendingImport(null) }}>{t('import.cancel')}</button>
          <button onClick={() => { void importData(pendingImport, false) }}>{t('import.append')}</button>
          <button data-danger onClick={() => { void importData(pendingImport, true) }}>{t('import.replace')}</button>
        </div>
      </section>
    </div>}
  </main>
}
