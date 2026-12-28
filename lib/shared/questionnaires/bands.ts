import type { LongitudinalCode } from './registry'

/**
 * Range and band starts of the longitudinal scales, only for drawing. Scoring
 * stays in `scoring.ts`; `tests/clinician/clinician-panel-logic.test.ts` keeps both equal.
 */
export const SCORE_SCALES: Record<LongitudinalCode, { max: number; bands: Array<{ from: number; band: string }> }> = {
  PHQ9: { max: 27, bands: [{ from: 0, band: 'minimal' }, { from: 5, band: 'mild' }, { from: 10, band: 'moderate' }, { from: 15, band: 'moderately_severe' }, { from: 20, band: 'severe' }] },
  GAD7: { max: 21, bands: [{ from: 0, band: 'minimal' }, { from: 5, band: 'mild' }, { from: 10, band: 'moderate' }, { from: 15, band: 'severe' }] },
  BDI2: { max: 63, bands: [{ from: 0, band: 'minimal' }, { from: 14, band: 'mild' }, { from: 20, band: 'moderate' }, { from: 29, band: 'severe' }] },
  BAI: { max: 63, bands: [{ from: 0, band: 'minimal' }, { from: 22, band: 'moderate' }, { from: 36, band: 'severe' }] },
}
