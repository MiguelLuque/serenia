import { getDefinition } from './registry'

/**
 * Spanish wording for the band and flag codes stored by the scorers. The
 * codes stay canonical in the database and in the report; people read these.
 */
const BAND_LABELS: Record<string, string> = {
  minimal: 'mínimo',
  mild: 'leve',
  moderate: 'moderado',
  moderately_severe: 'moderadamente severo',
  severe: 'severo',
  negative: 'negativo',
  low_risk: 'riesgo bajo',
  moderate_risk: 'riesgo moderado',
  high_risk: 'riesgo alto',
  acute_risk: 'riesgo agudo',
}

/** `positive` only exists in historic ASQ reports. Unknown codes stay visible. */
export function bandLabel(code: string, band: string): string {
  if (code === 'ASQ' && band === 'positive') return 'positivo'
  return BAND_LABELS[band] ?? band
}

export function questionnaireShortLabel(code: string): string {
  return getDefinition(code)?.shortLabel ?? code
}

/**
 * What a stored flag means, by instrument and item. Item 9 of PHQ-9 and
 * BDI-II ask different things, and C-SSRS item 7 is the «últimos 3 meses»
 * follow-up of item 6.
 */
export function flagLabel(code: string, flag: { itemOrder: number; reason: string }): string {
  if (code === 'PHQ9' && flag.itemOrder === 9) return 'Ítem 9: pensamientos de muerte o de hacerse daño'
  if (code === 'BDI2' && flag.itemOrder === 9) return 'Ítem 9: pensamientos o deseos de suicidio'
  if (code === 'CSSRS') {
    if (flag.itemOrder === 5) return 'Ítem 5: plan específico con intención'
    if (flag.itemOrder === 6) return 'Ítem 6: conducta suicida alguna vez en la vida'
    if (flag.itemOrder === 7) return 'Ítem 6b: conducta suicida en los últimos 3 meses'
  }
  if (flag.reason === 'suicidality') return `Ítem ${flag.itemOrder}: señal de ideación suicida`
  if (flag.reason === 'acute_risk') return `Ítem ${flag.itemOrder}: señal de riesgo agudo`
  return `Ítem ${flag.itemOrder}: ${flag.reason}`
}
