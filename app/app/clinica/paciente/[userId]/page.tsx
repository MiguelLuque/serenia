import { PageHeader } from '@/components/brand/page-header'
import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { createAuthenticatedClient } from '@/lib/server/supabase/server'
import { getPatientDetail } from '@/lib/server/clinician/patient'
import { assessmentStatusLabel } from '@/lib/shared/clinician/assessment-labels'
import { formatDate, formatDateTime, calculateAge } from '@/lib/shared/clinician/format'
import { riskEventLabel, SEVERITY_LABEL } from '@/lib/shared/clinician/risk-labels'
import { MoodCard } from '@/components/clinician/mood-card'
import { ProtocolCard } from '@/components/clinician/protocol-card'
import { QuestionnaireTrends } from '@/components/clinician/questionnaire-trends'
import { RiskReviewControl } from '@/components/clinician/risk-review-control'
import { brandOutlineButtonClass } from '@/components/brand/styles'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

const CLOSURE_LABELS: Record<string, string> = {
  user_request: 'Cerrada por paciente',
  time_limit: 'Fin de tiempo',
  inactivity: 'Inactividad',
  crisis_detected: 'Crisis detectada',
}

const SEVERITY_VARIANT: Record<
  string,
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  low: 'outline',
  moderate: 'secondary',
  high: 'destructive',
  critical: 'destructive',
}

const TASK_STATUS_LABEL: Record<'pendiente' | 'parcial', string> = {
  pendiente: 'Pendiente',
  parcial: 'Parcial',
}

const PATIENT_REPORT_LABEL = {
  hecho: 'Dice que lo ha hecho',
  a_medias: 'Dice que lo lleva a medias',
  me_cuesta: 'Dice que le cuesta',
} as const

export default async function PatientDetailPage({
  params,
}: {
  params: Promise<{ userId: string }>
}) {
  const { userId } = await params
  const supabase = await createAuthenticatedClient()
  const detail = await getPatientDetail(supabase, userId)

  const { profile, questionnaireResults, riskEvents, sessions, openTasks } =
    detail

  return (
    <div className="space-y-6">
      {/* Cabecera */}
      <div className="space-y-4">
        <Link href="/app/clinica/pacientes" className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground underline-offset-4 hover:text-stone-900 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
          <ArrowLeft aria-hidden className="size-4" />
          Pacientes
        </Link>
        <PageHeader
          eyebrow="Paciente"
          title={profile.displayName ?? 'Paciente sin nombre'}
          description={profile.birthDate ? `${calculateAge(profile.birthDate)} años` : undefined}
          actions={
            <Button variant="outline" className={brandOutlineButtonClass} nativeButton={false} render={<Link href={`/app/clinica/paciente/${userId}/informe`} />}>
              Informe de evolución
            </Button>
          }
        />
      </div>

      <ProtocolCard progress={detail.protocol} />

      {/* Tendencias cuestionarios */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Tendencias de cuestionarios</CardTitle>
        </CardHeader>
        <CardContent>
          {questionnaireResults.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Sin cuestionarios completados.
            </p>
          ) : (
            <QuestionnaireTrends results={questionnaireResults} />
          )}
        </CardContent>
      </Card>

      <MoodCard mood={detail.mood} />

      {/* Eventos de riesgo */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Eventos de riesgo</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.riskReviewState === 'failed' && <p role="alert" className="mb-3 text-sm text-red-800">No se pudieron cargar las notas de revisión. Recarga para reintentar.</p>}
          {riskEvents.length > 0 && (
            <p className="mb-3 text-sm text-muted-foreground">Los tipos y niveles registrados requieren valoración clínica y no confirman por sí solos un diagnóstico.</p>
          )}
          {riskEvents.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin eventos de riesgo.</p>
          ) : (
            <ul className="space-y-2">
              {riskEvents.map((event) => {
                const label = riskEventLabel(event)
                const severityVariant =
                  SEVERITY_VARIANT[event.severity] ?? 'secondary'
                const severityLabel =
                  SEVERITY_LABEL[event.severity] ?? event.severity
                const body = (
                  <div className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
                    <div>
                      <div className="font-medium">{label}</div>
                      {event.provenance === 'automatic_lexical' && (
                        <div className="text-muted-foreground">La coincidencia textual por sí sola no confirma el riesgo; requiere contextualización. El nivel registrado requiere valoración.</div>
                      )}
                      {event.provenance === 'questionnaire' && (
                        <div className="text-muted-foreground">Fuente registrada: cuestionario. El resultado requiere contextualización clínica.</div>
                      )}
                      {event.provenance === 'manual_review' && (
                        <div className="text-muted-foreground">Fuente indicada: revisión manual. La fuente por sí sola no acredita validación clínica.</div>
                      )}
                      {event.provenance === 'unknown' && (
                        <div className="text-muted-foreground">Origen desconocido; requiere contextualización.</div>
                      )}
                      <div className="text-muted-foreground">
                        {formatDateTime(event.createdAt)}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge variant={event.acknowledged ? 'outline' : severityVariant}>{severityLabel}</Badge>
                      {event.acknowledged && <Badge variant="secondary">Revisada</Badge>}
                    </div>
                  </div>
                )
                return (
                  <li key={event.id} className="space-y-2">
                    {event.sessionId ? (
                      <Link
                        href={`/app/clinica/sesion/${event.sessionId}`}
                        className="block transition-opacity hover:opacity-90"
                      >
                        {body}
                      </Link>
                    ) : (
                      body
                    )}
                    {event.reviews.length > 0 && (
                      <div className="space-y-1 border-l-2 border-stone-300 pl-3 text-sm">
                        {event.reviews.map(review => (
                          <p key={review.createdAt} className="wrap-anywhere">
                            <span className="text-muted-foreground">
                              {review.action === 'acknowledged' ? 'Revisada' : 'Reabierta'} el {formatDateTime(review.createdAt)}:
                            </span>{' '}
                            {review.note}
                          </p>
                        ))}
                      </div>
                    )}
                    {detail.riskReviewState === 'ok' && (
                      <RiskReviewControl
                        key={String(event.acknowledged)}
                        eventId={event.id}
                        userId={userId}
                        acknowledged={event.acknowledged}
                        patientInSession={detail.hasOpenSession}
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Acuerdos abiertos */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Acuerdos abiertos</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.taskReportsFailed && <p role="alert" className="mb-3 text-sm text-red-800">No se pudo cargar lo que dice el paciente de sus acuerdos.</p>}
          {openTasks.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin acuerdos abiertos.</p>
          ) : (
            <ul className="space-y-2">
              {openTasks.map((task) => (
                <li key={task.id}>
                  <Link
                    href={`/app/clinica/sesion/${task.acordadaEnSessionId}`}
                    className="block transition-opacity hover:opacity-90"
                  >
                    <div className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
                      <div className="min-w-0">
                        <div className="font-medium">{task.descripcion}</div>
                        {task.nota && (
                          <div className="text-muted-foreground">{task.nota}</div>
                        )}
                        {task.patientReport && (
                          <div className="text-stone-700">
                            {PATIENT_REPORT_LABEL[task.patientReport.status]} ({formatDate(task.patientReport.updatedAt)})
                          </div>
                        )}
                      </div>
                      <Badge variant="secondary">
                        {TASK_STATUS_LABEL[task.estado]}
                      </Badge>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Sesiones */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Sesiones</CardTitle>
        </CardHeader>
        <CardContent>
          {sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin sesiones.</p>
          ) : (
            <ul className="space-y-2">
              {sessions.map((session) => {
                const status = assessmentStatusLabel(session.assessmentStatus)
                const closureLabel = session.closureReason
                  ? CLOSURE_LABELS[session.closureReason] ??
                    session.closureReason
                  : null
                const dateIso = session.closedAt ?? session.openedAt
                return (
                  <li key={session.id}>
                    <Link
                      href={`/app/clinica/sesion/${session.id}`}
                      className="block transition-opacity hover:opacity-90"
                    >
                      <div className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
                        <div>
                          <div className="font-medium">
                            {formatDate(dateIso)}
                          </div>
                          {closureLabel && (
                            <div className="text-muted-foreground">{closureLabel}</div>
                          )}
                        </div>
                        <Badge variant={status.variant}>{status.label}</Badge>
                      </div>
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
