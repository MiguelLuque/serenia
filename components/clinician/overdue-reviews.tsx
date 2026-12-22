import type { InboxRow } from '@/lib/server/clinician/inbox'
import { isReviewOverdue, isUrgentReview, lacksReport, needsAttentionWithoutReport, REVIEW_WINDOW_HOURS } from '@/lib/shared/clinician/review-deadline'

/**
 * Reminder of reports past the agreed review time. Sessions without a report
 * go apart: there is nothing to mark as reviewed. Those with risk ask for
 * attention until their signals are reviewed in the patient's file.
 */
export function OverdueReviews({ rows, hasMore, draftsChecked = true, now = new Date() }: {
  rows: InboxRow[]
  hasMore: boolean
  /** False when the urgency of drafts or sessions without a report could not be read. */
  draftsChecked?: boolean
  now?: Date
}) {
  const overdue = rows.filter(row => isReviewOverdue(row, now))
  const urgent = overdue.filter(isUrgentReview).length
  const unattended = rows.filter(needsAttentionWithoutReport).length
  const withoutReport = rows.filter(row => lacksReport(row.assessmentStatus)).length - unattended
  const atLeast = hasMore ? 'Al menos ' : ''
  return (
    <>
      {unattended > 0 && (
        <section aria-labelledby="unattended-heading" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <h2 id="unattended-heading" className="text-base font-semibold">
            {atLeast}{unattended} {unattended === 1 ? 'sesión con riesgo no tiene' : 'sesiones con riesgo no tienen'} informe
          </h2>
          <p className="mt-1">
            Lee la transcripción o regenera el informe. En la lista aparecen como «Riesgo por atender» hasta que marques sus señales como revisadas en la ficha del paciente.
          </p>
        </section>
      )}
      {overdue.length > 0 && (
        <section aria-labelledby="overdue-heading" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <h2 id="overdue-heading" className="text-base font-semibold">
            {atLeast}{overdue.length} {overdue.length === 1 ? 'informe lleva' : 'informes llevan'} más tiempo del previsto sin revisar
          </h2>
          <p className="mt-1">
            {urgent > 0 && <strong className="font-semibold">{urgent} {urgent === 1 ? 'es urgente' : 'son urgentes'}. </strong>}
            El plazo acordado es el mismo día para los urgentes y {REVIEW_WINDOW_HOURS} horas para el resto. En la lista aparecen como «Fuera de plazo».
          </p>
        </section>
      )}
      {!draftsChecked && <p role="alert" className="text-sm text-red-800">No se pudo comprobar del todo qué sesiones son urgentes. Recarga para reintentar.</p>}
      {withoutReport > 0 && (
        <p className="text-sm text-muted-foreground">
          {atLeast}{withoutReport} {withoutReport === 1 ? 'sesión sin riesgo por atender no tiene' : 'sesiones sin riesgo por atender no tienen'} informe, por ser muy cortas o por un fallo al generarlo. Puedes leer su transcripción o regenerar el informe.
        </p>
      )}
    </>
  )
}
