export const PROTOCOL_SESSIONS = 8

/** Signed cadence is weekly; past ten days Serenia treats a week as skipped. */
export const SKIPPED_WEEK_DAYS = 10

/** Short names of the eight sessions, as in `lib/shared/protocol/render-phase.ts`. */
export const PROTOCOL_PHASE_TITLES = [
  'Evaluación, alianza y psicoeducación',
  'Activación conductual',
  'Pensamientos automáticos',
  'Regulación emocional y aceptación',
  'Exposición y conducta opuesta',
  'Rumiación, preocupación y autocrítica',
  'Valores, identidad y plan de vida breve',
  'Prevención de recaídas y cierre',
] as const

export type ProtocolProgress = {
  completed: number
  /** Sessions closed after the eighth. */
  maintenance: number
  stage: 'not_started' | 'in_protocol' | 'just_finished' | 'maintenance'
  next: { number: number; title: string } | null
  daysSinceLast: number | null
  skippedWeek: boolean
}

export function daysSince(iso: string | null, now: Date = new Date()): number | null {
  if (!iso) return null
  const ms = now.getTime() - new Date(iso).getTime()
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 86_400_000)) : null
}

/** Every closed session counts, the same rule that assigns `protocol_phase`. */
export function protocolProgress(
  input: { closedCount: number; lastClosedAt: string | null; hasOpenSession: boolean },
  now: Date = new Date(),
): ProtocolProgress {
  const { closedCount } = input
  const completed = Math.min(closedCount, PROTOCOL_SESSIONS)
  const daysSinceLast = daysSince(input.lastClosedAt, now)
  return {
    completed,
    maintenance: Math.max(0, closedCount - PROTOCOL_SESSIONS),
    stage: closedCount === 0 ? 'not_started'
      : closedCount < PROTOCOL_SESSIONS ? 'in_protocol'
      : closedCount === PROTOCOL_SESSIONS ? 'just_finished' : 'maintenance',
    next: closedCount < PROTOCOL_SESSIONS
      ? { number: closedCount + 1, title: PROTOCOL_PHASE_TITLES[closedCount]! }
      : null,
    daysSinceLast,
    skippedWeek: closedCount > 0 && closedCount < PROTOCOL_SESSIONS && !input.hasOpenSession
      && daysSinceLast !== null && daysSinceLast > SKIPPED_WEEK_DAYS,
  }
}
