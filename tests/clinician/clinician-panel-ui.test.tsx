// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { OverdueReviews } from '@/components/clinician/overdue-reviews'
import { PatientList, type PatientListRow } from '@/components/clinician/patient-list'
import { changeText } from '@/components/clinician/questionnaire-trends'
import { RiskReviewControl } from '@/components/clinician/risk-review-control'
import type { InboxRow } from '@/lib/server/clinician/inbox'

const state = vi.hoisted(() => ({ rpc: vi.fn(), user: { id: 'c' } as unknown }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/server/supabase/server', () => ({
  createAuthenticatedClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user }, error: null }) }, rpc: state.rpc }),
}))
beforeEach(() => { state.rpc.mockReset(); state.user = { id: 'c' } })
afterEach(cleanup)

const patient = (over: Partial<PatientListRow>): PatientListRow => ({
  userId: 'u', displayName: 'Ficticio', closedSessionCount: 1, lastClosedAt: null, riskState: 'none', pendingReviews: 0, daysSinceLast: 2, skippedWeek: false, ...over,
})

it('busca sin acentos y filtra por riesgo', () => {
  render(<PatientList patients={[patient({ userId: 'a', displayName: 'Inés García' }), patient({ userId: 'b', displayName: 'Raúl', riskState: 'acute' })]} />)
  fireEvent.change(screen.getByLabelText('Buscar paciente por nombre'), { target: { value: 'garcia' } })
  expect(screen.getAllByRole('link').map(l => l.getAttribute('href'))).toEqual(['/app/clinica/paciente/a'])
  fireEvent.click(screen.getByRole('button', { name: /Con riesgo/ }))
  expect(screen.getByText('Ningún paciente coincide con la búsqueda.')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Buscar paciente por nombre'), { target: { value: '' } })
  expect(screen.getAllByRole('link').map(l => l.getAttribute('href'))).toEqual(['/app/clinica/paciente/b'])
})

it('recuerda los informes fuera de plazo y calla cuando no hay', () => {
  const now = new Date('2026-12-22T12:00:00Z')
  const row = { sessionId: 's', userId: 'u', closedAt: '2026-12-01T10:00:00Z', assessmentStatus: 'draft_ai', hasCrisis: false, riskState: 'acute' } as InboxRow
  const view = render(<OverdueReviews rows={[row]} hasMore={false} now={now} />)
  expect(screen.getByRole('heading').textContent).toBe('1 informe lleva más tiempo del previsto sin revisar')
  expect(screen.getByText(/1 es urgente/)).toBeTruthy()
  view.rerender(<OverdueReviews rows={[{ ...row, assessmentStatus: 'reviewed_confirmed' }]} hasMore={false} now={now} />)
  expect(view.container.innerHTML).toBe('')
  view.rerender(<OverdueReviews rows={[{ ...row, assessmentStatus: 'requires_manual_review' }]} hasMore={false} now={now} />)
  expect(screen.getByRole('heading').textContent).toBe('1 sesión con riesgo no tiene informe')
  view.rerender(<OverdueReviews rows={[{ ...row, assessmentStatus: 'requires_manual_review', signalsReviewed: true }]} hasMore={false} now={now} />)
  expect(screen.queryByRole('heading')).toBeNull()
})

const ids = { eventId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222' }

it('no deja revisar una señal mientras el paciente tiene una sesión abierta', () => {
  render(<RiskReviewControl {...ids} acknowledged={false} patientInSession />)
  expect(screen.queryByRole('button')).toBeNull()
})

it('exige una nota y muestra el error sin perder lo escrito', async () => {
  state.rpc.mockResolvedValueOnce({ error: { code: '23514', message: 'Risk event already changed; reload' } }).mockResolvedValueOnce({ error: null })
  render(<RiskReviewControl {...ids} acknowledged={false} patientInSession={false} />)
  fireEvent.click(screen.getByRole('button', { name: 'Marcar como revisada' }))
  const save = () => screen.getByRole('button', { name: 'Guardar revisión' }) as HTMLButtonElement
  expect(save().disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Qué has valorado'), { target: { value: '  Hablado por teléfono ' } })
  fireEvent.click(save())
  expect((await screen.findByRole('alert')).textContent).toContain('Recarga la página')
  expect((screen.getByLabelText('Qué has valorado') as HTMLTextAreaElement).value).toContain('Hablado')
  // El error puede pintarse antes de que el botón deje de decir «Guardando…».
  fireEvent.click(await screen.findByRole('button', { name: 'Guardar revisión' }))
  await waitFor(() => expect(screen.queryByLabelText('Qué has valorado')).toBeNull())
  expect(state.rpc).toHaveBeenLastCalledWith('review_risk_event', { p_event_id: ids.eventId, p_action: 'acknowledged', p_note: 'Hablado por teléfono' })
})

it('describe el cambio de puntuación sin interpretarlo', () => {
  expect(changeText(15, 9)).toBe('6 puntos menos que la primera vez')
  expect(changeText(9, 10)).toBe('1 punto más que la primera vez')
})
