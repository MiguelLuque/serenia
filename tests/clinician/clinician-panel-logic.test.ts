import { describe, expect, it } from 'vitest'
import type { InboxRow } from '@/lib/server/clinician/inbox'
import { aggregatePatients } from '@/lib/server/clinician/patients'
import { optionalRead } from '@/lib/server/clinician/optional-read'
import { draftIsUrgent } from '@/lib/server/clinician/urgent-drafts'
import { isReviewOverdue, needsAttentionWithoutReport } from '@/lib/shared/clinician/review-deadline'
import { PROTOCOL_PHASE_TITLES, protocolProgress } from '@/lib/shared/clinician/protocol-progress'
import { renderProtocolPhaseBlock, type ProtocolPhase } from '@/lib/shared/protocol/render-phase'
import { SCORE_SCALES } from '@/lib/shared/questionnaires/bands'
import { LONGITUDINAL_CODES, QUESTIONNAIRE_REGISTRY } from '@/lib/shared/questionnaires/registry'

const now = new Date('2026-12-22T12:00:00Z')
const row = (over: Partial<InboxRow>): InboxRow => ({
  sessionId: 's', userId: 'u', displayName: 'Ficticio', closedAt: '2026-12-22T08:00:00Z', closureReason: 'user_request',
  assessmentStatus: 'draft_ai', hasCrisis: false, topRisk: null, sessionNumber: 1, daysSincePrevious: null,
  trendsByCode: {}, openTasksCount: 0, riskState: 'none', ...over,
})

describe('plazo de revisión', () => {
  it('da 72 horas a los informes normales', () => {
    expect(isReviewOverdue(row({ closedAt: '2026-12-19T12:00:00Z' }), now)).toBe(false)
    expect(isReviewOverdue(row({ closedAt: '2026-12-19T11:59:00Z' }), now)).toBe(true)
  })
  it('pide los urgentes el mismo día de Madrid', () => {
    // 23:30 UTC on the 21st is already the 22nd in Madrid.
    expect(isReviewOverdue(row({ riskState: 'acute', closedAt: '2026-12-21T23:30:00Z' }), now)).toBe(false)
    expect(isReviewOverdue(row({ riskState: 'acute', closedAt: '2026-12-21T22:30:00Z' }), now)).toBe(true)
    expect(isReviewOverdue(row({ hasCrisis: true, closedAt: '2026-12-21T10:00:00Z' }), now)).toBe(true)
  })
  it('trata como urgentes las señales altas y los borradores que ya lo dicen', () => {
    const closedAt = '2026-12-21T10:00:00Z'
    expect(isReviewOverdue(row({ closedAt }), now)).toBe(false)
    expect(isReviewOverdue(row({ closedAt, riskState: 'watch', topRisk: 'high' }), now)).toBe(true)
    expect(isReviewOverdue(row({ closedAt, urgentDraft: true }), now)).toBe(true)
    expect(draftIsUrgent({ suicidality: 'none' }, ['[URGENTE] Posible cuadro psicótico'])).toBe(true)
    expect(draftIsUrgent({ heteroaggression: 'plan' }, [])).toBe(true)
    expect(draftIsUrgent({ suicidality: 'passive', self_harm: 'historic' }, ['[CONSULTA] Valorar'])).toBe(false)
    expect(draftIsUrgent(null, null)).toBe(false)
  })
  it('pide atender el riesgo sin informe hasta que se revisan sus señales', () => {
    const crisis = row({ assessmentStatus: 'requires_manual_review', hasCrisis: true, topRisk: 'critical' })
    expect(needsAttentionWithoutReport(crisis)).toBe(true)
    expect(needsAttentionWithoutReport({ ...crisis, signalsReviewed: true })).toBe(false)
    expect(needsAttentionWithoutReport({ ...crisis, assessmentStatus: 'draft_ai' })).toBe(false)
    expect(needsAttentionWithoutReport(row({ assessmentStatus: 'requires_manual_review' }))).toBe(false)
  })
  it('nunca reclama lo ya revisado ni lo que no tiene informe que revisar', () => {
    const old = '2026-12-01T10:00:00Z'
    for (const assessmentStatus of ['reviewed_confirmed', 'reviewed_modified', 'rejected', null, 'requires_manual_review'] as const)
      expect(isReviewOverdue(row({ closedAt: old, assessmentStatus }), now)).toBe(false)
  })
})

describe('progreso del protocolo', () => {
  const at = (closedCount: number, lastClosedAt = '2026-12-20T12:00:00Z', hasOpenSession = false) =>
    protocolProgress({ closedCount, lastClosedAt, hasOpenSession }, now)
  it('distingue protocolo, última sesión y mantenimiento', () => {
    expect(at(0)).toMatchObject({ stage: 'not_started', next: { number: 1 } })
    expect(at(2)).toMatchObject({ stage: 'in_protocol', completed: 2, next: { number: 3, title: 'Pensamientos automáticos' } })
    expect(at(8)).toMatchObject({ stage: 'just_finished', next: null })
    expect(at(10)).toMatchObject({ stage: 'maintenance', completed: 8, maintenance: 2 })
  })
  it('avisa de semana saltada pasados diez días, salvo en sesión o al terminar', () => {
    expect(at(2, '2026-12-12T12:00:00Z').skippedWeek).toBe(false)
    expect(at(2, '2026-12-11T12:00:00Z').skippedWeek).toBe(true)
    expect(at(2, '2026-12-11T12:00:00Z', true).skippedWeek).toBe(false)
    expect(at(8, '2026-12-01T12:00:00Z').skippedWeek).toBe(false)
  })
  it('usa los mismos títulos que el protocolo del chat', () => {
    PROTOCOL_PHASE_TITLES.forEach((title, i) =>
      expect(renderProtocolPhaseBlock((i + 1) as ProtocolPhase)).toContain(`Sesión ${i + 1}: ${title}]`))
  })
})

it('las bandas dibujadas coinciden con el scorer en cada puntuación posible', () => {
  const items = { PHQ9: 9, GAD7: 7, BDI2: 21, BAI: 21 }
  for (const code of LONGITUDINAL_CODES) {
    const { max, bands } = SCORE_SCALES[code]
    expect(max).toBe(items[code] * 3)
    for (let total = 0; total <= max; total++) {
      const answers = Array.from({ length: items[code] }, (_, i) => Math.min(3, Math.max(0, total - i * 3)))
      expect(bands.findLast(b => b.from <= total)!.band).toBe(QUESTIONNAIRE_REGISTRY[code].scorer(answers).severityBand)
    }
  }
})

it('agrupa las sesiones por paciente con el riesgo de la más reciente', () => {
  const patients = aggregatePatients([
    row({ sessionId: 'a', closedAt: '2026-12-01T10:00:00Z', riskState: 'acute' }),
    row({ sessionId: 'b', closedAt: '2026-12-10T10:00:00Z', riskState: 'watch', assessmentStatus: 'reviewed_confirmed' }),
    row({ sessionId: 'c', userId: 'v', closedAt: '2026-12-15T10:00:00Z' }),
  ])
  expect(patients.map(p => p.userId)).toEqual(['v', 'u'])
  expect(patients[1]).toMatchObject({ closedSessionCount: 2, lastClosedAt: '2026-12-10T10:00:00Z', riskState: 'watch', pendingReviews: 1 })
})

it('una tabla que aún no existe no rompe la ficha y se distingue de no tener datos', async () => {
  expect(await optionalRead('x', Promise.resolve({ data: null, error: { code: 'PGRST205' } }))).toEqual({ state: 'missing', rows: [] })
  expect(await optionalRead('x', Promise.resolve({ data: [], error: null }))).toEqual({ state: 'ok', rows: [] })
  expect(await optionalRead('x', Promise.reject(new Error('red')))).toEqual({ state: 'failed', rows: [] })
})
