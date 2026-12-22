import type { InboxRow } from '@/lib/server/clinician/inbox'
import { isReviewOverdue, isUrgentReview, lacksReport } from '@/lib/shared/clinician/review-deadline'

/**
 * Reminder of reports past the agreed review time. Sessions without a report
 * go apart: they cannot be marked as reviewed, so they would never clear.
 */
export function OverdueReviews({ rows, hasMore, draftsChecked = true, now = new Date() }: {
  rows: InboxRow[]
  hasMore: boolean
  /** False when the urgency written in the drafts could not be read. */
  draftsChecked?: boolean
  now?: Date
}) {
  const overdue = rows.filter(row => isReviewOverdue(row, now))
  const urgent = overdue.filter(isUrgentReview).length
  const withoutReport = rows.filter(row => lacksReport(row.assessmentStatus))
  const withoutReportUrgent = withoutReport.filter(isUrgentReview).length
  const atLeast = hasMore ? 'Al menos ' : ''
  return (
    <>
      {overdue.length > 0 && (
        <section aria-labelledby="overdue-heading" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <h2 id="overdue-heading" className="text-base font-semibold">
            {atLeast}{overdue.length} {overdue.length === 1 ? 'informe lleva' : 'informes llevan'} más tiempo del previsto sin revisar
          </h2>
          <p className="mt-1">
            {urgent > 0 && <strong className="font-semibold">{urgent} {urgent === 1 ? 'es urgente' : 'son urgentes'}. </strong>}
            El plazo acordado es el mismo día para los urgentes y 48 horas para el resto. En la lista aparecen como «Fuera de plazo».
          </p>
        </section>
      )}
      {!draftsChecked && <p role="alert" className="text-sm text-red-800">No se pudo comprobar si algún borrador es urgente. Recarga para reintentar.</p>}
      {withoutReport.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {atLeast}{withoutReport.length} {withoutReport.length === 1 ? 'sesión no tiene' : 'sesiones no tienen'} informe, por ejemplo por ser muy cortas. Revisa su transcripción.
          {withoutReportUrgent > 0 && <strong className="font-semibold text-red-800"> {withoutReportUrgent} {withoutReportUrgent === 1 ? 'tiene' : 'tienen'} riesgo asociado.</strong>}
        </p>
      )}
    </>
  )
}
