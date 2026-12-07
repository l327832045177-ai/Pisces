/** Keyless real-profile checks for the default official-home decoration and native input isolation. */
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { ZH_BROWSER_LOCALE } from './support.ts'

const artifacts = fileURLToPath(new URL('../../../.artifacts/home-whale/', import.meta.url))

describe('official home shoal in the default web profile', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let consoleState: ReturnType<typeof watchConsole>
  let captureDir: string

  beforeAll(async () => {
    await mkdir(artifacts, { recursive: true })
    captureDir = await mkdtemp(join(artifacts, 'run-'))
    scaffold = await launchWebScaffold({ firstUse: true })
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath ? { executablePath } : {})
    page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: ZH_BROWSER_LOCALE })
    consoleState = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl)
    await page.locator('[data-ocean-scene]').waitFor()
    await page.locator('[data-composer-input]').waitFor()
  }, 120_000)

  afterAll(async () => {
    try {
      await browser?.close()
    } finally {
      await scaffold?.close()
    }
  })

  it('animates sparse cells, preserves a native draft and freezes on reduced motion', async () => {
    const canvas = page.locator('[data-ocean-scene]')
    const frame = () => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL())
    const initial = await frame()
    await expect.poll(frame).not.toBe(initial)
    const input = page.locator('[data-composer-input]')
    await input.fill('海洋生态')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    try {
      await page.waitForTimeout(100)
      const still = await frame()
      await page.mouse.click(1100, 160)
      await page.waitForTimeout(250)
      expect(await frame()).toBe(still)
      const coverage = await canvas.evaluate((node: HTMLCanvasElement) => {
        const data = node.getContext('2d')!.getImageData(0, 0, node.width, node.height).data
        let cells = 0
        for (let i = 3; i < data.length; i += 4) if (data[i]) cells++
        return cells / (node.width * node.height)
      })
      expect(coverage).toBeGreaterThan(0.005)
      expect(coverage).toBeLessThan(0.2)
      expect(await input.innerText()).toBe('海洋生态')
      await page.screenshot({ path: `${captureDir}/shoal.png` })
    } finally {
      await input.fill('')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
    }
  })

  it('paints the decoration between the Conversation background and the home content', async () => {
    const order = await page.locator('[data-ocean-scene]').evaluate((node) => {
      // The canvas's negative z-index resolves in the nearest ancestor that establishes a stacking context. Walk up to
      // the document root and report the first one, which must be the home Conversation root that paints the background.
      const stacking = (element: Element): boolean => {
        const style = getComputedStyle(element)
        return style.isolation === 'isolate' || (style.zIndex !== 'auto' && style.position !== 'static')
          || style.transform !== 'none' || style.opacity !== '1' || style.filter !== 'none'
      }
      let context: Element | null = node.parentElement
      while (context !== null && context !== document.documentElement && !stacking(context)) context = context.parentElement
      if (context === null || context === document.documentElement) return { found: false }
      return {
        found: true,
        canvasZIndex: getComputedStyle(node).zIndex,
        conversationPhase: context.getAttribute('data-phase'),
        isolation: getComputedStyle(context).isolation,
        paintsBackground: getComputedStyle(context).backgroundImage !== 'none' || getComputedStyle(context).backgroundColor !== 'rgba(0, 0, 0, 0)',
      }
    })
    expect(order).toEqual({
      found: true, canvasZIndex: '-1', conversationPhase: 'hero', isolation: 'isolate', paintsBackground: true,
    })
  })

  it('loads from the default composition without a separately enabled bundle', async () => {
    await page.reload()
    await page.locator('[data-ocean-scene]').waitFor()
    const facts = await page.locator('[data-ocean-scene]').evaluate(node => ({
      count: document.querySelectorAll('[data-ocean-scene]').length,
      hiddenFromAssistiveTech: node.getAttribute('aria-hidden'),
      pointerEvents: getComputedStyle(node).pointerEvents,
      nativeComposer: document.querySelectorAll('[data-composer-seat]').length,
    }))
    expect(facts).toMatchInlineSnapshot(`
      {
        "count": 1,
        "hiddenFromAssistiveTech": "true",
        "nativeComposer": 1,
        "pointerEvents": "none",
      }
    `)
    expect(consoleState.pageErrors).toEqual([])
    expect(consoleState.warnings).toEqual([])
  })

  it('keeps the sharks visible in both themes and fits a narrow home', async () => {
    const settings = scaffold.ctx.get('settings')!
    const canvas = page.locator('[data-ocean-scene]')
    const visibleDots = () => canvas.evaluate((node: HTMLCanvasElement) =>
      node.getContext('2d')!.getImageData(0, 0, node.width, node.height).data.some((value, i) => i % 4 === 3 && value > 10))
    await settings.update('ui-theme', { preference: 'light' })
    await expect.poll(() => page.locator('body').getAttribute('data-ds-dark-theme')).toBeNull()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect.poll(visibleDots).toBe(true)
    const lightFrame = await canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL())
    try {
      await settings.update('ui-theme', { preference: 'dark' })
      await expect.poll(() => page.locator('body').getAttribute('data-ds-dark-theme')).toBe('')
      await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL())).not.toBe(lightFrame)
      await expect.poll(visibleDots).toBe(true)
      await page.screenshot({ path: `${captureDir}/dark.png` })
      await page.setViewportSize({ width: 390, height: 844 })
      const box = (await canvas.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(390)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.setViewportSize({ width: 1440, height: 960 })
      await settings.update('ui-theme', { preference: 'light' })
    }
  })
})
