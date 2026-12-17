// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { BreathingExercise } from '@/components/chat/breathing-exercise'
import { MessageBubble, TypingBubble } from '@/components/chat/message-bubble'
import { CrisisBanner } from '@/components/chat/crisis-banner'

afterEach(cleanup)

it('breathing exercise only starts when asked and can be stopped', () => {
  const { container } = render(<BreathingExercise />)
  expect(container.querySelector('.breath-ring')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Respirar un minuto' }))
  expect(container.querySelector('.breath-ring')).not.toBeNull()
  expect(screen.getByRole('status').textContent).toMatch(/inhala/i)
  fireEvent.click(screen.getByRole('button', { name: 'Parar' }))
  expect(container.querySelector('.breath-ring')).toBeNull()
})

it('with reduced motion the exercise gives a text cadence instead of relying on the circle', () => {
  const original = window.matchMedia
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
  render(<BreathingExercise />)
  fireEvent.click(screen.getByRole('button', { name: 'Respirar un minuto' }))
  expect(screen.getByRole('status').textContent).toMatch(/contando hasta cuatro/)
  window.matchMedia = original
})

it('typing indicator is decorative (the chat status line carries the accessible state)', () => {
  const { container } = render(<TypingBubble />)
  expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true')
})

it('message bubble keeps the transcript text and hides the avatar from assistive tech', () => {
  const { container } = render(<MessageBubble message={{ id: '1', role: 'assistant', parts: [{ type: 'text', text: 'Hola' }] }} />)
  expect(container.querySelector('span.whitespace-pre-wrap')?.textContent).toBe('Hola')
  expect(container.querySelector('[aria-hidden]')).not.toBeNull()
})

it('crisis banner keeps both phone links', () => {
  render(<CrisisBanner />)
  expect(screen.getByRole('link', { name: /Línea 024/ }).getAttribute('href')).toBe('tel:024')
  expect(screen.getByRole('link', { name: /112 emergencias/ }).getAttribute('href')).toBe('tel:112')
})

it('assistant bubble renders inline bold and italics instead of literal asterisks', () => {
  const text = 'Te propongo: **abrir la tarea prioritaria\ny decidir el siguiente paso**. Y *con calma*.'
  const { container } = render(<MessageBubble message={{ id: '2', role: 'assistant', parts: [{ type: 'text', text }] }} />)
  expect(container.querySelector('strong')?.textContent).toBe('abrir la tarea prioritaria\ny decidir el siguiente paso')
  expect(container.querySelector('em')?.textContent).toBe('con calma')
  expect(container.textContent).not.toContain('*')
})

it('unclosed or spaced asterisks stay literal, and the patient\'s own text is never reformatted', () => {
  const { container: assistant } = render(<MessageBubble message={{ id: '3', role: 'assistant', parts: [{ type: 'text', text: 'Escribiendo **a medias y 2 * 3 = 6' }] }} />)
  expect(assistant.querySelector('strong, em')).toBeNull()
  expect(assistant.textContent).toContain('**a medias y 2 * 3 = 6')
  const { container: user } = render(<MessageBubble message={{ id: '4', role: 'user', parts: [{ type: 'text', text: 'yo escribo **así**' }] }} />)
  expect(user.querySelector('strong')).toBeNull()
  expect(user.textContent).toBe('yo escribo **así**')
})

it('italics nested in bold, or triple asterisks, leave no stray asterisk', () => {
  for (const text of ['es **muy *importante***', '***fuerte***']) {
    const { container, unmount } = render(<MessageBubble message={{ id: text, role: 'assistant', parts: [{ type: 'text', text }] }} />)
    expect(container.querySelector('strong em')).not.toBeNull()
    expect(container.textContent).not.toContain('*')
    unmount()
  }
})
