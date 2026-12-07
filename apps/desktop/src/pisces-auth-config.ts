/** Resolve the online PISCES authentication server origin for both dev and packaged/unzipped builds. */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const DEFAULT_PISCES_AUTH_ORIGIN = 'http://127.0.0.1:8787'
const CONFIG_FILENAME = 'pisces-auth-client.json'

function normalizeOrigin(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (trimmed === '') return undefined
  try {
    const url = new URL(trimmed)
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return undefined
    return url.origin
  } catch {
    return undefined
  }
}

function readConfigOrigin(filePath: string): string | undefined {
  try {
    if (!existsSync(filePath)) return undefined
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || !('authOrigin' in parsed)) return undefined
    return normalizeOrigin((parsed as { authOrigin?: unknown }).authOrigin)
  } catch {
    return undefined
  }
}

/**
 * Priority order:
 * 1. `PISCES_AUTH_ORIGIN` environment variable
 * 2. `pisces-auth-client.json` next to `Pisces.exe` (convenient override after unzipping)
 * 3. `resources/pisces-auth-client.json` bundled by electron-builder `extraResources`
 * 4. `<appPath>/resources/pisces-auth-client.json` in workspace development
 * 5. Built-in default
 */
export function resolvePiscesAuthOrigin(appPath: string): string {
  const fromEnv = normalizeOrigin(process.env.PISCES_AUTH_ORIGIN)
  if (fromEnv !== undefined) return fromEnv

  const candidates = [
    join(dirname(process.execPath), CONFIG_FILENAME),
    ...(typeof process.resourcesPath === 'string' && process.resourcesPath !== ''
      ? [join(process.resourcesPath, CONFIG_FILENAME)]
      : []),
    join(appPath, 'resources', CONFIG_FILENAME),
  ]
  for (const candidate of candidates) {
    const found = readConfigOrigin(candidate)
    if (found !== undefined) return found
  }
  return DEFAULT_PISCES_AUTH_ORIGIN
}
