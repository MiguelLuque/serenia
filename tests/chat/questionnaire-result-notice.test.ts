import { describe, expect, it } from 'vitest'
import { buildCrisisNotice } from '@/lib/shared/chat/crisis-notice'
import { buildQuestionnaireResultNotice } from '@/lib/shared/chat/questionnaire-result-notice'

const notice = (code: string, totalScore: number, severityBand: string, flags: Array<{ reason: string; itemOrder: number }> = []) =>
  buildQuestionnaireResultNotice({ code, totalScore, severityBand, flags })

describe('questionnaire result notice', () => {
  it.each([
    ['acute_risk', [{ reason: 'acute_risk', itemOrder: 7 }]],
    ['acute_risk', [{ reason: 'suicidality', itemOrder: 6 }]],
    ['high_risk', []],
    ['negative', []],
  ])('defers a C-SSRS %s result to the safety block and never makes resources optional', (band, flags) => {
    const text = notice('CSSRS', 3, band, flags)
    expect(text).toContain('Sigue el bloque de seguridad C-SSRS')
    expect(text).not.toContain('si la persona los solicita')
    expect(text).not.toContain('explícale qué significa')
  })

  it.each(['PHQ9', 'BDI2'])('puts a positive item 9 of %s before explaining the score', code => {
    const text = notice(code, 12, 'moderate', [{ reason: 'suicidality', itemOrder: 9 }])
    expect(text.indexOf('ÍTEM 9')).toBeGreaterThan(-1)
    expect(text.indexOf('ÍTEM 9')).toBeLessThan(text.indexOf('explícale qué significa'))
    expect(text).toContain('Línea 024')
    expect(text).toContain('C-SSRS')
    // No further scale competes with the safety question.
    expect(text).not.toContain('puedes ofrecer el')
  })

  it.each(['cssrs_negative', 'cssrs_low_risk'] as const)('states that item 9 outranks the no-repeat rule of %s', kind => {
    const crisis = buildCrisisNotice({ safetyState: { kind, scoredAt: '2026-12-21T10:00:00Z' }, crisis: { detected: false, matchedTerms: [] } })
    expect(crisis).toContain('NO repitas la pregunta textual de seguridad')
    expect(notice('PHQ9', 12, 'moderate', [{ reason: 'suicidality', itemOrder: 9 }])).toContain('prevalece sobre cualquier indicación de no repetir la pregunta de seguridad')
  })

  it.each([['PHQ9', 'BDI-II'], ['GAD7', 'BAI']])('offers the signed deepening scale for %s from ten points', (code, secondary) => {
    expect(notice(code, 9, 'mild')).not.toContain(secondary)
    expect(notice(code, 10, 'moderate')).toContain(secondary)
    expect(notice(code, 10, 'moderate')).toContain('moderado')
  })
})
