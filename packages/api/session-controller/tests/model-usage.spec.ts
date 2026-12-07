import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import { collectModelUsage } from '../src/model-usage.ts'
import type { ModelUsageRow } from '../src/types.ts'

function reply(provider: string, usage?: TokenUsage, streamed?: TokenUsage): SessionEvent {
  return { type: 'assistant/message', data: {
    message: { source: { kind: 'model', provider, model: 'shared-id' } }, usage,
    stream: streamed ? [{ type: 'chunk', chunk: { type: 'usage', usage: streamed } }] : [],
  } } as unknown as SessionEvent
}

describe('local model usage', () => {
  it('uses reported counts once per response and separates same-name models across providers', () => {
    const a = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 6, cacheWriteTokens: 2, reasoningTokens: 2, totalTokens: 22 }
    const b = { inputTokens: 3, outputTokens: 7 }
    const rows = new Map<string, ModelUsageRow>()
    collectModelUsage(rows, [reply('a', a, a), reply('b', undefined, b), reply('b')], 0)
    collectModelUsage(rows, [reply('a', a), reply('b', b)], 1)
    expect([...rows.values()]).toEqual([
      { provider: 'a', model: 'shared-id', input: 18, output: 4, total: 22, cacheRead: 6, cacheWrite: 2, calls: 1, missing: 0 },
      { provider: 'b', model: 'shared-id', input: 6, output: 14, total: 20, cacheRead: 0, cacheWrite: 0, calls: 2, missing: 1 },
    ])
  })
})
