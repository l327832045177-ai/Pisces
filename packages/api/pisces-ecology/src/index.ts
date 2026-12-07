/** Pisces ecology Host service and generated Remote owner. */

import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
  realpathSync,
} from 'node:fs'
import { basename, dirname, extname, isAbsolute, parse, relative, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import type {} from '@deepseek-ai/dsh-subprocess'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import type {
  EcologyAssessmentFieldValue, EcologyAssessmentForm, EcologyAssessmentSelection, EcologyAssetPreview, EcologyPhaseId,
  EcologyPhaseImportResult, EcologyPluginStatus, EcologySnapshot,
} from './types.ts'
import { assessmentSelectionSchema } from './assessment-selection.ts'

export type * from './types.ts'

const phaseId = z.enum(['common', 'baseline', 'restoration', 'post', 'tracking', 'spatial', 'standards', 'artifacts'])
const phaseDirectories: Readonly<Record<EcologyPhaseId, readonly string[]>> = {
  common: ['01_项目输入', '00_项目公共资料'],
  baseline: ['01_项目输入', 'T0_本底调查'],
  restoration: ['01_项目输入', 'T1_修复过程'],
  post: ['01_项目输入', 'T2_修复后评估'],
  tracking: ['01_项目输入', 'T3_长期跟踪'],
  spatial: ['01_项目输入', '空间资料'],
  standards: ['03_标准规范'],
  artifacts: ['04_评估产物'],
}
const phaseLabels: Readonly<Record<EcologyPhaseId, string>> = {
  common: '项目公共资料',
  baseline: '本底调查',
  restoration: '修复实施与过程监测',
  post: '修复后评估',
  tracking: '长期跟踪监测',
  spatial: '遥感与空间资料',
  standards: '标准规范',
  artifacts: '评估产物',
}
const campaignPhases = new Set<EcologyPhaseId>(['baseline', 'restoration', 'post', 'tracking'])
const campaignPrefixes: Partial<Record<EcologyPhaseId, string>> = { baseline: 'T0', restoration: 'T1', post: 'T2', tracking: 'T3' }
const imageryExtensions = new Set(['.tif', '.tiff', '.img', '.jp2', '.jpg', '.jpeg', '.png', '.webp', '.geojson', '.shp', '.gpkg'])
const imagePreviewMime: Readonly<Record<string, string>> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
}
const textPreviewMime: Readonly<Record<string, string>> = {
  '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json', '.geojson': 'application/geo+json',
  '.yaml': 'text/yaml', '.yml': 'text/yaml', '.xml': 'application/xml', '.html': 'text/html', '.htm': 'text/html',
}

function emptyProjectSnapshot(root: string, projectId: string, cause: unknown, assessment: EcologyAssessmentSelection): EcologySnapshot {
  const generatedAt = new Date().toISOString()
  const message = cause instanceof Error ? cause.message : String(cause)
  return {
    generatedAt,
    project: { id: projectId, root, campaigns: 0, stations: 0, reports: 0, observations: 0, assessment },
    phases: Object.entries(phaseDirectories).map(([id]) => ({
      id: id as EcologyPhaseId,
      label: phaseLabels[id as EcologyPhaseId],
      campaigns: [],
      files: 0,
      assets: [],
    })),
    campaigns: [],
    stations: [],
    reports: [],
    monitoring: [],
    qc: { total: 1, error: 0, warn: 1, info: 0, blocking: false },
    issues: [{
      code: 'INITIAL_SNAPSHOT_PENDING',
      severity: 'warn',
      message: `项目目录已创建，首次资料快照暂未生成：${message}`,
      where: root,
      affected: [],
      suggestion: '可先导入资料；修复运行环境后点击“刷新资料”重新生成快照。',
    }],
    results: [],
    gaps: [],
    boundaryGeojson: null,
  }
}
const snapshotSchema = z.object({
  generatedAt: z.string(),
  project: z.object({
    id: z.string(),
    root: z.string(),
    campaigns: z.number().int(),
    stations: z.number().int(),
    reports: z.number().int(),
    observations: z.number().int(),
    assessment: assessmentSelectionSchema.nullable().default(null),
  }),
  phases: z.array(z.object({
    id: phaseId,
    label: z.string(),
    campaigns: z.array(z.string()),
    files: z.number().int(),
    assets: z.array(z.object({ name: z.string(), path: z.string(), extension: z.string(), sizeBytes: z.number().int() })),
  })),
  campaigns: z.array(z.object({
    code: z.string(),
    date: z.string(),
    stage: z.string(),
    phase: phaseId,
    datum: z.string(),
    replicates: z.array(z.string()),
  })),
  stations: z.array(z.object({
    code: z.string(),
    unit: z.string(),
    zone: z.string(),
    section: z.string(),
    quadrant: z.string(),
    lon: z.number().nullable(),
    lat: z.number().nullable(),
    areaM2: z.number().nullable(),
    note: z.string(),
  })),
  reports: z.array(z.object({
    file: z.string(), title: z.string(), standardId: z.number().int(), campaign: z.string(), phase: phaseId,
    sheet: z.string(), sha256: z.string(), headerValues: z.record(z.string(), z.string()),
    indicators: z.array(z.object({ code: z.string(), label: z.string(), unit: z.string() })),
  })),
  monitoring: z.array(z.object({
    station: z.string(), campaign: z.string(), phase: phaseId, indicator: z.string(), label: z.string(), unit: z.string(),
    value: z.number().nullable(), observations: z.number().int(), qualified: z.number().int(),
    evidence: z.array(z.object({ file: z.string(), sheet: z.string(), cells: z.array(z.string()) })),
  })),
  qc: z.object({ total: z.number().int(), error: z.number().int(), warn: z.number().int(), info: z.number().int(), blocking: z.boolean() }),
  issues: z.array(z.object({ code: z.string(), severity: z.enum(['info', 'warn', 'error']), message: z.string(), where: z.string(), affected: z.array(z.string()), suggestion: z.string() })),
  results: z.array(z.object({
    id: z.string(),
    indicator: z.string(),
    label: z.string(),
    value: z.number().nullable(),
    unit: z.string(),
    status: z.string(),
    grade: z.string().nullable(),
    reason: z.string().nullable(),
    warnings: z.array(z.string()),
    evidenceCount: z.number().int(),
  })),
  gaps: z.array(z.object({ item: z.string(), blocks: z.string(), effect: z.string(), owner: z.string(), suggestion: z.string() })),
  boundaryGeojson: z.string().nullable(),
})

const assessmentIssueSchema = z.object({
  path: z.string(),
  severity: z.enum(['info', 'warn', 'error']),
  message: z.string(),
})
const assessmentFieldValueSchema = z.union([
  z.string(), z.number(), z.boolean(), z.null(),
  z.array(z.string()), z.array(z.number()),
  z.array(z.object({
    file: z.string(),
    sheet: z.string().optional(),
    cells: z.array(z.string()).optional(),
    location: z.string().optional(),
  })),
])
const assessmentFieldSchema = z.object({
  path: z.string(),
  kind: z.enum(['boolean', 'text', 'number', 'numberList', 'choice', 'multi', 'evidence', 'json']),
  label: z.string(),
  value: assessmentFieldValueSchema,
  unit: z.string(),
  hint: z.string(),
  choices: z.array(z.string()).nullable(),
  required: z.boolean(),
})
const assessmentFormSchema = z.object({
  path: z.string(),
  exists: z.boolean(),
  issues: z.array(assessmentIssueSchema),
  systems: z.array(z.object({
    key: z.string(),
    label: z.string(),
    standard: z.string(),
    sections: z.array(z.object({
      id: z.string(),
      title: z.string(),
      summary: z.string(),
      fields: z.array(assessmentFieldSchema),
    })),
    issues: z.array(assessmentIssueSchema),
  })),
})

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Project-bound ecology Remote and MCP lifecycle owner. */
    piscesEcology: PiscesEcologyService
  }
}

/** Deployment configuration for the Pisces ecology plugin. */
export interface Config {
  readonly ecoagentRoot?: string
  readonly pythonCommand?: string
  readonly defaultProjectRoot?: string
  readonly actor?: 'analyst' | 'reporter'
  readonly snapshotMaxBytes?: number
  readonly snapshotStderrMaxBytes?: number
  readonly processGraceMs?: number
  readonly mcpStartupTimeoutMs?: number
  readonly mcpToolCallTimeoutMs?: number
  readonly previewMaxBytes?: number
}

/** Validate and default deployment-specific paths and process budgets. */
export const Config: s<Config> = s.object({
  ecoagentRoot: s.string().default(''),
  pythonCommand: s.string().default('python'),
  defaultProjectRoot: s.string().default(''),
  actor: s.union(['analyst', 'reporter'] as const).default('analyst'),
  snapshotMaxBytes: s.natural().min(65536).default(16 * 1024 * 1024),
  snapshotStderrMaxBytes: s.natural().min(4096).default(256 * 1024),
  processGraceMs: s.natural().min(1).default(3000),
  mcpStartupTimeoutMs: s.natural().min(1000).default(30_000),
  mcpToolCallTimeoutMs: s.natural().min(1000).default(120_000),
  previewMaxBytes: s.natural().min(1024 * 1024).default(12 * 1024 * 1024),
})

const moduleDirectory = dirname(fileURLToPath(import.meta.url))
const ignoredDiscoveryDirectories = new Set(['.git', '.venv', '__pycache__', 'node_modules'])

function isEcoagentRoot(value: string): boolean {
  return existsSync(resolve(value, 'src', 'ecoagent', 'mcp_server.py'))
}

function childDirectories(value: string): string[] {
  try {
    return readdirSync(value, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !ignoredDiscoveryDirectories.has(entry.name))
      .map(entry => resolve(value, entry.name))
  } catch {
    return []
  }
}

function uniqueDestination(value: string): { path: string; renamed: boolean } {
  if (!existsSync(value)) return { path: value, renamed: false }
  const parsed = parse(value)
  for (let index = 2; index < 10_000; index += 1) {
    const candidate = resolve(parsed.dir, `${parsed.name} (${index})${parsed.ext}`)
    if (!existsSync(candidate)) return { path: candidate, renamed: true }
  }
  throw new Error(`pisces-ecology: too many files share the same name: ${value}`)
}

function copyImportedEntry(source: string, destination: string): { files: number; renamed: number } {
  const sourceStat = statSync(source)
  if (sourceStat.isDirectory()) {
    mkdirSync(destination, { recursive: true })
    return readdirSync(source).reduce((total, name) => {
      const next = copyImportedEntry(resolve(source, name), resolve(destination, name))
      return { files: total.files + next.files, renamed: total.renamed + next.renamed }
    }, { files: 0, renamed: 0 })
  }
  const target = uniqueDestination(destination)
  mkdirSync(dirname(target.path), { recursive: true })
  copyFileSync(source, target.path)
  return { files: 1, renamed: target.renamed ? 1 : 0 }
}

function countFiles(root: string): number {
  if (!existsSync(root)) return 0
  const state = statSync(root)
  if (state.isFile()) return 1
  return readdirSync(root).reduce((total, name) => total + countFiles(resolve(root, name)), 0)
}

function overlaps(left: string, right: string): boolean {
  const leftToRight = relative(left, right)
  const rightToLeft = relative(right, left)
  return leftToRight === '' || (!leftToRight.startsWith('..') && !isAbsolute(leftToRight))
    || (!rightToLeft.startsWith('..') && !isAbsolute(rightToLeft))
}

function phaseRoots(root: string, phase: EcologyPhaseId): string[] {
  const roots = [resolve(root, ...phaseDirectories[phase])]
  const prefix = campaignPrefixes[phase]
  const input = resolve(root, '01_项目输入')
  if (prefix !== undefined && existsSync(input)) {
    roots.push(...readdirSync(input, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && entry.name.toUpperCase().startsWith(prefix))
      .map(entry => resolve(input, entry.name)))
  }
  if (phase === 'artifacts') roots.push(resolve(input, 'ecoagent_artifacts'))
  return [...new Set(roots)]
}

/**
 * A campaign folder in the standard delivery tree has project-wide material as
 * a sibling and standards next to `01_项目输入`.  Adopt those folders only when
 * the new Pisces project still has no corresponding material.  This keeps the
 * explicit phase import workflow, while preventing a T0/T1/T2-only import from
 * producing a map with no stations or a result ledger with no project targets.
 */
function adoptCampaignCompanions(projectRoot: string, source: string, phase: EcologyPhaseId): void {
  if (!campaignPhases.has(phase)) return
  const commonDestination = resolve(projectRoot, ...phaseDirectories.common)
  const standardsDestination = resolve(projectRoot, ...phaseDirectories.standards)
  const inputRoot = dirname(source)
  const candidates: ReadonlyArray<{ source: string; destination: string }> = [
    { source: resolve(inputRoot, '00_项目公共资料'), destination: commonDestination },
    { source: resolve(dirname(inputRoot), '03_标准规范'), destination: standardsDestination },
  ]
  for (const item of candidates) {
    if (!existsSync(item.source) || !statSync(item.source).isDirectory()) continue
    mkdirSync(item.destination, { recursive: true })
    if (countFiles(item.destination) > 0) continue
    for (const name of readdirSync(item.source)) {
      copyImportedEntry(resolve(item.source, name), resolve(item.destination, name))
    }
  }
}

/** Locate ecoagent when the bundle is installed directly instead of started by harness/start.ps1. */
export function discoverEcoagentRoot(configured?: string): string {
  const bundled = process.env.DSH_PRIMARY_RUNTIME
    ? resolve(process.env.DSH_PRIMARY_RUNTIME, '..', '..', 'ecoagent')
    : undefined
  const seeds = [
    configured,
    process.env.PISCES_ECOAGENT_ROOT,
    bundled,
    moduleDirectory.includes('.asar') ? undefined : moduleDirectory,
    process.cwd(),
  ].filter((value): value is string => typeof value === 'string' && value.trim() !== '')
  const seen = new Set<string>()
  for (const seed of seeds) {
    let cursor = resolve(seed)
    for (let depth = 0; depth < 8 && !seen.has(cursor); depth += 1) {
      seen.add(cursor)
      if (!cursor.includes('.asar') && isEcoagentRoot(cursor)) return cursor
      const sibling = childDirectories(cursor).find(dir => !dir.includes('.asar') && isEcoagentRoot(dir))
      if (sibling !== undefined) return sibling
      const parent = dirname(cursor)
      if (parent === cursor) break
      cursor = parent
    }
  }
  throw new Error('pisces-ecology: cannot locate ecoagent; set PISCES_ECOAGENT_ROOT or configure ecoagentRoot')
}

function resolveManagedPython(configured: string): string {
  if (configured !== '' && configured !== 'python') return configured
  const rel = process.platform === 'win32'
    ? ['dependencies', 'python', 'python.exe']
    : ['dependencies', 'python', 'bin', 'python3']
  const primary = process.env.DSH_PRIMARY_RUNTIME
  if (primary !== undefined && primary !== '') {
    const candidate = resolve(primary, ...rel)
    if (existsSync(candidate)) return candidate
  }
  const home = process.env.DSH_HOME
  if (home !== undefined && home !== '') {
    const candidate = resolve(home, 'dsh-runtimes', 'dsh-primary-runtime', ...rel)
    if (existsSync(candidate)) return candidate
  }
  return configured || 'python'
}

/** Host service backing `ctx.remote.piscesEcology`. */
export class PiscesEcologyService extends TypertRemoteService {
  static inject = ['mcpManager', 'subprocess']
  static Config = Config

  private readonly ecoagentRoot: string
  private readonly pythonCommand: string
  private readonly actor: 'analyst' | 'reporter'
  private readonly snapshotMaxBytes: number
  private readonly snapshotStderrMaxBytes: number
  private readonly processGraceMs: number
  private readonly mcpStartupTimeoutMs: number
  private readonly mcpToolCallTimeoutMs: number
  private readonly previewMaxBytes: number
  private projectRoot: string | null = null
  private snapshotValue: EcologySnapshot | null = null
  private disposeMcp: (() => void) | undefined

  /** @param ctx - Host services for managed child processes and MCP registration. @param config - deployment paths and budgets. */
  constructor(ctx: Context, config: Config) {
    super(ctx, 'piscesEcology', { namespace: 'piscesEcology' })
    const resolved = config as Required<Config>
    let discovered = ''
    try {
      discovered = discoverEcoagentRoot(resolved.ecoagentRoot)
    } catch (error) {
      if (resolved.ecoagentRoot !== '' || resolved.defaultProjectRoot !== '') throw error
    }
    this.ecoagentRoot = discovered
    this.pythonCommand = resolveManagedPython(resolved.pythonCommand)
    this.actor = resolved.actor
    this.snapshotMaxBytes = resolved.snapshotMaxBytes
    this.snapshotStderrMaxBytes = resolved.snapshotStderrMaxBytes
    this.processGraceMs = resolved.processGraceMs
    this.mcpStartupTimeoutMs = resolved.mcpStartupTimeoutMs
    this.mcpToolCallTimeoutMs = resolved.mcpToolCallTimeoutMs
    this.previewMaxBytes = resolved.previewMaxBytes
    ctx.effect(() => () => { this.disposeMcp?.() }, 'pisces-ecology: registered MCP')
    // A normal plugin install starts unbound and lets the user select a project in the workbench.
    // Deployments may still opt into a fixed project explicitly (for demos and automated testing).
    if (resolved.defaultProjectRoot !== '') this.bindMcp(this.validateProjectRoot(resolved.defaultProjectRoot))
  }

  /** Select one project, replace the project-bound MCP registration, and return its current snapshot. */
  @Remote('bind')
  async bind(projectRoot: string, signal: AbortSignal): Promise<EcologySnapshot> {
    const root = this.validateProjectRoot(projectRoot)
    if (root !== this.projectRoot) this.bindMcp(root)
    return await this.loadSnapshot(root, signal)
  }

  /** Create a non-destructive project skeleton beneath a selected save directory. */
  @Remote('createProject')
  async createProject(
    parentRoot: string, name: string, projectId: string, assessment: EcologyAssessmentSelection, signal: AbortSignal,
  ): Promise<EcologySnapshot> {
    const checked = assessmentSelectionSchema.safeParse(assessment)
    if (!checked.success) throw new RemoteError('gateway/bad-request', 'Invalid project assessment selection', { issues: checked.error.issues })
    const selected = resolve(parentRoot)
    const cleanName = name.trim()
    if (cleanName === '' || basename(cleanName) !== cleanName || /[<>:"/\\|?*]/u.test(cleanName)) {
      throw new RemoteError('gateway/bad-request', 'project name is empty or contains invalid path characters', {})
    }
    try {
      if (!statSync(selected).isDirectory()) throw new Error('not a directory')
    } catch (cause: unknown) {
      throw new RemoteError('gateway/bad-request', `project save directory is unavailable: ${selected}`, {}, { cause })
    }
    // The normal flow selects a parent and creates `<parent>/<project name>`.
    // If the user already selected an empty same-named folder, use it directly
    // instead of creating `<project name>/<project name>`.
    const root = basename(selected).localeCompare(cleanName, undefined, { sensitivity: 'accent' }) === 0
      ? selected
      : resolve(selected, cleanName)
    if (existsSync(root) && readdirSync(root).length > 0) {
      const manifest = resolve(root, '.pisces-ecology.json')
      const message = existsSync(manifest)
        ? `project already exists; use Open existing project: ${root}`
        : `project directory already exists and is not empty: ${root}`
      throw new RemoteError('gateway/bad-request', message, {})
    }
    for (const parts of Object.values(phaseDirectories)) mkdirSync(resolve(root, ...parts), { recursive: true })
    for (const phase of campaignPhases) {
      const directory = resolve(root, ...phaseDirectories[phase])
      mkdirSync(resolve(directory, '监测原表'), { recursive: true })
      mkdirSync(resolve(directory, '影像'), { recursive: true })
    }
    const cleanProjectId = projectId.trim() || cleanName
    writeFileSync(resolve(root, '.pisces-ecology.json'), `${JSON.stringify({
      schemaVersion: 1,
      name: cleanName,
      projectId: cleanProjectId,
      assessment: checked.data,
      createdAt: new Date().toISOString(),
    }, null, 2)}\n`, 'utf8')
    this.bindMcp(root)
    try {
      await this.runProjectPython('ecoagent.assessment_io', ['--initialize', root], signal)
      return await this.loadSnapshot(root, signal)
    } catch (cause: unknown) {
      if (signal.aborted) throw cause
      // Creating the project and parsing its future data are separate steps.
      // Keep a new empty project usable when the Python snapshot is unavailable.
      const snapshot = emptyProjectSnapshot(root, cleanProjectId, cause, checked.data)
      this.snapshotValue = snapshot
      return snapshot
    }
  }

  /** Persist rule selection for the bound project without replacing imported data.
   * @param assessment Ecosystems and optional project-wide composite evaluation.
   * @param signal Cancellation for template initialization and snapshot generation.
   * @returns A snapshot evaluated under the saved selection.
   */
  @Remote('configureAssessment')
  async configureAssessment(assessment: EcologyAssessmentSelection, signal: AbortSignal): Promise<EcologySnapshot> {
    const checked = assessmentSelectionSchema.safeParse(assessment)
    if (!checked.success) throw new RemoteError('gateway/bad-request', 'Invalid project assessment selection', { issues: checked.error.issues })
    if (this.projectRoot === null) throw new RemoteError('gateway/bad-request', 'Open a project first', {})
    const root = this.projectRoot
    const path = resolve(root, '.pisces-ecology.json')
    const stored: unknown = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { schemaVersion: 1, name: basename(root), projectId: basename(root) }
    const manifest = z.record(z.string(), z.unknown()).safeParse(stored)
    if (!manifest.success) throw new RemoteError('gateway/bad-request', 'Invalid project manifest', {})
    const temporary = `${path}.tmp`
    writeFileSync(temporary, `${JSON.stringify({ ...manifest.data, assessment: checked.data }, null, 2)}\n`, 'utf8')
    renameSync(temporary, path)
    await this.runProjectPython('ecoagent.assessment_io', ['--initialize', root], signal)
    this.bindMcp(root)
    return await this.loadSnapshot(root, signal)
  }

  /** Append to or transactionally replace one project phase from a selected source directory. */
  @Remote('importPhase')
  async importPhase(
    phase: EcologyPhaseId, sourceRoot: string, replaceExisting: boolean, signal: AbortSignal,
  ): Promise<EcologyPhaseImportResult> {
    if (!(phase in phaseDirectories)) {
      throw new RemoteError('gateway/bad-request', `unknown ecology phase: ${phase}`, {})
    }
    if (this.projectRoot === null) {
      throw new RemoteError('gateway/bad-request', 'no ecology project is bound', {})
    }
    const source = resolve(sourceRoot)
    try {
      if (!statSync(source).isDirectory()) throw new Error('not a directory')
    } catch (cause: unknown) {
      throw new RemoteError('gateway/bad-request', `import source directory is unavailable: ${source}`, {}, { cause })
    }
    const destination = resolve(this.projectRoot, ...phaseDirectories[phase])
    const existingRoots = phaseRoots(this.projectRoot, phase).filter(path => existsSync(path))
    if (existingRoots.some(path => overlaps(source, path)) || overlaps(source, destination)) {
      throw new RemoteError('gateway/bad-request', 'import source overlaps the destination phase; choose a folder outside that project phase', {})
    }
    const replacedFiles = replaceExisting ? existingRoots.reduce((total, path) => total + countFiles(path), 0) : 0
    const importDestination = replaceExisting
      ? mkdtempSync(resolve(dirname(destination), `.${basename(destination)}.import-`))
      : destination
    mkdirSync(importDestination, { recursive: true })
    let filesCopied = 0
    let renamedConflicts = 0
    const copySource = (): void => {
      for (const name of readdirSync(source)) {
        const from = resolve(source, name)
        let to = resolve(importDestination, name)
        if (campaignPhases.has(phase) && statSync(from).isFile()) {
          const extension = extname(name).toLowerCase()
          if (extension === '.xlsx' || extension === '.xls') to = resolve(importDestination, '监测原表', name)
          else if (imageryExtensions.has(extension)) to = resolve(importDestination, '影像', name)
        }
        const copied = copyImportedEntry(from, to)
        filesCopied += copied.files
        renamedConflicts += copied.renamed
      }
    }
    if (!replaceExisting) copySource()
    else {
      const moved: Array<{ original: string; backup: string }> = []
      let installed = false
      try {
        copySource()
        for (const original of existingRoots) {
          const backup = uniqueDestination(resolve(dirname(original), `.${basename(original)}.backup`)).path
          renameSync(original, backup)
          moved.push({ original, backup })
        }
        mkdirSync(dirname(destination), { recursive: true })
        renameSync(importDestination, destination)
        installed = true
      } catch (cause: unknown) {
        if (existsSync(importDestination)) rmSync(importDestination, { recursive: true, force: true })
        if (installed && existsSync(destination)) rmSync(destination, { recursive: true, force: true })
        for (const item of [...moved].reverse()) {
          if (!existsSync(item.original) && existsSync(item.backup)) renameSync(item.backup, item.original)
        }
        throw new RemoteError('gateway/internal', 'phase replacement failed; previous phase data was restored', {}, { cause })
      }
      for (const item of moved) {
        try {
          rmSync(item.backup, { recursive: true, force: true })
        } catch { /* A hidden backup is safer than failing a completed import. */ }
      }
    }
    adoptCampaignCompanions(this.projectRoot, source, phase)
    this.snapshotValue = null
    return {
      snapshot: await this.loadSnapshot(this.projectRoot, signal),
      phase,
      destination,
      filesCopied,
      renamedConflicts,
      replacedFiles,
    }
  }

  /** Read one project asset for the workbench preview without exposing arbitrary local files. */
  @Remote('previewAsset')
  previewAsset(path: string): EcologyAssetPreview {
    if (this.projectRoot === null) throw new RemoteError('gateway/bad-request', 'no ecology project is bound', {})
    const target = resolve(this.projectRoot, path)
    const projectRelative = relative(this.projectRoot, target)
    if (projectRelative === '' || projectRelative.startsWith('..') || isAbsolute(projectRelative)) {
      throw new RemoteError('gateway/bad-request', 'preview path is outside the selected ecology project', {})
    }
    let realTarget: string
    try {
      realTarget = realpathSync(target)
      const realRelative = relative(realpathSync(this.projectRoot), realTarget)
      if (realRelative === '' || realRelative.startsWith('..') || isAbsolute(realRelative)) throw new Error('symlink escapes project')
    } catch (cause: unknown) {
      throw new RemoteError('gateway/bad-request', `preview file is unavailable or outside the selected project: ${path}`, {}, { cause })
    }
    let sizeBytes: number
    try {
      const state = statSync(realTarget)
      if (!state.isFile()) throw new Error('not a file')
      sizeBytes = state.size
    } catch (cause: unknown) {
      throw new RemoteError('gateway/bad-request', `preview file is unavailable: ${path}`, {}, { cause })
    }
    if (sizeBytes > this.previewMaxBytes) {
      throw new RemoteError('gateway/bad-request', `preview file exceeds ${this.previewMaxBytes} bytes`, {})
    }
    const extension = extname(realTarget).toLowerCase()
    const common = { name: basename(target), path: projectRelative.replaceAll('\\', '/'), extension: extension.slice(1), sizeBytes }
    if (extension === '.pdf') {
      return { ...common, kind: 'pdf', mimeType: 'application/pdf', dataBase64: readFileSync(realTarget).toString('base64'), text: null }
    }
    if (extension === '.xlsx' || extension === '.xls') {
      return { ...common, kind: 'spreadsheet', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dataBase64: readFileSync(realTarget).toString('base64'), text: null }
    }
    const imageMime = imagePreviewMime[extension]
    if (imageMime !== undefined) {
      return { ...common, kind: 'image', mimeType: imageMime, dataBase64: readFileSync(realTarget).toString('base64'), text: null }
    }
    const textMime = textPreviewMime[extension]
    if (textMime !== undefined) {
      return { ...common, kind: 'text', mimeType: textMime, dataBase64: null, text: readFileSync(realTarget, 'utf8') }
    }
    return { ...common, kind: 'unsupported', mimeType: 'application/octet-stream', dataBase64: null, text: null }
  }

  /** Reload the currently bound project's immutable GUI projection. */
  @Remote('snapshot')
  async snapshot(signal: AbortSignal): Promise<EcologySnapshot> {
    if (this.projectRoot === null) {
      throw new RemoteError('gateway/bad-request', 'no ecology project is bound', {})
    }
    return await this.loadSnapshot(this.projectRoot, signal)
  }

  /** Report the selected project and managed MCP state without running the parser. */
  @Remote('status')
  status(): EcologyPluginStatus {
    const server = this.ctx.mcpManager.list().find(row => row.name === 'pisces-ecology')
    return {
      projectRoot: this.projectRoot,
      mcpState: server?.status.state ?? 'unbound',
      snapshotGeneratedAt: this.snapshotValue?.generatedAt ?? null,
    }
  }

  /** Read the bound project's assessment input as an editable form with a dry-run review. */
  @Remote('assessmentForm')
  async assessmentForm(signal: AbortSignal): Promise<EcologyAssessmentForm> {
    const output = await this.runProjectPython('ecoagent.assessment_form', ['--project', this.boundProject()], signal)
    return this.parseAssessmentForm(output)
  }

  /** Write edited field values into the project input and return the refreshed form. */
  @Remote('saveAssessmentForm')
  async saveAssessmentForm(
    system: string, values: Record<string, EcologyAssessmentFieldValue>, signal: AbortSignal,
  ): Promise<EcologyAssessmentForm> {
    const root = this.boundProject()
    const directory = mkdtempSync(resolve(tmpdir(), 'pisces-ecology-form-'))
    try {
      const valuesPath = resolve(directory, 'values.json')
      writeFileSync(valuesPath, JSON.stringify(values), 'utf8')
      const output = await this.runProjectPython('ecoagent.assessment_form',
        ['--project', root, '--apply', system, '--values', valuesPath], signal)
      this.snapshotValue = null
      return this.parseAssessmentForm(output)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }

  private boundProject(): string {
    if (this.projectRoot === null) throw new RemoteError('gateway/bad-request', 'no ecology project is bound', {})
    return this.projectRoot
  }

  private parseAssessmentForm(output: string): EcologyAssessmentForm {
    let decoded: object
    try {
      decoded = JSON.parse(output)
    } catch (error: unknown) {
      throw new RemoteError('gateway/internal', 'ecoagent assessment form returned invalid JSON', {}, { cause: error })
    }
    const parsed = assessmentFormSchema.safeParse(decoded)
    if (!parsed.success) {
      throw new RemoteError('gateway/internal', 'ecoagent assessment form did not match the GUI protocol', { issues: parsed.error.issues })
    }
    return parsed.data
  }

  private validateProjectRoot(value: string): string {
    const root = resolve(value)
    if (!existsSync(resolve(root, '01_项目输入'))) {
      throw new RemoteError('gateway/bad-request', `project is missing 01_项目输入: ${root}`, { issues: [{ root }] })
    }
    return root
  }

  private requireEcoagentRoot(): string {
    if (this.ecoagentRoot !== '') return this.ecoagentRoot
    return discoverEcoagentRoot()
  }

  private bindMcp(root: string): void {
    const ecoagentRoot = this.requireEcoagentRoot()
    this.disposeMcp?.()
    this.disposeMcp = this.ctx.mcpManager.register('pisces-ecology', {
      transport: 'stdio',
      command: this.pythonCommand,
      args: ['-B', '-m', 'ecoagent.mcp_server', '--project', root, '--actor', this.actor],
      env: { PYTHONPATH: resolve(ecoagentRoot, 'src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
      cwd: ecoagentRoot,
      startupTimeoutMs: this.mcpStartupTimeoutMs,
      toolCallTimeoutMs: this.mcpToolCallTimeoutMs,
    })
    this.projectRoot = root
    this.snapshotValue = null
  }

  private async runProjectPython(module: string, args: readonly string[], signal: AbortSignal): Promise<string> {
    const ecoagentRoot = this.requireEcoagentRoot()
    const executable = await this.ctx.subprocess.resolveExecutable(this.pythonCommand, undefined, signal)
    const handle = this.ctx.subprocess.spawn({
      argv: [executable, '-B', '-m', module, ...args],
      cwd: ecoagentRoot,
      env: { PYTHONPATH: resolve(ecoagentRoot, 'src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' },
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: this.snapshotMaxBytes },
        stderr: { maxBytes: this.snapshotStderrMaxBytes },
      },
      graceMs: this.processGraceMs,
      signal,
    })
    const outcome = await handle.done
    const stdout = handle.collected.stdout?.readFrom(0)
    const stderr = handle.collected.stderr?.readFrom(0)
    if (outcome.exitCode !== 0 || stdout === undefined || stdout.lossy) {
      throw new RemoteError('gateway/internal', 'ecoagent project process failed', {
        executable,
        exitCode: outcome.exitCode,
        signal: outcome.signal,
        stdoutLossy: stdout?.lossy ?? false,
        stderr: stderr?.text.slice(-4000) ?? '',
      })
    }
    return stdout.text
  }

  private async loadSnapshot(root: string, signal: AbortSignal): Promise<EcologySnapshot> {
    const output = await this.runProjectPython('ecoagent.gui_snapshot', ['--project', root], signal)
    let decoded: object
    try {
      decoded = JSON.parse(output)
    } catch (error: unknown) {
      throw new RemoteError('gateway/internal', 'ecoagent snapshot returned invalid JSON', {}, { cause: error })
    }
    const parsed = snapshotSchema.safeParse(decoded)
    if (!parsed.success) {
      throw new RemoteError('gateway/internal', 'ecoagent snapshot did not match the GUI protocol', { issues: parsed.error.issues })
    }
    this.snapshotValue = parsed.data
    return parsed.data
  }
}

export default PiscesEcologyService
