'use client'

import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import type { SessionDetail } from '@/lib/server/clinician/session-detail'
import { assessmentStatusLabel, PROTOCOL_COVERAGE_LABEL } from '@/lib/shared/clinician/assessment-labels'
import { bandLabel, flagLabel, questionnaireShortLabel } from '@/lib/shared/questionnaires/labels'
import type { AnsweredQuestionnaire } from '@/lib/server/clinician/questionnaire-answers'
import { QuestionnaireAnswers } from '@/components/clinician/questionnaire-answers'
import { AssessmentEditor } from '@/components/clinician/assessment-editor'
import {
  markReviewedAction,
  regenerateAssessmentAction,
  rejectAssessmentAction,
} from '@/app/app/clinica/sesion/[sessionId]/actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

type SuicidalityLevel = 'none' | 'passive' | 'active' | 'acute'
type SelfHarmLevel = 'none' | 'historic' | 'current'

const SUICIDALITY_LABEL: Record<SuicidalityLevel, string> = {
  none: 'Sin indicios de ideación',
  passive: 'Ideación pasiva',
  active: 'Ideación activa',
  acute: 'Ideación aguda',
}

const SUICIDALITY_VARIANT: Record<
  SuicidalityLevel,
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  none: 'outline',
  passive: 'secondary',
  active: 'destructive',
  acute: 'destructive',
}

const SELF_HARM_LABEL: Record<SelfHarmLevel, string> = {
  none: 'Sin indicios de autolesión',
  historic: 'Autolesiones previas',
  current: 'Autolesiones actuales',
}

const SELF_HARM_VARIANT: Record<
  SelfHarmLevel,
  'default' | 'secondary' | 'destructive' | 'outline'
> = {
  none: 'outline',
  historic: 'secondary',
  current: 'destructive',
}

const CLOSURE_LABELS: Record<string, string> = {
  user_request: 'Cerrada por paciente',
  time_limit: 'Fin de tiempo',
  inactivity: 'Inactividad',
  crisis_detected: 'Crisis detectada',
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('es-ES', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('es-ES', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function BulletList({ items }: { items: readonly string[] }) {
  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">—</p>
  }
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm">
      {items.map((item, i) => (
        <li key={i} className="whitespace-pre-wrap">
          {item}
        </li>
      ))}
    </ul>
  )
}

export function AssessmentView({ detail, questionnaireAnswers = [] }: {
  detail: SessionDetail
  /** Null when they could not be read. */
  questionnaireAnswers?: AnsweredQuestionnaire[] | null
}) {
  const { session, patient, assessment, messages } = detail
  const closureLabel = session.closureReason
    ? CLOSURE_LABELS[session.closureReason] ?? session.closureReason
    : null
  const isCrisis = session.closureReason === 'crisis_detected'
  const [isEditing, setIsEditing] = useState(false)

  return (
    <div className="space-y-6">
      <Link href="/app" className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground underline-offset-4 hover:text-stone-900 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
        <ArrowLeft aria-hidden className="size-4" />
        Bandeja
      </Link>
      {isCrisis && (
        <Card className="rounded-2xl border border-red-300 bg-red-50 ring-0">
          <CardHeader>
            <CardTitle className="text-base text-red-900">
              Crisis detectada
            </CardTitle>
            <CardDescription className="text-red-800">
              Esta sesión se cerró por detección de crisis. Revisa con
              prioridad.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {/* Cabecera sesión */}
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">Revisión de sesión</p>
              <h1 className="landing-serif mt-1 text-[1.75rem] leading-tight text-stone-900">
                {patient?.displayName ?? 'Paciente sin nombre'}
              </h1>
              <CardDescription>
                Sesión abierta {formatDateTime(session.openedAt)}
                {session.closedAt ? (
                  <> · Cerrada {formatDateTime(session.closedAt)}</>
                ) : null}
                {closureLabel ? <> · {closureLabel}</> : null}
              </CardDescription>
              <Link href={`/app/clinica/paciente/${session.userId}`} className="mt-2 inline-block rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                Ver ficha del paciente
              </Link>
            </div>
            {assessment ? (
              <Badge
                variant={assessmentStatusLabel(assessment.status).variant}
              >
                {assessmentStatusLabel(assessment.status).label}
              </Badge>
            ) : null}
          </div>
        </CardHeader>
      </Card>

      {assessment && assessment.summary ? (
        isEditing ? (
          <AssessmentEditor
            assessmentId={assessment.id}
            sessionId={session.id}
            userId={session.userId}
            initial={assessment.summary}
            initialClinicalNotes={assessment.clinicalNotes}
            inheritedTasks={detail.inheritedTasks}
            onCancel={() => setIsEditing(false)}
            onSaved={() => setIsEditing(false)}
          />
        ) : (
          <AssessmentSections
            assessment={assessment as AssessmentWithSummary}
            sessionId={session.id}
            inheritedTasks={detail.inheritedTasks}
            onEdit={() => setIsEditing(true)}
          />
        )
      ) : assessment && assessment.status === 'requires_manual_review' ? (
        <ManualReviewState assessmentId={assessment.id} />
      ) : detail.regenerationInProgress ? (
        <RegenerationInProgressState />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Informe no generado</CardTitle>
            <CardDescription>
              No se ha podido generar un informe clínico para esta sesión.
              Revisa la transcripción a continuación.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      <QuestionnaireAnswers questionnaires={questionnaireAnswers} />

      {/* Transcripción */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Transcripción</CardTitle>
          <CardDescription>
            {messages.length === 0
              ? 'Sin mensajes en esta sesión.'
              : `${messages.length} mensajes`}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {messages.length > 0 && (
            <details className="rounded-md border bg-muted/60 p-3 text-sm">
              <summary className="cursor-pointer font-medium">
                Mostrar transcripción completa
              </summary>
              <ol className="mt-3 space-y-3">
                {messages.map((m) => (
                  <li key={m.id} className="border-l-2 border-stone-300 pl-3">
                    <div className="text-xs text-muted-foreground">
                      <span className="font-medium text-stone-800">
                        {m.role === 'user' ? 'Paciente' : 'Serenia'}
                      </span>
                      {' · '}
                      {formatTime(m.createdAt)}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap">{m.text}</p>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

const TASK_STATUS_LABEL: Record<
  SessionDetail['inheritedTasks'][number]['estado'],
  string
> = {
  pendiente: 'Pendiente',
  cumplida: 'Cumplida',
  parcial: 'Parcial',
  no_realizada: 'No realizada',
  no_abordada: 'No abordada',
}

type AssessmentWithSummary = NonNullable<SessionDetail['assessment']> & {
  summary: NonNullable<NonNullable<SessionDetail['assessment']>['summary']>
}

function AssessmentSections({
  assessment,
  sessionId,
  inheritedTasks,
  onEdit,
}: {
  assessment: AssessmentWithSummary
  sessionId: string
  inheritedTasks: SessionDetail['inheritedTasks']
  onEdit: () => void
}) {
  const { summary } = assessment
  const risk = summary.risk_assessment
  const [isPending, startTransition] = useTransition()
  const [rejectOpen, setRejectOpen] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectError, setRejectError] = useState<string | null>(null)

  function handleMarkReviewed() {
    startTransition(async () => {
      const result = await markReviewedAction({
        assessmentId: assessment.id,
        sessionId,
      })
      if (result.ok) {
        toast.success('Informe marcado como revisado')
      } else {
        toast.error(`Error: ${result.error}`)
      }
    })
  }

  function handleConfirmReject() {
    setRejectError(null)
    startTransition(async () => {
      const result = await rejectAssessmentAction({
        assessmentId: assessment.id,
        sessionId,
        reason: rejectReason,
      })
      if (result.ok) {
        toast.success('Informe rechazado')
        setRejectOpen(false)
        setRejectReason('')
      } else {
        setRejectError(result.error)
        toast.error(`Error: ${result.error}`)
      }
    })
  }

  function handleCancelReject() {
    setRejectOpen(false)
    setRejectReason('')
    setRejectError(null)
  }

  function handleRegenerate() {
    startTransition(async () => {
      const result = await regenerateAssessmentAction({
        assessmentId: assessment.id,
      })
      if (result.ok) {
        toast.success(
          'Regeneración encolada. El nuevo informe aparecerá en breve.',
        )
      } else {
        toast.error(`Error: ${result.error}`)
      }
    })
  }

  const isRejected = assessment.status === 'rejected'
  const canReview = assessment.status === 'draft_ai' || assessment.status === 'pending_clinician_review'
  const isRejecting = canReview && rejectOpen

  return (
    <>
      {/* Motivo de consulta */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Motivo de consulta</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap text-sm">
            {summary.chief_complaint || '—'}
          </p>
        </CardContent>
      </Card>

      {/* Problemas presentes */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Problemas presentes</CardTitle>
        </CardHeader>
        <CardContent>
          <BulletList items={summary.presenting_issues} />
        </CardContent>
      </Card>

      {/* Estado anímico / afecto */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Estado anímico y afecto</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap text-sm">
            {summary.mood_affect || '—'}
          </p>
        </CardContent>
      </Card>

      {/* Patrones cognitivos */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Patrones cognitivos</CardTitle>
        </CardHeader>
        <CardContent>
          <BulletList items={summary.cognitive_patterns} />
        </CardContent>
      </Card>

      {/* Evaluación de riesgo */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Evaluación de riesgo</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Ideación suicida:</span>
            <Badge
              variant={SUICIDALITY_VARIANT[risk.suicidality] ?? 'secondary'}
            >
              {SUICIDALITY_LABEL[risk.suicidality] ?? risk.suicidality}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Autolesión:</span>
            <Badge variant={SELF_HARM_VARIANT[risk.self_harm] ?? 'secondary'}>
              {SELF_HARM_LABEL[risk.self_harm] ?? risk.self_harm}
            </Badge>
          </div>
          <div><span className="font-medium">Heteroagresión: </span>{({ none: 'Sin indicios de heteroagresión', verbal: 'Agresión verbal', plan: 'Plan de agresión' })[risk.heteroaggression]}</div>
          <div><span className="font-medium">Consumo agudo de sustancias: </span>{risk.substance_use_acute === null ? 'Sin evaluar' : ({ none: 'Sin indicios de consumo agudo', suspected: 'Consumo agudo sospechado', confirmed: 'Consumo agudo confirmado' })[risk.substance_use_acute]}</div>
          {risk.notes && (
            <div>
              <div className="font-medium">Notas</div>
              <p className="whitespace-pre-wrap text-stone-700">
                {risk.notes}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Cuestionarios completados */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Cuestionarios completados
          </CardTitle>
        </CardHeader>
        <CardContent>
          {summary.questionnaires.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Sin cuestionarios completados.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Cuestionario</th>
                    <th className="py-2 pr-3 font-medium">Puntuación</th>
                    <th className="py-2 font-medium">Banda</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.questionnaires.flatMap((q, i) => {
                    const rowKey = `${q.code}-${i}`
                    const rows = [
                      <tr
                        key={rowKey}
                        className={
                          q.flags.length > 0 ? '' : 'border-b last:border-b-0'
                        }
                      >
                        <td className="py-2 pr-3 font-medium">{questionnaireShortLabel(q.code)}</td>
                        <td className="py-2 pr-3">{q.score}</td>
                        <td className="py-2">
                          <Badge variant="secondary">{bandLabel(q.code, q.band)}</Badge>
                        </td>
                      </tr>,
                    ]
                    if (q.flags.length > 0) {
                      rows.push(
                        <tr
                          key={`${rowKey}-flags`}
                          className="border-b last:border-b-0"
                        >
                          <td
                            colSpan={3}
                            className="pb-3 text-xs text-stone-700"
                          >
                            <ul className="list-disc space-y-0.5 pl-5">
                              {q.flags.map((f, fi) => (
                                <li key={fi}>
                                  {flagLabel(q.code, f)}
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>,
                      )
                    }
                    return rows
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Áreas a explorar */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Áreas a explorar</CardTitle>
        </CardHeader>
        <CardContent>
          <BulletList items={summary.areas_for_exploration} />
        </CardContent>
      </Card>

      {/* Impresión preliminar */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Impresión preliminar</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap text-sm">
            {summary.preliminary_impression || '—'}
          </p>
        </CardContent>
      </Card>

      {/* Orientación diagnóstica — nunca llega al paciente */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Orientación diagnóstica</CardTitle>
          <CardDescription>
            Solo la ves tú. El paciente nunca recibe este apartado.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap text-sm">
            {summary.diagnostic_impression || 'Sin orientación en este informe.'}
          </p>
        </CardContent>
      </Card>

      {/* Protocolo y técnicas — solo clínico */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Protocolo y técnicas</CardTitle>
          <CardDescription>Solo lo ves tú.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div>
            <span className="font-medium">Fase: </span>
            {summary.protocol_phase === null ? 'No consta' : `${summary.protocol_phase} de 8`}
          </div>
          <div>
            <span className="font-medium">Cobertura: </span>
            {summary.protocol_coverage === null
              ? 'Sin valorar'
              : PROTOCOL_COVERAGE_LABEL[summary.protocol_coverage]}
          </div>
          <div className="space-y-1">
            <div className="font-medium">Técnicas aplicadas</div>
            <BulletList items={summary.techniques_applied} />
          </div>
        </CardContent>
      </Card>

      {/* Acciones recomendadas */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Acciones recomendadas al clínico
          </CardTitle>
        </CardHeader>
        <CardContent>
          <BulletList items={summary.recommended_actions_for_clinician} />
        </CardContent>
      </Card>

      {/* Tareas propuestas en esta sesión */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Tareas propuestas en esta sesión
          </CardTitle>
        </CardHeader>
        <CardContent>
          {summary.proposed_tasks.length === 0 ? (
            <p className="text-sm text-muted-foreground">—</p>
          ) : (
            <ul className="space-y-2">
              {summary.proposed_tasks.map((task, i) => (
                <li key={i} className="rounded-md border p-3">
                  <p className="text-sm font-medium">{task.descripcion}</p>
                  {task.nota && (
                    <p className="mt-1 text-xs text-muted-foreground">{task.nota}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Acuerdos heredados de sesiones anteriores — read-only */}
      {inheritedTasks.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Acuerdos heredados de sesiones anteriores
            </CardTitle>
            <CardDescription>
              Tareas pendientes o parciales acordadas en sesiones previas.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {inheritedTasks.map((task) => (
                <li key={task.id} className="rounded-md border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium">{task.descripcion}</p>
                    <Badge variant="secondary">
                      {TASK_STATUS_LABEL[task.estado] ?? task.estado}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Acordada el{' '}
                    {new Date(task.createdAt).toLocaleDateString('es-ES', {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}{' '}
                    · Sesión anterior
                  </p>
                  {task.nota && (
                    <p className="mt-1 text-xs text-muted-foreground">{task.nota}</p>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* Notas del clínico — read-only, separadas del rejection_reason */}
      {assessment.clinicalNotes && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Notas del clínico</CardTitle>
            <CardDescription>
              Notas internas para el equipo y el agente en próximas sesiones.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap text-sm">
              {assessment.clinicalNotes}
            </p>
          </CardContent>
        </Card>
      )}

      {/* Motivo del rechazo — solo cuando status='rejected' */}
      {isRejected && assessment.rejectionReason && (
        <Card className="border-red-200 bg-red-50">
          <CardHeader>
            <CardTitle className="text-base text-red-900">
              Motivo del rechazo
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap text-sm text-red-900">
              {assessment.rejectionReason}
            </p>
          </CardContent>
        </Card>
      )}

      {/* Resumen para el paciente — muted card para diferenciarlo */}
      <Card className="bg-muted/60">
        <CardHeader>
          <CardTitle className="text-base">Resumen para el paciente</CardTitle>
          <CardDescription>
            Este es el texto que verá el paciente en su panel.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="whitespace-pre-wrap text-sm">
            {summary.patient_facing_summary || '—'}
          </p>
        </CardContent>
      </Card>

      {/* Acciones */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Acciones</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {isRejected ? (
              <Button
                onClick={handleRegenerate}
                disabled={isPending}
                className="rounded-full"
              >
                {isPending ? 'Encolando…' : 'Regenerar el informe'}
              </Button>
            ) : (
              <>
                <Button onClick={onEdit} disabled={isPending || isRejecting}>
                  Editar informe
                </Button>
                {canReview && <>
                <Button
                  variant="secondary"
                  onClick={handleMarkReviewed}
                  disabled={isPending || rejectOpen}
                >
                  {isPending && !rejectOpen
                    ? 'Guardando…'
                    : 'Marcar como revisado sin cambios'}
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => setRejectOpen(true)}
                  disabled={isPending || rejectOpen}
                >
                  Rechazar informe
                </Button>
                </>}
              </>
            )}
          </div>

          {isRejecting && (
            <div className="flex flex-col gap-2 rounded-md border border-red-200 bg-red-50 p-3">
              <Label htmlFor="reject-reason" className="text-red-900">
                Motivo del rechazo
              </Label>
              <Textarea
                id="reject-reason"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                rows={3}
                placeholder="Explica por qué se rechaza este informe…"
                disabled={isPending}
              />
              {rejectError && (
                <p className="text-sm text-red-700" role="alert">
                  {rejectError}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="destructive"
                  onClick={handleConfirmReject}
                  disabled={isPending}
                >
                  {isPending ? 'Rechazando…' : 'Confirmar rechazo'}
                </Button>
                <Button
                  variant="ghost"
                  onClick={handleCancelReject}
                  disabled={isPending}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  )
}

/**
 * Render state for `assessment.status === 'requires_manual_review'`. The
 * row's `summary_json` carries a `{ generation_failure }` payload that we
 * deliberately do NOT show to the clinician — it's technical noise. They
 * get a friendly explanation and a single regenerate CTA. The handler is
 * the same server action used by the rejected branch.
 */
function ManualReviewState({ assessmentId }: { assessmentId: string }) {
  const [isPending, startTransition] = useTransition()

  function handleRegenerate() {
    startTransition(async () => {
      const result = await regenerateAssessmentAction({ assessmentId })
      if (result.ok) {
        toast.success(
          'Regeneración encolada. El nuevo informe aparecerá en breve.',
        )
      } else {
        toast.error(`Error: ${result.error}`)
      }
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          El informe no se pudo generar automáticamente
        </CardTitle>
        <CardDescription>
          Hubo un fallo al generar el informe clínico. Puedes intentar
          regenerarlo.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button
          onClick={handleRegenerate}
          disabled={isPending}
          className="rounded-full"
        >
          {isPending ? 'Encolando…' : 'Regenerar el informe'}
        </Button>
      </CardContent>
    </Card>
  )
}

/**
 * Render state for "the clinician just clicked Regenerate and the new draft
 * isn't persisted yet". Detected upstream by `getSessionDetail` via the
 * recent-superseded heuristic. Intentionally NO polling and NO progress
 * animation — a calm explicit message is enough at the realistic LLM
 * latency.
 */
function RegenerationInProgressState() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Regenerando el informe…</CardTitle>
        <CardDescription>
          Este proceso tarda unos segundos. Vuelve en un momento o recarga la
          página.
        </CardDescription>
      </CardHeader>
    </Card>
  )
}
