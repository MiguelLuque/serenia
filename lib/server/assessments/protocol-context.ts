import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/shared/supabase/types'
import { renderProtocolPhaseBlock, type ProtocolPhase } from '@/lib/shared/protocol/render-phase'
import type { AssessmentSummary } from './generator'

const LAST_PHASE = 8
const LAST_SESSION_ACTION =
  '[CONSULTA] Última sesión del protocolo de ocho: decidir mantenimiento, alta o reinicio con criterio clínico.'

export type ReportProtocolContext = {
  /** Text for the `## Sesión actual` section of the report input. */
  block: string
  phase: ProtocolPhase | null
  isLastSession: boolean
}

type SessionProtocolRow = { user_id: string; closed_at?: string | null; protocol_phase?: number | null }

/**
 * Protocol phase of the session being reported, read from the database.
 *
 * `protocol_phase` stays at 8 for every session after the eighth, so the count
 * of sessions closed up to this one tells the last session of the protocol
 * from maintenance. An unknown count claims neither.
 */
export async function loadReportProtocolContext(
  supabase: SupabaseClient<Database>,
  session: SessionProtocolRow,
): Promise<ReportProtocolContext> {
  const raw = session.protocol_phase
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > LAST_PHASE) {
    return { block: 'Fase del protocolo: no consta.', phase: null, isLastSession: false }
  }
  const phase = raw as ProtocolPhase
  if (phase < LAST_PHASE) return { block: renderProtocolPhaseBlock(phase), phase, isLastSession: false }

  let closedCount: number | null = null
  if (session.closed_at) {
    const { count, error } = await supabase
      .from('clinical_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', session.user_id)
      .eq('status', 'closed')
      .lte('closed_at', session.closed_at)
    if (error) throw error
    closedCount = count ?? null
  }
  if (closedCount !== null && closedCount > LAST_PHASE) {
    return {
      block: 'Sesión de mantenimiento, posterior a las ocho del protocolo. No hay fase que valorar: `protocol_coverage` es `null`.',
      phase: null,
      isLastSession: false,
    }
  }
  return { block: renderProtocolPhaseBlock(phase), phase, isLastSession: closedCount === LAST_PHASE }
}

/**
 * Join the model output with the facts the model does not decide: scored
 * questionnaires, protocol phase and the notice that the protocol has ended.
 */
export function finalizeGeneratedSummary(
  summary: Omit<AssessmentSummary, 'protocol_phase'>,
  protocol: ReportProtocolContext,
  questionnaires: AssessmentSummary['questionnaires'],
): AssessmentSummary {
  const actions = summary.recommended_actions_for_clinician
  const mentionsEnd = actions.some(action => /última sesión del protocolo/i.test(action))
  return {
    ...summary,
    questionnaires,
    protocol_phase: protocol.phase,
    recommended_actions_for_clinician: protocol.isLastSession && !mentionsEnd ? [...actions, LAST_SESSION_ACTION] : actions,
  }
}
