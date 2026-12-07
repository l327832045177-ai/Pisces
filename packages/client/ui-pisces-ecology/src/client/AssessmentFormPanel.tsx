/** Editable assessment-input form driven by the Python form model. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type {
  EcologyAssessmentField, EcologyAssessmentFieldValue, EcologyAssessmentForm, EcologyEvidenceInput,
} from '@deepseek-ai/dsh-api-pisces-ecology/types'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { EcologyWorkbenchProps } from './EcologyWorkbench.tsx'
import css from './AssessmentFormPanel.module.css'

type Translate = EcologyWorkbenchProps['t']

export interface AssessmentFormPanelProps {
  readonly form: EcologyAssessmentForm
  readonly busy: boolean
  readonly t: Translate
  readonly onSave: (system: string, values: Record<string, EcologyAssessmentFieldValue>) => void
  readonly onReload: () => void
}

/** Collect the evidence rows of one field value. */
function evidenceRows(value: EcologyAssessmentFieldValue): readonly EcologyEvidenceInput[] {
  return Array.isArray(value) && value.every(item => typeof item === 'object' && item !== null && 'file' in item)
    ? value as readonly EcologyEvidenceInput[]
    : []
}

/** Text shown for a number-list draft; keeps the user's spacing while typing. */
function listText(value: EcologyAssessmentFieldValue): string {
  return Array.isArray(value)
    ? value.filter((item): item is string | number => typeof item === 'string' || typeof item === 'number').join(', ')
    : ''
}

/** Text of a scalar field value; structured values never stringify into the DOM. */
function scalarText(value: EcologyAssessmentFieldValue): string {
  if (value === null) return ''
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function FieldControl({ field, value, text, onValue, onText, t }: {
  field: EcologyAssessmentField
  value: EcologyAssessmentFieldValue
  text: string | undefined
  onValue: (value: EcologyAssessmentFieldValue) => void
  onText: (text: string) => void
  t: Translate
}): ReactNode {
  switch (field.kind) {
    case 'boolean':
      return <input type="checkbox" checked={value === true} onChange={(event) => { onValue(event.target.checked) }} />
    case 'number':
      return <span className={css.numberWrap}>
        <input className={css.input} type="number" step="any" value={scalarText(value)}
          onChange={(event) => { onValue(event.target.value === '' ? '' : Number(event.target.value)) }} />
        {field.unit !== '' && <small className={css.unit}>{field.unit}</small>}
      </span>
    case 'numberList':
      return <input className={css.input} type="text" placeholder={t('form.listHint')} value={text ?? listText(value)}
        onChange={(event) => {
          const next = event.target.value
          onText(next)
          const parsed = next.split(/[,，\s]+/u).filter(part => part !== '').map(Number)
          if (parsed.every(Number.isFinite)) onValue(parsed)
        }} />
    case 'choice':
      return <select className={css.input} value={scalarText(value)} onChange={(event) => { onValue(event.target.value) }}>
        <option value="">—</option>
        {(field.choices ?? []).map(choice => <option key={choice} value={choice}>{choice}</option>)}
      </select>
    case 'multi': {
      const selected = Array.isArray(value) ? value.map(String) : []
      return <div className={css.choices}>{(field.choices ?? []).map(choice => <label key={choice} className={css.choice}>
        <input type="checkbox" checked={selected.includes(choice)} onChange={(event) => {
          onValue(event.target.checked ? [...selected, choice] : selected.filter(item => item !== choice))
        }} />{choice}
      </label>)}</div>
    }
    case 'json':
      return <textarea className={css.textarea} rows={8} value={text ?? scalarText(value)}
        placeholder={t('form.jsonHint')} onChange={(event) => { onText(event.target.value); onValue(event.target.value) }} />
    case 'evidence': {
      const rows = evidenceRows(value)
      const update = (index: number, patch: Partial<EcologyEvidenceInput>): void => {
        onValue(rows.map((row, position) => position === index ? { ...row, ...patch } : row))
      }
      return <div className={css.evidence}>
        {rows.length === 0 && <small className={css.hint}>{t('form.evidenceEmpty')}</small>}
        {rows.map((row, index) => <div className={css.evidenceRow} key={`${row.file}:${index}`}>
          <input className={css.input} type="text" placeholder={t('form.file')} value={row.file} title={row.file}
            onChange={(event) => { update(index, { file: event.target.value }) }} />
          <input className={css.input} type="text" placeholder={t('form.sheet')} value={row.sheet ?? ''}
            onChange={(event) => { update(index, { sheet: event.target.value }) }} />
          <input className={css.input} type="text" placeholder={t('form.cells')} value={(row.cells ?? []).join(',')}
            onChange={(event) => {
              const cells = event.target.value.split(/[,，\s]+/u).filter(part => part !== '')
              update(index, { cells })
            }} />
          <input className={css.input} type="text" placeholder={t('form.location')} value={row.location ?? ''}
            onChange={(event) => { update(index, { location: event.target.value }) }} />
          <button type="button" className={css.remove} onClick={() => { onValue(rows.filter((_, position) => position !== index)) }}>
            {t('form.remove')}
          </button>
        </div>)}
        <button type="button" className={css.addEvidence}
          onClick={() => { onValue([...rows, { file: '', cells: [], sheet: '', location: '' }]) }}>
          {t('form.addEvidence')}
        </button>
      </div>
    }
    default:
      return <input className={css.input} type="text" value={scalarText(value)}
        onChange={(event) => { onValue(event.target.value) }} />
  }
}

/** Render the bound project's assessment input as sections of editable fields. */
export function AssessmentFormPanel({ form, busy, t, onSave, onReload }: AssessmentFormPanelProps): ReactNode {
  const [system, setSystem] = useState(form.systems[0]?.key ?? '')
  const [section, setSection] = useState('')
  const [values, setValues] = useState<Record<string, EcologyAssessmentFieldValue>>({})
  const [texts, setTexts] = useState<Record<string, string>>({})

  useEffect(() => { setValues({}); setTexts({}) }, [form])
  const current = useMemo(
    () => form.systems.find(item => item.key === system) ?? form.systems[0],
    [form.systems, system],
  )
  const sections = current?.sections ?? []
  const active = sections.find(item => item.id === section) ?? sections[0]
  useEffect(() => { if (active === undefined) setSection('') }, [active])

  if (current === undefined) {
    return <div className={css.empty}>
      <strong>{t('form.title')}</strong>
      <p>{form.issues[0]?.message ?? t('form.empty')}</p>
    </div>
  }

  const dirty = Object.keys(values).length
  const issueFor = (path: string) => current.issues.filter(item => item.path === path)
  const save = (): void => {
    if (dirty === 0) return
    // Rows added in the UI but left blank are drafts, not project evidence.
    const cleaned: Record<string, EcologyAssessmentFieldValue> = {}
    for (const [path, value] of Object.entries(values)) {
      const rows = evidenceRows(value)
      cleaned[path] = rows.length === 0 ? value : rows.filter(row => row.file.trim() !== '')
    }
    onSave(current.key, cleaned)
  }

  return <section className={css.panel} title={t('form.subtitle', { path: form.path })}>
    <header className={css.header}>
      <nav className={css.systems}>{form.systems.map(item => <button type="button" key={item.key}
        data-active={item.key === current.key} onClick={() => { setSystem(item.key); setSection('') }}>
        {item.label}<small>{item.standard}</small>
      </button>)}</nav>
      <div className={css.actions}>
        <span className={css.dirty}>{dirty === 0 ? t('form.clean') : t('form.unsaved', { count: dirty })}</span>
        <Button size="sm" disabled={busy} onClick={onReload}>{t('form.reload')}</Button>
        <Button size="sm" variant="primary" disabled={busy || dirty === 0} onClick={save}>{t('form.save')}</Button>
      </div>
    </header>
    <div className={css.body}>
      <nav className={css.sections} aria-label={t('form.sections')}>{sections.map(item => <button type="button"
        key={item.id} data-active={item.id === active?.id} onClick={() => { setSection(item.id) }}>
        <span>{item.title}</span><small>{item.summary}</small>
        {item.fields.some(field => values[field.path] !== undefined) && <i />}
      </button>)}</nav>
      <div className={css.fields}>
        {active === undefined && <p className={css.hint}>{t('form.empty')}</p>}
        {active?.fields.map(field => <div className={css.field} key={field.path}>
          <label className={css.label}>{field.label}{field.required && <em>{t('form.required')}</em>}</label>
          <FieldControl field={field} value={values[field.path] ?? field.value} text={texts[field.path]}
            onValue={(next) => { setValues(previous => ({ ...previous, [field.path]: next })) }}
            onText={(next) => { setTexts(previous => ({ ...previous, [field.path]: next })) }} t={t} />
          {field.hint !== '' && <small className={css.hint}>{field.hint}</small>}
          {issueFor(field.path).map((issue, index) => <small className={css.issue} data-severity={issue.severity}
            key={`${issue.path}:${index}`}>{issue.message}</small>)}
        </div>)}
      </div>
    </div>
    <footer className={css.footer}>
      <strong>{t('form.issues')}</strong>
      {current.issues.length === 0
        ? <small>{t('form.noIssues')}</small>
        : <ul>{current.issues.slice(0, 8).map((issue, index) => <li key={`${issue.path}:${index}`} data-severity={issue.severity}>
          {issue.message}
        </li>)}</ul>}
    </footer>
  </section>
}
