import { bandLabel, questionnaireShortLabel } from '../questionnaires/labels'

export interface QuestionnaireResultNoticeInput {
  code: string
  totalScore: number
  severityBand: string
  flags: Array<{ reason: string; itemOrder: number }>
}

/** Secondary scale Pablo signed for each primary one (score ≥ 10). */
const SECONDARY: Record<string, { code: string; label: string }> = {
  PHQ9: { code: 'BDI2', label: 'BDI-II' },
  GAD7: { code: 'BAI', label: 'BAI' },
}
const SECONDARY_THRESHOLD = 10

const NO_REVIEW_PROMISE =
  'Si mencionas la revisión, di que el resultado queda guardado para que un profesional pueda revisarlo más adelante, sin plazo garantizado; no prometas que lo revisará contigo ni cuándo.'

/**
 * One-off instructions for the first reply after a questionnaire is scored.
 *
 * Pure function. A C-SSRS result never carries its own safety instructions
 * here: `buildCrisisNotice` already states them for the same turn, and two
 * blocks giving different orders for the most severe result (offer the 024
 * now / only if asked) is exactly what this module must not reintroduce.
 */
export function buildQuestionnaireResultNotice(input: QuestionnaireResultNoticeInput): string {
  const { code, totalScore, severityBand, flags } = input
  const label = questionnaireShortLabel(code)
  const suicidality = flags.some(flag => flag.reason === 'suicidality' || flag.reason === 'acute_risk')

  if (code === 'CSSRS') {
    return `[RESULTADO DE CUESTIONARIO — C-SSRS]
La persona acaba de contestar el C-SSRS. Sigue el bloque de seguridad C-SSRS de este mismo mensaje: manda sobre cualquier otra instrucción de este turno. Si no apareciera, pregunta directamente cómo está ahora y ofrece la Línea 024 y el 112. Agradece que haya contestado sin felicitarla, no cites puntuación ni banda, no diagnostiques y no cierres la sesión por este resultado. ${NO_REVIEW_PROMISE}

---

`
  }

  const lines = [
    `[RESULTADO DE CUESTIONARIO — ${label}]`,
    `Puntuación: ${totalScore} (${bandLabel(code, severityBand)}).`,
  ]

  if (suicidality) {
    lines.push(
      'ATENCIÓN, ÍTEM 9. Es información nueva: prevalece sobre cualquier indicación de no repetir la pregunta de seguridad o de no ofrecer la Línea 024, aunque hoy haya un cribado negativo o bajo. La persona ha marcado que ha tenido pensamientos de muerte, de suicidio o de hacerse daño. Atiende esto ANTES de explicar el resultado y antes de cualquier otro tema: reconócelo con calma y pregúntale de forma directa si está pensando en suicidarse o en hacerse daño ahora. Si dice que sí, duda o no contesta con claridad, ofrece la Línea 024 y el 112. Si hoy todavía no ha contestado un C-SSRS, propónselo. La respuesta al ítem no demuestra por sí sola intención ni un acto: no des nada por hecho.',
    )
  }

  lines.push(
    `La persona ha completado el cuestionario. Agradécelo con tacto, explícale qué significa en palabras sencillas (sin citar cifras ni bandas y sin decir que es un diagnóstico) y continúa la sesión. ${NO_REVIEW_PROMISE}`,
  )

  const secondary = SECONDARY[code]
  if (secondary && totalScore >= SECONDARY_THRESHOLD && !suicidality) {
    lines.push(
      `Por la puntuación, más adelante puedes ofrecer el ${secondary.label} (\`${secondary.code}\`) para entenderlo con más detalle, hoy o en la próxima sesión. Es una invitación: como máximo un cuestionario de profundización por sesión, y no insistas si prefiere no hacerlo.`,
    )
  }

  return `${lines.join('\n')}

---

`
}
