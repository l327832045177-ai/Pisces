// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RunningPiscesMark } from '../src/client/chat/RunningPiscesMark.tsx'

afterEach(cleanup)

describe('RunningPiscesMark', () => {
  it('renders the animated seat and branded static twin-fish fallback', () => {
    const view = render(<RunningPiscesMark />)
    const icon = view.container.firstElementChild!
    expect(icon.tagName).toBe('SPAN')
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.children).toHaveLength(2)
    expect(icon.firstElementChild?.tagName).toBe('IMG')
    expect(icon.firstElementChild?.getAttribute('src')).toContain('running-pisces')
    const svg = icon.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 64 64')
    expect(svg.querySelectorAll('path')).toHaveLength(1)
    expect(svg.querySelector('path')?.getAttribute('fill-rule')).toBe('evenodd')
    fireEvent.error(icon.querySelector('img')!)
    expect(icon.querySelector('img')).toBeNull()
    expect(svg.hasAttribute('data-fallback')).toBe(true)
  })

  it('ships a looping 56px transparent GIF', () => {
    const gif = readFileSync(resolve(import.meta.dirname, '../src/client/assets/running-pisces@2x.gif'))
    expect(gif.subarray(0, 6).toString('ascii')).toBe('GIF89a')
    expect([gif.readUInt16LE(6), gif.readUInt16LE(8)]).toEqual([56, 56])
    expect(gif.includes(Buffer.from('NETSCAPE2.0'))).toBe(true)
    expect(gif.length).toBeGreaterThan(10_000)
  })
})
