import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/shared/supabase/types'
import type { PatientRiskState } from '@/lib/server/risk-rules'
import { isPendingReview } from '@/lib/shared/clinician/review-deadline'
import { getClinicianInboxPage, type InboxRow } from './inbox'

export type ClinicianPatientRow = {
  userId: string
  displayName: string | null
  closedSessionCount: number
  lastClosedAt: string | null
  riskState: PatientRiskState
  pendingReviews: number
}

const MAX_PAGES = 20

/** One row per patient; risk is the state shown for their latest session. */
export function aggregatePatients(rows: InboxRow[]): ClinicianPatientRow[] {
  const time = (iso: string | null) => (iso ? new Date(iso).getTime() : -Infinity)
  const byUser = new Map<string, ClinicianPatientRow>()
  for (const row of rows) {
    const current = byUser.get(row.userId) ?? {
      userId: row.userId, displayName: row.displayName, closedSessionCount: 0, lastClosedAt: null,
      riskState: row.riskState, pendingReviews: 0,
    }
    if (time(row.closedAt) > time(current.lastClosedAt)) {
      current.lastClosedAt = row.closedAt
      current.riskState = row.riskState
    }
    current.closedSessionCount += 1
    if (isPendingReview(row.assessmentStatus)) current.pendingReviews += 1
    byUser.set(row.userId, current)
  }
  return [...byUser.values()].sort((a, b) => time(b.lastClosedAt) - time(a.lastClosedAt))
}

/**
 * Patients with at least one closed session, built from the same prioritized
 * inbox rows so risk and pending counts always match the inbox. `truncated`
 * says that older low-priority sessions were left out.
 */
export async function getClinicianPatients(
  supabase: SupabaseClient<Database>,
): Promise<{ patients: ClinicianPatientRow[]; inSession: Set<string>; truncated: boolean }> {
  const rows = new Map<string, InboxRow>()
  let hasMore = true
  for (let page = 1; hasMore && page <= MAX_PAGES; page++) {
    const result = await getClinicianInboxPage(supabase, { page, pendingOnly: false })
    // Keyed by session: a session closing between pages can shift the offset.
    for (const row of result.rows) rows.set(row.sessionId, row)
    hasMore = result.hasMore
  }
  const { data: open, error } = await supabase.from('clinical_sessions').select('user_id').neq('status', 'closed').limit(1000)
  if (error) throw error
  return {
    patients: aggregatePatients([...rows.values()]),
    inSession: new Set((open ?? []).map(session => session.user_id)),
    truncated: hasMore,
  }
}
