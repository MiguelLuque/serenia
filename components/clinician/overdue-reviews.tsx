import type { InboxRow } from '@/lib/server/clinician/inbox'
import { isReviewOverdue, isUrgentReview } from '@/lib/shared/clinician/review-deadline'

/** Reminder of reports past the agreed review time. Nothing when up to date. */
export function OverdueReviews({ rows, hasMore, now = new Date() }: { rows: InboxRow[]; hasMore: boolean; now?: Date }) {
  const overdue = rows.filter(row => isReviewOverdue(row, now))
  if (overdue.length === 0) return null
  const urgent = overdue.filter(isUrgentReview).length
  const one = overdue.length === 1
  return (
    <section aria-labelledby="overdue-heading" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 id="overdue-heading" className="text-base font-semibold">
        {hasMore ? 'Al menos ' : ''}{overdue.length} {one ? 'informe lleva' : 'informes llevan'} más tiempo del previsto sin revisar
      </h2>
      <p className="mt-1">
        {urgent > 0 && <strong className="font-semibold">{urgent} {urgent === 1 ? 'es urgente' : 'son urgentes'}. </strong>}
        El plazo acordado es el mismo día para los urgentes y 48 horas para el resto. En la lista aparecen como «Fuera de plazo».
      </p>
    </section>
  )
}
