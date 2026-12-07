// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { PixelWhale } from '../src/client/home-whale/PixelWhale.tsx'

it('mounts exactly one decorative surface on the blank home and preserves draft controls across phases', () => {
  const content = <textarea aria-label="Draft" defaultValue="reef" />
  const view = render(<PixelWhale hero>{content}</PixelWhale>)
  const canvas = view.container.querySelector('canvas')!
  const input = view.getByRole('textbox')
  expect(canvas.matches('[aria-hidden="true"][data-ocean-scene]')).toBe(true)
  expect(canvas.nextElementSibling).toBe(input)
  fireEvent.click(input)
  expect(view.container.querySelectorAll('canvas')).toHaveLength(1)
  view.rerender(<PixelWhale hero={false}>{content}</PixelWhale>)
  expect(view.container.querySelector('canvas')).toBeNull()
  expect(view.getByRole('textbox')).toBe(input)
  view.unmount()
})
