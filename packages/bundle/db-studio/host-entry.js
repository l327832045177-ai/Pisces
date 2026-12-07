/**
 * Database studio — Host half.
 *
 * Registers the HTTP surface the studio page talks to, and the two agent tools
 * that let any session query the same saved connections.
 */
import { StudioService } from './host/service.js'
import { createHttpHandler } from './host/http.js'
import { inspectTool, queryTool, guarded } from './host/tools.js'

export const inject = ['webServer']

export function apply(ctx, config) {
  const studio = new StudioService(ctx, config ?? {})
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'prefix',
      path: '/dbstudio',
      auth: 'required',
      handler: createHttpHandler(ctx, studio),
    }),
    'db-studio: http route',
  )

  // Tools are optional: a composition without the tools service still serves the page.
  ctx.inject(['tools'], (scope) => {
    scope.effect(() => scope.tools.register(guarded(inspectTool(studio))), 'db-studio: inspect tool')
    scope.effect(() => scope.tools.register(guarded(queryTool(studio))), 'db-studio: query tool')
  })

  ctx.logger?.info?.('db-studio: serving /dbstudio and registering db_studio_* tools')
}
