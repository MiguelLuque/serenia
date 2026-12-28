import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/shared/supabase/types'
import { AssessmentSchema, type AssessmentSummary } from '@/lib/server/assessments/generator'
import { getPatientDetail, type PatientDetail } from './patient'

export type ReviewedSession = {
  sessionId: string
  /** Position among all closed sessions of the patient. */
  number: number
  closedAt: string
  summary: AssessmentSummary
}

export type EvolutionReport = {
  detail: PatientDetail
  sessions: ReviewedSession[]
  /** Closed sessions left out because no professional has validated their report. */
  excludedCount: number
  /** Reviewed sessions whose stored report no longer validates. */
  unreadableCount: number
}

/** Built from reports a professional has reviewed; AI drafts never enter it. */
export async function getEvolutionReport(supabase: SupabaseClient<Database>, userId: string): Promise<EvolutionReport> {
  const [detail, assessments] = await Promise.all([
    getPatientDetail(supabase, userId),
    supabase.from('assessments').select('session_id, summary_json, created_at')
      .eq('user_id', userId).eq('assessment_type', 'closure')
      .in('status', ['reviewed_confirmed', 'reviewed_modified'])
      .order('created_at', { ascending: false }),
  ])
  if (assessments.error) throw assessments.error
  const latest = new Map<string, unknown>()
  for (const row of assessments.data ?? []) {
    if (row.session_id && !latest.has(row.session_id)) latest.set(row.session_id, row.summary_json)
  }
  const closed = detail.sessions
    .flatMap(s => (s.closedAt ? [{ id: s.id, closedAt: s.closedAt, status: s.assessmentStatus }] : []))
    .sort((a, b) => new Date(a.closedAt).getTime() - new Date(b.closedAt).getTime())
  let unreadableCount = 0
  const sessions = closed.flatMap((session, index): ReviewedSession[] => {
    // A newer draft or rejection replaces the older reviewed report.
    if (session.status !== 'reviewed_confirmed' && session.status !== 'reviewed_modified') return []
    const parsed = AssessmentSchema.safeParse(latest.get(session.id))
    if (!parsed.success) { unreadableCount += 1; return [] }
    return [{ sessionId: session.id, number: index + 1, closedAt: session.closedAt, summary: parsed.data }]
  })
  return { detail, sessions, excludedCount: closed.length - sessions.length - unreadableCount, unreadableCount }
}
