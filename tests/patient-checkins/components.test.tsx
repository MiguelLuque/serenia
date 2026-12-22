// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const actions = vi.hoisted(() => ({ save: vi.fn(), remove: vi.fn(), task: vi.fn() }))
vi.mock('@/app/app/checkin-actions', () => ({ saveMoodCheckinAction: actions.save, deleteMoodCheckinAction: actions.remove, setTaskReportAction: actions.task }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
import { MoodCheckinCard } from '@/components/patient/mood-checkin'
import { MoodChart } from '@/components/patient/mood-chart'
import { TaskReport } from '@/components/patient/task-report'
import { GroundingExercise } from '@/components/patient/grounding-exercise'
import { QuestionnaireCard } from '@/components/chat/questionnaire-card'

beforeEach(() => { actions.save.mockResolvedValue({ ok: true }); actions.remove.mockResolvedValue({ ok: true }); actions.task.mockResolvedValue({ ok: true }) })
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); window.sessionStorage.clear() })

it('saves a mood with optional factors and offers no free-text field', async () => {
  render(<MoodCheckinCard today={null} />)
  expect(screen.queryByRole('textbox')).toBeNull()
  expect((screen.getByRole('button', { name: 'Guardar' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('radio', { name: 'Bien' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Descanso' }))
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
  await screen.findByText(/Hoy has anotado/)
  expect(actions.save).toHaveBeenCalledWith({ mood: 4, factors: ['descanso'] })
  expect(screen.queryByRole('link', { name: /024/ })).toBeNull()
})
it('a low mood shows immediate-help contacts as soon as it is chosen, and after a reload', () => {
  render(<MoodCheckinCard today={null} />)
  fireEvent.click(screen.getByRole('radio', { name: 'Muy bajo' }))
  expect(screen.getByRole('link', { name: /024/ }).getAttribute('href')).toBe('tel:024')
  expect(screen.getByRole('link', { name: '112' }).getAttribute('href')).toBe('tel:112')
  cleanup()
  render(<MoodCheckinCard today={{ date: '2026-12-22', mood: 2, factors: [] }} />)
  expect(screen.getByRole('link', { name: /024/ })).toBeTruthy()
})
it('deletes the day on screen, not whatever day it is now', async () => {
  render(<MoodCheckinCard today={{ date: '2026-12-21', mood: 1, factors: [] }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Borrar' }))
  await screen.findByRole('button', { name: 'Guardar' })
  expect(actions.remove).toHaveBeenCalledWith('2026-12-21')
})
it('keeps the choice and says so when saving fails', async () => {
  actions.save.mockResolvedValue({ ok: false, error: 'No se ha podido guardar. Inténtalo de nuevo.' })
  render(<MoodCheckinCard today={null} />)
  fireEvent.click(screen.getByRole('radio', { name: 'Regular' }))
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))
  expect((await screen.findByRole('alert')).textContent).toContain('No se ha podido guardar')
  expect((screen.getByRole('radio', { name: 'Regular' }) as HTMLInputElement).checked).toBe(true)
})
it('the chart joins consecutive days only', () => {
  const { container } = render(<MoodChart today="2026-12-22" days={30} checkins={[
    { date: '2026-12-18', mood: 2, factors: [] }, { date: '2026-12-19', mood: 3, factors: [] }, { date: '2026-12-22', mood: 4, factors: ['ocio'] },
  ]} />)
  expect(container.querySelectorAll('circle')).toHaveLength(3)
  expect(container.querySelectorAll('line[stroke="#0f766e"]')).toHaveLength(1)
})
it('an agreement report can be set, withdrawn, and is reverted if it was not saved', async () => {
  render(<TaskReport taskId="t" description="Pasear" initial={null} />)
  const done = screen.getByRole('button', { name: 'Hecho' })
  fireEvent.click(done)
  await waitFor(() => expect(done.getAttribute('aria-disabled')).toBe('false'))
  expect(done.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(done)
  await waitFor(() => expect(actions.task).toHaveBeenLastCalledWith({ taskId: 't', status: null }))
  await waitFor(() => expect(done.getAttribute('aria-disabled')).toBe('false'))
  actions.task.mockResolvedValue({ ok: false })
  fireEvent.click(screen.getByRole('button', { name: 'Me cuesta' }))
  await screen.findByRole('alert')
  expect(screen.getByRole('button', { name: 'Me cuesta' }).getAttribute('aria-pressed')).toBe('false')
})
it('grounding only starts when asked, can be stopped, and ends', () => {
  render(<GroundingExercise />)
  fireEvent.click(screen.getByRole('button', { name: 'Cinco sentidos' }))
  expect(screen.getByText('Paso 1 de 5')).toBeTruthy()
  for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  expect(screen.getByRole('button', { name: 'Cinco sentidos' })).toBeTruthy()
})

const items = Array.from({ length: 7 }, (_, i) => ({ id: String(i), order_index: i + 1, prompt: `Pregunta ${i + 1}`, options_json: [{ value: 1, label: 'Sí' }, { value: 0, label: 'No' }] }))
const card = (instanceId: string, code = 'PHQ9') => <QuestionnaireCard instanceId={instanceId} definition={{ code, name: code }} items={items} />
const answer = (name: string) => { fireEvent.click(screen.getByRole('radio', { name })); fireEvent.click(screen.getByRole('button', { name: 'Siguiente' })) }

it('recovers a half-finished questionnaire after a reload, only for the same instance', async () => {
  render(card('a')); answer('Sí'); answer('No'); cleanup()
  render(card('a'))
  await screen.findByText('Pregunta 3')
  expect(screen.getByText(/Hemos recuperado tus respuestas/)).toBeTruthy()
  cleanup(); render(card('b'))
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(screen.getByText('Pregunta 1')).toBeTruthy()
})
it('recovery respects the C-SSRS skips and ignores options that no longer exist', async () => {
  window.sessionStorage.setItem('serenia:cuestionario:c', JSON.stringify({ 1: { value: 0, label: 'No' }, 2: { value: 0, label: 'No' } }))
  render(card('c', 'CSSRS'))
  await screen.findByText('Pregunta 6')
  cleanup()
  window.sessionStorage.setItem('serenia:cuestionario:d', JSON.stringify({ 1: { value: 9, label: 'Otra' } }))
  render(card('d'))
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(screen.getByText('Pregunta 1')).toBeTruthy()
})
it('a submitted questionnaire leaves nothing stored in the browser', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')))
  render(<QuestionnaireCard instanceId="e" definition={{ code: 'PHQ9', name: 'PHQ-9' }} items={items.slice(0, 1)} />)
  fireEvent.click(screen.getByRole('radio', { name: 'No' }))
  expect(window.sessionStorage.length).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
  await screen.findByText(/Enviado/)
  expect(window.sessionStorage.length).toBe(0)
})
