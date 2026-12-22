import type { AssessmentStatus } from '@/lib/shared/clinician/assessment-labels'

/**
 * Review times signed by Pablo (handoff plan 8, decisión 6): urgent reports the
 * same day, everything else within 48 hours.
 */
export const REVIEW_WINDOW_HOURS = 48

export type ReviewDeadlineInput = {
  closedAt: string | null
  assessmentStatus: AssessmentStatus | null
  hasCrisis: boolean
  riskState: 'none' | 'watch' | 'active' | 'acute'
  topRisk: 'low' | 'moderate' | 'high' | 'critical' | null
  urgentDraft?: boolean
}

const MADRID_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' })

export function isPendingReview(status: AssessmentStatus | null): boolean {
  return status === null || status === 'draft_ai' || status === 'pending_clinician_review' || status === 'requires_manual_review'
}

/** No report exists, so there is nothing the professional can mark as reviewed. */
export function lacksReport(status: AssessmentStatus | null): boolean {
  return status === null || status === 'requires_manual_review'
}

export function isUrgentReview(row: Pick<ReviewDeadlineInput, 'hasCrisis' | 'riskState' | 'topRisk' | 'urgentDraft'>): boolean {
  return row.hasCrisis || row.riskState === 'active' || row.riskState === 'acute'
    || row.topRisk === 'high' || row.topRisk === 'critical' || row.urgentDraft === true
}

/** Urgent: closed on an earlier Madrid day. Otherwise: closed over 48 h ago. */
export function isReviewOverdue(row: ReviewDeadlineInput, now: Date = new Date()): boolean {
  if (!row.closedAt || !isPendingReview(row.assessmentStatus) || lacksReport(row.assessmentStatus)) return false
  const closed = new Date(row.closedAt)
  if (isUrgentReview(row)) return MADRID_DAY.format(closed) < MADRID_DAY.format(now)
  return now.getTime() - closed.getTime() > REVIEW_WINDOW_HOURS * 3_600_000
}
