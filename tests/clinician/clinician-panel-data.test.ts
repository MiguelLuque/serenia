import { createClient } from '@supabase/supabase-js'
import { expect, it } from 'vitest'
import { getEvolutionReport } from '@/lib/server/clinician/evolution-report'
import { getSessionQuestionnaireAnswers } from '@/lib/server/clinician/questionnaire-answers'
import { markReviewedSignals, markUrgentDrafts } from '@/lib/server/clinician/urgent-drafts'
import type { InboxRow } from '@/lib/server/clinician/inbox'
import type { Database } from '@/lib/shared/supabase/types'

function client(tables: Record<string, unknown>) {
  return createClient<Database>('https://synthetic.invalid', 'synthetic-key', { global: { fetch: async input => {
    const table = new URL(String(input instanceof Request ? input.url : input)).pathname.split('/').at(-1)!
    if (tables[table] === 'missing') return new Response(JSON.stringify({ code: 'PGRST205', message: 'missing' }), { status: 404 })
    return new Response(JSON.stringify(tables[table] ?? []), { status: 200, headers: { 'Content-Type': 'application/json' } })
  } } })
}

const yesNo = [{ value: 0, label: 'No' }, { value: 1, label: 'Sí' }]
const answer = (order_index: number, answer_numeric: number, options_json: unknown = yesNo, answer_raw = String(answer_numeric)) =>
  ({ answer_raw, answer_numeric, questionnaire_items: { order_index, prompt: `Pregunta ${order_index}`, options_json } })

it('no convierte en «No» las preguntas del C-SSRS que nunca se mostraron', async () => {
  const [result] = await getSessionQuestionnaireAnswers(client({ questionnaire_instances: [{
    id: 'i', scored_at: '2026-12-01T10:00:00Z', questionnaire_definitions: { code: 'CSSRS' },
    questionnaire_results: { total_score: 1, severity_band: 'acute_risk', flags_json: [{ itemOrder: 6, reason: 'acute_risk' }] },
    questionnaire_answers: [7, 6, 5, 4, 3, 2, 1].map(order => answer(order, order === 6 ? 1 : 0)),
  }] }), 's')
  expect(result!.items.map(i => i.order)).toEqual([1, 2, 3, 4, 5, 6, 7])
  expect(result!.items.map(i => i.answer)).toEqual(['No', 'No', null, null, null, 'Sí', 'No'])
  expect(result!.items.filter(i => i.flagged).map(i => i.order)).toEqual([6])
})

it('no oculta un «sí» que contradice las reglas de salto', async () => {
  const [result] = await getSessionQuestionnaireAnswers(client({ questionnaire_instances: [{
    id: 'i', scored_at: null, questionnaire_definitions: { code: 'CSSRS' },
    questionnaire_results: { total_score: 1, severity_band: 'acute_risk', flags_json: [] },
    questionnaire_answers: [answer(2, 0), answer(5, 1)],
  }] }), 's')
  expect(result!.items.map(i => i.answer)).toEqual(['No', 'Sí'])
})

it('muestra la opción exacta aunque dos compartan valor, y ambas si solo consta el número', async () => {
  const options = [{ value: 0, label: 'Igual' }, { value: 1, label: 'Duermo más' }, { value: 1, label: 'Duermo menos' }]
  const [result] = await getSessionQuestionnaireAnswers(client({ questionnaire_instances: [{
    id: 'i', scored_at: null, questionnaire_definitions: { code: 'BDI2' },
    questionnaire_results: { total_score: 2, severity_band: 'minimal', flags_json: [] },
    questionnaire_answers: [answer(16, 1, options, 'Duermo menos'), answer(18, 1, options)],
  }] }), 's')
  expect(result!.items.map(i => i.answer)).toEqual(['Duermo menos', 'Duermo más / Duermo menos'])
})

const summary = (chief_complaint: string) => ({
  chief_complaint, presenting_issues: [], mood_affect: '', cognitive_patterns: [], questionnaires: [], areas_for_exploration: [],
  preliminary_impression: '', recommended_actions_for_clinician: [], patient_facing_summary: '',
  risk_assessment: { suicidality: 'none', self_harm: 'none', notes: '' },
})

it('el informe de evolución solo incluye sesiones revisadas y cuenta las que faltan', async () => {
  const report = await getEvolutionReport(client({
    user_profiles: { user_id: 'u', display_name: 'Ficticio', informal_name: null, birth_date: null },
    clinical_sessions: [1, 2, 3].map(n => ({ id: `s${n}`, status: 'closed', opened_at: `2026-12-0${n}T09:00:00Z`, closed_at: `2026-12-0${n}T10:00:00Z`, closure_reason: null })),
    // The same mocked rows answer both reads; the status map decides.
    assessments: [
      { session_id: 's1', status: 'reviewed_confirmed', summary_json: summary('Revisado'), created_at: '2026-12-01T11:00:00Z' },
      { session_id: 's3', status: 'draft_ai', summary_json: summary('Borrador'), created_at: '2026-12-03T11:00:00Z' },
    ],
    risk_event_reviews: 'missing', patient_mood_checkins: 'missing', patient_task_reports: 'missing',
  }), 'u')
  expect(report.sessions.map(s => [s.number, s.summary.chief_complaint])).toEqual([[1, 'Revisado']])
  expect(report.excludedCount).toBe(2)
  expect(report.detail).toMatchObject({ riskReviewState: 'missing', mood: { state: 'missing' }, protocol: { completed: 3 } })
})

const inboxRow = (sessionId: string, assessmentStatus: InboxRow['assessmentStatus']) => ({ sessionId, assessmentStatus }) as InboxRow

it('marca los borradores que ya dicen urgente y avisa si no pudo leerlos', async () => {
  const rows = [inboxRow('a', 'draft_ai'), inboxRow('b', 'draft_ai')]
  const marked = await markUrgentDrafts(client({ assessments: [
    { session_id: 'a', risk: { suicidality: 'active' }, actions: [] }, { session_id: 'b', risk: { suicidality: 'none' }, actions: [] },
  ] }), rows)
  expect(marked.map(r => r.urgentDraft)).toEqual([true, undefined])
  await expect(markUrgentDrafts(client({ assessments: 'missing' }), rows)).rejects.toBeTruthy()
})

it('solo da por atendida una sesión sin informe si todas sus señales están revisadas', async () => {
  const rows = ['todas', 'alguna', 'ninguna'].map(id => inboxRow(id, 'requires_manual_review'))
  const marked = await markReviewedSignals(client({ risk_events: [
    { session_id: 'todas', status: 'acknowledged' }, { session_id: 'alguna', status: 'acknowledged' }, { session_id: 'alguna', status: 'open' },
  ] }), rows)
  expect(marked.map(r => r.signalsReviewed)).toEqual([true, undefined, undefined])
})
