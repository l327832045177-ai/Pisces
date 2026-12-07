/** Wire values shared by the Pisces ecology Host and Client. */

export type EcologyPhaseId = 'common' | 'baseline' | 'restoration' | 'post' | 'tracking' | 'spatial' | 'standards' | 'artifacts'

export type EcologyEcosystem = 'seagrass' | 'mangrove' | 'tidal_flat' | 'bay' | 'estuary'

/** Project-owned rule selection; optional only on legacy project snapshots. */
export interface EcologyAssessmentSelection {
  readonly version: 1
  readonly ecosystems: readonly EcologyEcosystem[]
  readonly composite: boolean
}

export interface EcologyProjectSummary {
  readonly id: string
  readonly root: string
  readonly campaigns: number
  readonly stations: number
  readonly reports: number
  readonly observations: number
  readonly assessment?: EcologyAssessmentSelection | null
}

export interface EcologyPhaseSummary {
  readonly id: EcologyPhaseId
  readonly label: string
  readonly campaigns: readonly string[]
  readonly files: number
  readonly assets: readonly EcologyPhaseAsset[]
}

export interface EcologyPhaseAsset {
  readonly name: string
  readonly path: string
  readonly extension: string
  readonly sizeBytes: number
}

export interface EcologyCampaign {
  readonly code: string
  readonly date: string
  readonly stage: string
  readonly phase: EcologyPhaseId
  readonly datum: string
  readonly replicates: readonly string[]
}

export interface EcologyStation {
  readonly code: string
  readonly unit: string
  readonly zone: string
  readonly section: string
  readonly quadrant: string
  readonly lon: number | null
  readonly lat: number | null
  readonly areaM2: number | null
  readonly note: string
}

export interface EcologyIndicator {
  readonly code: string
  readonly label: string
  readonly unit: string
}

export interface EcologyReport {
  readonly file: string
  readonly title: string
  readonly standardId: number
  readonly campaign: string
  readonly phase: EcologyPhaseId
  readonly sheet: string
  readonly sha256: string
  readonly headerValues: Readonly<Record<string, string>>
  readonly indicators: readonly EcologyIndicator[]
}

export interface EcologyEvidencePreview {
  readonly file: string
  readonly sheet: string
  readonly cells: readonly string[]
}

export interface EcologyMonitoringSummary {
  readonly station: string
  readonly campaign: string
  readonly phase: EcologyPhaseId
  readonly indicator: string
  readonly label: string
  readonly unit: string
  readonly value: number | null
  readonly observations: number
  readonly qualified: number
  readonly evidence: readonly EcologyEvidencePreview[]
}

export interface EcologyQualitySummary {
  readonly total: number
  readonly error: number
  readonly warn: number
  readonly info: number
  readonly blocking: boolean
}

export interface EcologyIssue {
  readonly code: string
  readonly severity: 'info' | 'warn' | 'error'
  readonly message: string
  readonly where: string
  readonly affected: readonly string[]
  readonly suggestion: string
}

export interface EcologyResult {
  readonly id: string
  readonly indicator: string
  readonly label: string
  readonly value: number | null
  readonly unit: string
  readonly status: string
  readonly grade: string | null
  readonly reason: string | null
  readonly warnings: readonly string[]
  readonly evidenceCount: number
}

export interface EcologyGap {
  readonly item: string
  readonly blocks: string
  readonly effect: string
  readonly owner: string
  readonly suggestion: string
}

export interface EcologySnapshot {
  readonly generatedAt: string
  readonly project: EcologyProjectSummary
  readonly phases: readonly EcologyPhaseSummary[]
  readonly campaigns: readonly EcologyCampaign[]
  readonly stations: readonly EcologyStation[]
  readonly reports: readonly EcologyReport[]
  readonly monitoring: readonly EcologyMonitoringSummary[]
  readonly qc: EcologyQualitySummary
  readonly issues: readonly EcologyIssue[]
  readonly results: readonly EcologyResult[]
  readonly gaps: readonly EcologyGap[]
  readonly boundaryGeojson: string | null
}

export interface EcologyPluginStatus {
  readonly projectRoot: string | null
  readonly mcpState: string
  readonly snapshotGeneratedAt: string | null
}

export interface EcologyPhaseImportResult {
  readonly snapshot: EcologySnapshot
  readonly phase: EcologyPhaseId
  readonly destination: string
  readonly filesCopied: number
  readonly renamedConflicts: number
  readonly replacedFiles: number
}

export interface EcologyAssetPreview {
  readonly name: string
  readonly path: string
  readonly extension: string
  readonly kind: 'pdf' | 'image' | 'spreadsheet' | 'text' | 'unsupported'
  readonly mimeType: string
  readonly sizeBytes: number
  readonly dataBase64: string | null
  readonly text: string | null
}

/** Field widget chosen by the Python form model for one project input. */
export type EcologyAssessmentFieldKind = 'boolean' | 'text' | 'number' | 'numberList' | 'choice' | 'multi' | 'evidence' | 'json'

/** One evidence locator as edited in the workbench. */
export interface EcologyEvidenceInput {
  readonly file: string
  readonly sheet?: string | undefined
  readonly cells?: readonly string[] | undefined
  readonly location?: string | undefined
}

/** Value types a form field may carry across the Remote boundary. */
export type EcologyAssessmentFieldValue =
  | string | number | boolean | null
  | readonly string[] | readonly number[]
  | readonly EcologyEvidenceInput[]

/** One editable field: its project-input path, widget, current value, and rule hint. */
export interface EcologyAssessmentField {
  readonly path: string
  readonly kind: EcologyAssessmentFieldKind
  readonly label: string
  readonly value: EcologyAssessmentFieldValue
  readonly unit: string
  readonly hint: string
  readonly choices: readonly string[] | null
  readonly required: boolean
}

/** One block of related fields (comparability, measures, one indicator, ...). */
export interface EcologyAssessmentSection {
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly fields: readonly EcologyAssessmentField[]
}

/** One rule finding produced by the save-time dry run. */
export interface EcologyAssessmentIssue {
  readonly path: string
  readonly severity: 'info' | 'warn' | 'error'
  readonly message: string
}

/** Editable form of one assessment system bound to the project. */
export interface EcologyAssessmentSystemForm {
  readonly key: string
  readonly label: string
  readonly standard: string
  readonly sections: readonly EcologyAssessmentSection[]
  readonly issues: readonly EcologyAssessmentIssue[]
}

/** Whole project assessment input as an editable form. */
export interface EcologyAssessmentForm {
  readonly path: string
  readonly exists: boolean
  readonly systems: readonly EcologyAssessmentSystemForm[]
  readonly issues: readonly EcologyAssessmentIssue[]
}
