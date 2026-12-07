/**
 * EcologyWorkbench's type ladder as CSS text. jsdom has no layout, so these read
 * the declarations that make the workbench follow the Settings text size: one
 * ladder on `.root` derives every step from `--dsh-content-font-size` and its
 * secondary tier, and no rule keeps a hardcoded px size that would freeze the
 * panel while the rest of the GUI scales.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(
  fileURLToPath(new URL('../src/client/EcologyWorkbench.module.css', import.meta.url)),
  'utf8',
)
const declarationText = css.replace(/\/\*[\s\S]*?\*\//g, ' ')

function declarations(selector: string): string[] {
  const rule = new RegExp(`(?:^|\\})\\s*${selector.replace(/[.[\]():*+^$\\,\s]/g, '\\$&')}\\s*\\{([^{}]*)\\}`).exec(declarationText)
  if (rule === null) throw new Error(`EcologyWorkbench.module.css has no \`${selector}\` rule`)
  return (rule[1] ?? '').split(';').map(part => part.trim()).filter(Boolean)
}

describe('EcologyWorkbench.module.css type ladder', () => {
  it('declares the ladder steps on the axis instead of fixed sizes', () => {
    expect(declarations('.root')).toEqual(expect.arrayContaining([
      'font-size: var(--eco-text)',
      '--eco-text: var(--dsh-content-font-size, 14px)',
      '--eco-text-sm: var(--dsh-content-font-size-secondary, 13px)',
      '--eco-text-xs: calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
      '--eco-text-2xs: calc(var(--dsh-content-font-size-secondary, 13px) - 2px)',
      '--eco-title: calc(var(--dsh-content-font-size, 14px) + 2px)',
    ]))
  })

  it('keeps every font size and line height on a ladder step', () => {
    expect(css.match(/font-size:\s*\d+px/g)).toBeNull()
    expect(css.match(/line-height:\s*\d+px/g)).toBeNull()
    expect(css.match(/font-size:\s*var\(--eco-/g)?.length).toBeGreaterThan(50)
  })

  it('maps the workbench body copy and captions onto their designed steps', () => {
    expect(declarations('.chatLog > article p')).toEqual(expect.arrayContaining([
      'font-size: var(--eco-text)',
    ]))
    expect(declarations('.phaseSelect small')).toEqual(expect.arrayContaining([
      'font-size: var(--eco-text-xs)',
    ]))
    expect(declarations('.identity h1')).toEqual(expect.arrayContaining([
      'font-size: var(--eco-display)',
    ]))
  })

  it('keeps full rule identifiers separate from result labels', () => {
    // Rule ids can be long; dedicate a row so labels and verdicts remain readable.
    expect(declarations('.resultRow')).toEqual(expect.arrayContaining([
      'grid-template-columns: minmax(0, 1fr) auto',
      'align-items: baseline',
    ]))
    expect(declarations('.resultCode')).toEqual(expect.arrayContaining([
      'grid-column: 1 / -1',
      'overflow-wrap: anywhere',
    ]))
    expect(declarations('.resultNote')).toEqual(expect.arrayContaining([
      'grid-column: 1 / -1',
    ]))
    expect(css).not.toMatch(/\.resultList article\s*\{/)
  })
})
