import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/shared/supabase/types'
import { isPendingReview, lacksReport } from '@/lib/shared/clinician/review-deadline'
import type { InboxRow } from './inbox'

/** Signed as same-day: ideation, aggression plan or an [URGENTE] action. */
export function draftIsUrgent(risk: unknown, actions: unknown): boolean {
  const r = (risk && typeof risk === 'object' ? risk : {}) as Record<string, unknown>
  return r.suicidality === 'active' || r.suicidality === 'acute' || r.self_harm === 'current' || r.heteroaggression === 'plan'
    || (Array.isArray(actions) && actions.some(a => typeof a === 'string' && a.includes('[URGENTE]')))
}

/**
 * Risk state only reads validated reports, so an unreviewed draft that already
 * says «urgente» has to be read here. Throws: callers must say it was not checked.
 */
export async function markUrgentDrafts(supabase: SupabaseClient<Database>, rows: InboxRow[]): Promise<InboxRow[]> {
  const ids = rows.filter(row => row.assessmentStatus && isPendingReview(row.assessmentStatus)).map(row => row.sessionId)
  if (ids.length === 0) return rows
  const { data, error } = await supabase.from('assessments')
    .select('session_id, risk:summary_json->risk_assessment, actions:summary_json->recommended_actions_for_clinician')
    .eq('assessment_type', 'closure').in('status', ['draft_ai', 'pending_clinician_review']).in('session_id', ids)
  if (error) throw error
  const urgent = new Set((data ?? []).filter(row => draftIsUrgent(row.risk, row.actions)).map(row => row.session_id))
  return rows.map(row => (urgent.has(row.sessionId) ? { ...row, urgentDraft: true } : row))
}

/** Throws like `markUrgentDrafts`. Without this mark a session keeps asking for attention. */
export async function markReviewedSignals(supabase: SupabaseClient<Database>, rows: InboxRow[]): Promise<InboxRow[]> {
  const ids = rows.filter(row => lacksReport(row.assessmentStatus)).map(row => row.sessionId)
  if (ids.length === 0) return rows
  const { data, error } = await supabase.from('risk_events').select('session_id, status').in('session_id', ids)
  if (error) throw error
  const pending = new Set((data ?? []).filter(event => event.status === 'open' || event.status === 'escalated').map(event => event.session_id))
  const reviewed = new Set((data ?? []).map(event => event.session_id).filter(id => !pending.has(id)))
  return rows.map(row => (reviewed.has(row.sessionId) ? { ...row, signalsReviewed: true } : row))
}
