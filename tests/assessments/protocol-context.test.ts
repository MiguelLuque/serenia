import { describe, expect, it } from 'vitest'
import { finalizeGeneratedSummary, loadReportProtocolContext } from '@/lib/server/assessments/protocol-context'
import { AssessmentSchema } from '@/lib/server/assessments/generator'

function countingClient(count: number | null, error: Error | null = null) {
  const query: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'lte']) query[method] = () => query
  query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ count, error }).then(resolve)
  return { from: () => query } as unknown as Parameters<typeof loadReportProtocolContext>[0]
}
const session = (protocol_phase: number | null) => ({ user_id: 'u', closed_at: '2026-12-01T10:00:00Z', protocol_phase })
const summary = AssessmentSchema.parse({
  chief_complaint: '', presenting_issues: [], mood_affect: '', cognitive_patterns: [], questionnaires: [], areas_for_exploration: [],
  preliminary_impression: '', recommended_actions_for_clinician: ['[SEGUIMIENTO] Revisar'], patient_facing_summary: '',
  risk_assessment: { suicidality: 'none', self_harm: 'none', notes: '' },
})

describe('report protocol context', () => {
  it('tells the clinician that the eighth session was the last one, once', async () => {
    const protocol = await loadReportProtocolContext(countingClient(8), session(8))
    expect(protocol).toMatchObject({ phase: 8, isLastSession: true })
    const actions = finalizeGeneratedSummary(summary, protocol, []).recommended_actions_for_clinician
    expect(actions.filter(action => action.includes('Última sesión'))).toHaveLength(1)
    const already = { ...summary, recommended_actions_for_clinician: ['[CONSULTA] Última sesión del protocolo'] }
    expect(finalizeGeneratedSummary(already, protocol, []).recommended_actions_for_clinician).toHaveLength(1)
  })

  it('treats sessions after the eighth as maintenance, not as phase 8 again', async () => {
    expect(await loadReportProtocolContext(countingClient(9), session(8))).toMatchObject({ phase: null, isLastSession: false })
  })

  it('claims nothing when the phase or the count is unknown', async () => {
    expect(await loadReportProtocolContext(countingClient(null), session(null))).toMatchObject({ phase: null, isLastSession: false })
    expect(await loadReportProtocolContext(countingClient(null), session(8))).toMatchObject({ phase: 8, isLastSession: false })
    await expect(loadReportProtocolContext(countingClient(null, new Error('db')), session(8))).rejects.toThrow('db')
  })
})
