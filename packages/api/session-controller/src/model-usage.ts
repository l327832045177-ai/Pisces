import type { Context } from '@deepseek-ai/cordis'
import { lastAssistantStreamChunk } from '@deepseek-ai/dsh-llm/assistant-stream'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ModelUsageReport, ModelUsageRow } from './types.ts'

/** Count each finalized reply once. Forks carry a prefix owned by their parent. */
export function collectModelUsage(rows: Map<string, ModelUsageRow>, events: readonly SessionEvent[], inherited: number): void {
  for (let index = inherited; index < events.length; index++) {
    const event = events[index]
    if (event?.type !== 'assistant/message') continue
    const { provider, model } = event.data.message.source
    const key = JSON.stringify([provider, model])
    let row = rows.get(key)
    if (!row) {
      row = { provider, model, calls: 0, missing: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
      rows.set(key, row)
    }
    const usage = event.data.usage ?? lastAssistantStreamChunk(event.data.stream, 'usage')?.usage
    if (!usage) { row.missing++; continue }
    const read = usage.cacheReadTokens ?? 0
    const write = usage.cacheWriteTokens ?? 0
    const input = usage.inputTokens + read + write
    const total = usage.totalTokens ?? input + usage.outputTokens
    row.calls++
    row.input += total - usage.outputTokens
    row.output += usage.outputTokens
    row.cacheRead += read
    row.cacheWrite += write
    row.total += total
  }
}

/** Read one live-preferred cut per authorized session without resuming an agent. */
export async function readModelUsage(ctx: Context, signal: AbortSignal): Promise<ModelUsageReport> {
  const rows = new Map<string, ModelUsageRow>()
  let skippedSessions = 0
  for (const { header } of await ctx.sessionQuery.filterSessions([], signal)) {
    signal.throwIfAborted()
    if (!ctx.remoteAccess.allows({ kind: 'session', id: header.id })) continue
    try {
      using session = await ctx.sessionQuery.observeSession(header.id, { signal, projectionMode: 'none' })
      collectModelUsage(rows, session.events, session.inheritedEventCount)
    } catch {
      signal.throwIfAborted()
      skippedSessions++
    }
  }
  return { rows: [...rows.values()], skippedSessions }
}
