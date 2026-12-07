import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AccountSectionProps } from './AccountSection.tsx'
import css from './AccountSection.module.css'

interface UsageRow {
  provider: string
  model: string
  input: number
  output: number
  total: number
  cacheRead: number
  cacheWrite: number
  calls: number
  missing: number
}

/** Configured routes and locally reported tokens, including routes retired since the call. */
export interface UsageData {
  rows: readonly UsageRow[]
  groups: readonly { id: string; name: string; models: readonly { id: string; name: string }[] }[]
  skippedSessions: number
  catalogIncomplete: boolean
}

const routeId = (provider: string, model: string) => JSON.stringify([provider, model])

/** Display local recorded usage without leaving Settings or contacting a billing portal. */
export function ModelUsagePanel({ load, t }: { load: () => Promise<UsageData>; t: AccountSectionProps['t'] }) {
  const [data, setData] = useState<UsageData>()
  const [phase, setPhase] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [selected, setSelected] = useState('')
  async function query() {
    setPhase('loading')
    try {
      const result = await load()
      setData(result)
      setPhase('idle')
    } catch {
      setPhase('failed')
    }
  }
  const routes = new Map<string, string>()
  for (const group of data?.groups ?? []) {
    for (const model of group.models) routes.set(routeId(group.id, model.id), group.name + ' / ' + model.name)
  }
  for (const row of data?.rows ?? []) {
    const key = routeId(row.provider, row.model)
    if (!routes.has(key)) routes.set(key, row.provider + ' / ' + row.model)
  }
  const filter = routes.has(selected) ? selected : ''
  const rows = (data?.rows ?? []).filter(row => !filter || routeId(row.provider, row.model) === filter)
  const sum = (field: 'input' | 'output' | 'total' | 'cacheRead' | 'cacheWrite' | 'calls' | 'missing') =>
    rows.reduce((total, row) => total + row[field], 0)
  const format = (count: number) => count.toLocaleString()
  return <div className={css.balanceCard}>
    <div className={css.row}><strong>{t('usageTitle')}</strong>
      <Button variant="outline" disabled={phase === 'loading'} onClick={() => { void query() }}>
        {phase === 'loading' ? t('loading') : t('usage')}
      </Button></div>
    <span className={css.secondary}>{t('usageScope')}</span>
    {phase === 'failed' && <span role="alert">{t('usageError')}</span>}
    {data && <>
      <div className={css.divider} />
      <label className={css.routeLabel}>{t('usageModel')}
        <select value={filter} onChange={(event) => { setSelected(event.target.value) }}>
          <option value="">{t('usageAll')}</option>
          {[...routes].map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <dl className={css.usageMetrics}>
        {(['total', 'input', 'output', 'cacheRead', 'cacheWrite'] as const).map(field =>
          <div key={field}><dt>{t(({ total: 'usageTotal', input: 'usageInput', output: 'usageOutput',
            cacheRead: 'usageRead', cacheWrite: 'usageWrite' } as const)[field])}</dt>
          <dd>{format(sum(field))}</dd></div>)}
      </dl>
      {!filter && rows.length > 0 && <table className={css.modelTable}>
        <thead><tr><th>{t('usageModel')}</th><th>{t('usageInput')}</th><th>{t('usageOutput')}</th><th>{t('usageTotal')}</th></tr></thead>
        <tbody>{[...rows].sort((a, b) => b.total - a.total).map((row) => {
          const id = routeId(row.provider, row.model)
          return <tr key={id}><th scope="row">{routes.get(id)}</th><td>{format(row.input)}</td>
            <td>{format(row.output)}</td><td>{format(row.total)}</td></tr>
        })}</tbody>
      </table>}
      {sum('calls') === 0 && <span className={css.secondary}>{t('usageEmpty')}</span>}
      {sum('missing') > 0 && <span>{t('usageMissing')} · {format(sum('missing'))}</span>}
      {data.skippedSessions > 0 && <span>{t('usageSkipped')} · {format(data.skippedSessions)}</span>}
      {data.catalogIncomplete && <span>{t('usageCatalog')}</span>}
    </>}
  </div>
}
