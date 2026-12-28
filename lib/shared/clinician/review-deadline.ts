import type { AssessmentStatus } from '@/lib/shared/clinician/assessment-labels'

/**
 * Review times signed by Pablo (docs/architecture/decisions.md, «SLA del
 * clínico»): urgent reports the same day, everything else within 72 hours.
 */
export const REVIEW_WINDOW_HOURS = 72

export type ReviewDeadlineInput = {
  closedAt: string | null
  assessmentStatus: AssessmentStatus | null
  hasCrisis: boolean
  riskState: 'none' | 'watch' | 'active' | 'acute'
  topRisk: 'low' | 'moderate' | 'high' | 'critical' | null
  urgentDraft?: boolean
  signalsReviewed?: boolean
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

/**
 * A session with risk and no report still needs a person to read it. There is
 * no report to review, so it clears once its risk signals are all reviewed.
 */
export function needsAttentionWithoutReport(row: ReviewDeadlineInput): boolean {
  return lacksReport(row.assessmentStatus) && isUrgentReview(row) && !row.signalsReviewed
}

/** Urgent: closed on an earlier Madrid day. Otherwise: closed over 72 h ago. */
export function isReviewOverdue(row: ReviewDeadlineInput, now: Date = new Date()): boolean {
  if (!row.closedAt || !isPendingReview(row.assessmentStatus) || lacksReport(row.assessmentStatus)) return false
  const closed = new Date(row.closedAt)
  if (isUrgentReview(row)) return MADRID_DAY.format(closed) < MADRID_DAY.format(now)
  return now.getTime() - closed.getTime() > REVIEW_WINDOW_HOURS * 3_600_000
}
