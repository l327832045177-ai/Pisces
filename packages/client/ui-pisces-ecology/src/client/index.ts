/** Browser entry for the Pisces ecology workbench. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-pisces-ecology/remote'
import type { EcologyAssessmentFieldValue, EcologyAssessmentForm, EcologyAssessmentSelection, EcologyAssetPreview, EcologyPhaseId, EcologySnapshot } from '@deepseek-ai/dsh-api-pisces-ecology/types'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  EcologyWorkbench, type EcologyAgentUpdate, type EcologyChatMessage, type EcologyWorkbenchInjected,
} from './EcologyWorkbench.tsx'
import { EcologyPanelIcon } from './EcologyPanelIcon.tsx'
import { en, zh, type PiscesEcologyKey } from './locales.ts'

const NS = 'pisces.ecology'
const PANEL_ID = 'pisces-ecology' as MainPanelId

function remoteFailureMessage(error: { readonly message: string; readonly details?: unknown }): string {
  if (error.details === null || typeof error.details !== 'object') return error.message
  const details = error.details as Record<string, unknown>
  const stderr = typeof details.stderr === 'string' ? details.stderr.trim() : ''
  const executable = typeof details.executable === 'string' ? details.executable : ''
  const exitCode = typeof details.exitCode === 'number' ? String(details.exitCode) : ''
  const diagnostics = [
    executable === '' ? '' : `Python: ${executable}`,
    exitCode === '' ? '' : `退出码: ${exitCode}`,
    stderr,
  ].filter(Boolean)
  return diagnostics.length === 0 ? error.message : `${error.message}\n${diagnostics.join('\n')}`
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Pisces ecology workbench copy. */
    'pisces.ecology': PiscesEcologyKey
  }
}

/** Services used by the project picker, generated Remotes, Session commands, and workbench slot. */
export const inject = [
  'slots', 'locale', 'remote', 'remote.piscesEcology', 'remote.session', 'remoteAccess', 'uiWorkspace', 'sessions', 'layout',
]

/** Register the session-scoped ecology workbench while its Remote is accessible. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja: en, es: en, fr: en, de: en, ru: en, pt: en }), 'ui-pisces-ecology: dictionaries')
  const t = ctx.locale.bind(NS)
  /** Assessment-input remotes; a live Host that predates them reports a restart instead of a type error. */
  const formRemote = () => {
    const remote = ctx.remote.piscesEcology as Partial<typeof ctx.remote.piscesEcology>
    if (remote.assessmentForm === undefined || remote.saveAssessmentForm === undefined) {
      throw new Error(t('form.restartRequired'))
    }
    return {
      assessmentForm: remote.assessmentForm.bind(remote),
      saveAssessmentForm: remote.saveAssessmentForm.bind(remote),
    }
  }
  const projectActions = (): Omit<EcologyWorkbenchInjected, 'loadAgentHistory' | 'sendPrompt'> => ({
    loadSnapshot: async (): Promise<EcologySnapshot> => {
      const result = await ctx.remote.piscesEcology.snapshot()
      if (!result.ok) throw new Error(remoteFailureMessage(result.error))
      return result.value
    },
    chooseProject: async (): Promise<EcologySnapshot | null> => {
      const path = await ctx.uiWorkspace.pickDirectory()
      if (path === null) return null
      const result = await ctx.remote.piscesEcology.bind(path)
      if (!result.ok) throw new Error(remoteFailureMessage(result.error))
      return result.value
    },
    createProject: async (name: string, projectId: string, assessment: EcologyAssessmentSelection): Promise<EcologySnapshot | null> => {
      const parent = await ctx.uiWorkspace.pickDirectory()
      if (parent === null) return null
      const result = await ctx.remote.piscesEcology.createProject(parent, name, projectId, assessment)
      if (!result.ok) throw new Error(remoteFailureMessage(result.error))
      return result.value
    },
    configureAssessment: async (assessment: EcologyAssessmentSelection): Promise<EcologySnapshot> => {
      const result = await ctx.remote.piscesEcology.configureAssessment(assessment)
      if (!result.ok) throw new Error(remoteFailureMessage(result.error))
      return result.value
    },
    importPhase: async (phase: EcologyPhaseId, replaceExisting: boolean) => {
      const source = await ctx.uiWorkspace.pickDirectory()
      if (source === null) return null
      const result = await ctx.remote.piscesEcology.importPhase(phase, source, replaceExisting)
      if (!result.ok) throw new Error(remoteFailureMessage(result.error))
      return result.value
    },
    previewAsset: async (path: string): Promise<EcologyAssetPreview> => {
      const result = await ctx.remote.piscesEcology.previewAsset(path)
      if (!result.ok) throw new Error(remoteFailureMessage(result.error))
      return result.value
    },
    readStatus: async () => {
      const result = await ctx.remote.piscesEcology.status()
      if (!result.ok) throw new Error(remoteFailureMessage(result.error))
      return result.value
    },
    loadAssessmentForm: async (): Promise<EcologyAssessmentForm> => {
      const remote = formRemote()
      const result = await remote.assessmentForm()
      if (!result.ok) throw new Error(remoteFailureMessage(result.error))
      return result.value
    },
    saveAssessmentForm: async (system: string, values: Record<string, EcologyAssessmentFieldValue>): Promise<EcologyAssessmentForm> => {
      const remote = formRemote()
      const result = await remote.saveAssessmentForm(system, values)
      if (!result.ok) throw new Error(remoteFailureMessage(result.error))
      return result.value
    },
  })

  const contentText = (message: unknown): string => {
    if (message === null || typeof message !== 'object') return ''
    const content = (message as { content?: unknown }).content
    if (!Array.isArray(content)) return ''
    return content.flatMap((block) => {
      if (block === null || typeof block !== 'object') return []
      const value = block as { type?: unknown; text?: unknown }
      return value.type === 'text' && typeof value.text === 'string' ? [value.text] : []
    }).join('\n\n').trim()
  }

  const timelineMessages = (records: readonly unknown[]): readonly EcologyChatMessage[] => {
    const messages: EcologyChatMessage[] = []
    const toolIndex = new Map<string, { index: number; name: string }>()
    for (const record of records) {
      if (record === null || typeof record !== 'object') continue
      const entry = record as { type?: unknown; event?: unknown }
      if (entry.type !== 'event' || entry.event === null || typeof entry.event !== 'object') continue
      const event = entry.event as { type?: unknown; seq?: unknown; data?: unknown }
      if (typeof event.seq !== 'number' || event.data === null || typeof event.data !== 'object') continue
      const data = event.data as Record<string, unknown>
      if (event.type === 'user/message') {
        const text = contentText(data)
        if (text !== '') messages.push({ id: `session-${event.seq}`, role: 'user', text })
      } else if (event.type === 'assistant/message') {
        const text = contentText(data.message)
        if (text !== '') messages.push({ id: `session-${event.seq}`, role: 'assistant', text })
      } else if (event.type === 'tool/call') {
        const callId = typeof data.callId === 'string' ? data.callId : `seq-${event.seq}`
        const name = typeof data.name === 'string' ? data.name : t('agent.unknownTool')
        toolIndex.set(callId, { index: messages.length, name })
        messages.push({ id: `tool-${callId}`, role: 'activity', text: t('agent.toolRunning', { tool: name }) })
      } else if (event.type === 'tool/result') {
        const message = data.message
        const source = message !== null && typeof message === 'object' ? (message as { source?: unknown }).source : null
        const callId = source !== null && typeof source === 'object' && typeof (source as { callId?: unknown }).callId === 'string'
          ? (source as { callId: string }).callId : null
        const isError = message !== null && typeof message === 'object' && (message as { isError?: unknown }).isError === true
        const target = callId === null ? undefined : toolIndex.get(callId)
        if (target !== undefined) {
          const previous = messages[target.index]
          if (previous === undefined) continue
          messages[target.index] = { ...previous, text: t(isError ? 'agent.toolFailed' : 'agent.toolComplete', { tool: target.name }) }
        } else {
          messages.push({ id: `tool-result-${event.seq}`, role: 'activity', text: t(isError ? 'agent.toolFailed' : 'agent.toolComplete', { tool: t('agent.unknownTool') }) })
        }
      } else if (event.type === 'llm/retry') {
        messages.push({ id: `retry-${event.seq}`, role: 'activity', text: t('agent.retrying') })
      }
    }
    return messages
  }

  const loadAgentHistory = async (sessionId: SessionId): Promise<readonly EcologyChatMessage[]> => {
    const result = await ctx.remote.session.events({
      address: { kind: 'session', sessionId },
      maxMessages: 500,
    })
    if (!result.ok) throw new Error(result.error.message)
    return timelineMessages(result.value.records)
  }

  const sendPrompt = async (
    text: string,
    onUpdate: (update: EcologyAgentUpdate) => void,
    existingSessionId?: SessionId,
  ): Promise<SessionId> => {
    const sessionId = existingSessionId ?? await ctx.sessions.create()
    onUpdate({ state: 'running', sessionId })
    await ctx.sessions.using(sessionId, { source: 'controllerOperation' }, async (reference) => {
      const binding = await reference.ready
      const promptResult = await binding.session.prompt([{ type: 'text', text }], 'queue')
      if (!promptResult.ok) throw new Error(promptResult.error.message)
      onUpdate({ state: 'running', sessionId, messages: await loadAgentHistory(sessionId) })
      let afterSeq = -1
      for (;;) {
        const waited = await ctx.remote.session.wait({ sessionId, afterSeq, maxMessages: 32, timeoutMs: 1_000 })
        if (!waited.ok) throw new Error(waited.error.message)
        const messages = await loadAgentHistory(sessionId)
        afterSeq = Math.max(afterSeq, waited.value.state.cursor)
        if (waited.value.reason === 'timeout') {
          onUpdate({ state: 'running', sessionId, messages })
          continue
        }
        onUpdate({
          state: waited.value.reason === 'input-required' ? 'input-required' : 'complete',
          sessionId,
          messages,
        })
        break
      }
    })
    return sessionId
  }
  ctx.remoteAccess.whenAccess('piscesEcology/snapshot', function* () {
    // The workbench is a global panel reached from the sidebar rail. It is not
    // a conversation view: a per-conversation tab would duplicate that entry.
    yield ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      locale: NS,
      inject: (): EcologyWorkbenchInjected => ({
        ...projectActions(),
        loadAgentHistory,
        sendPrompt,
      }),
    }, EcologyWorkbench))
    yield ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: PANEL_ID,
      order: 8,
      label: () => t('view.label'),
      locale: NS,
    }, EcologyPanelIcon))
  })
}
