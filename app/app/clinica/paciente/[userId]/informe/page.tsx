import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { PageHeader } from '@/components/brand/page-header'
import { PrintButton } from '@/components/clinician/print-button'
import { protocolSummary } from '@/components/clinician/protocol-card'
import { QuestionnaireTrends, ResultsTable } from '@/components/clinician/questionnaire-trends'
import type { AssessmentSummary } from '@/lib/server/assessments/generator'
import { getEvolutionReport } from '@/lib/server/clinician/evolution-report'
import { requireClinician } from '@/lib/server/clinician/require-clinician'
import { calculateAge, formatDate } from '@/lib/shared/clinician/format'
import { riskEventLabel, SEVERITY_LABEL } from '@/lib/shared/clinician/risk-labels'

const SUICIDALITY = { none: 'sin indicios de ideación', passive: 'ideación pasiva', active: 'ideación activa', acute: 'ideación aguda' } as const
const SELF_HARM = { none: 'sin indicios de autolesión', historic: 'autolesiones previas', current: 'autolesiones actuales' } as const

const HETEROAGGRESSION = { none: null, verbal: 'agresión verbal', plan: 'plan de agresión' } as const
const SUBSTANCES = { none: null, suspected: 'consumo agudo sospechado', confirmed: 'consumo agudo confirmado' } as const

function riskText(risk: AssessmentSummary['risk_assessment']): string {
  const parts = [
    SUICIDALITY[risk.suicidality], SELF_HARM[risk.self_harm], HETEROAGGRESSION[risk.heteroaggression],
    risk.substance_use_acute === null ? 'consumo agudo sin evaluar' : SUBSTANCES[risk.substance_use_acute],
  ].filter(part => part !== null)
  const text = `${parts.join(', ')}.${risk.notes ? ` ${risk.notes}` : ''}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-stone-200 pt-5">
      <h2 className="break-after-avoid text-lg font-semibold text-stone-900">{title}</h2>
      {children}
    </section>
  )
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-4 sm:grid-cols-[10rem_1fr] print:grid-cols-[10rem_1fr]">
      <dt className="font-medium text-stone-900">{name}</dt>
      <dd className="wrap-anywhere whitespace-pre-line text-stone-700">{children}</dd>
    </div>
  )
}

export default async function EvolutionReportPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  const supabase = await requireClinician()
  const { detail, sessions, excludedCount, unreadableCount } = await getEvolutionReport(supabase, userId)
  const { profile, questionnaireResults, riskEvents, openTasks, protocol } = detail
  const age = profile.birthDate ? `${calculateAge(profile.birthDate)} años. ` : ''

  return (
    <article className="space-y-6 text-sm">
      <Link href={`/app/clinica/paciente/${userId}`} className="inline-flex items-center gap-1.5 rounded-md text-muted-foreground underline-offset-4 outline-none hover:text-stone-900 hover:underline focus-visible:ring-2 focus-visible:ring-ring print:hidden">
        <ArrowLeft aria-hidden className="size-4" />
        Ficha del paciente
      </Link>
      <PageHeader
        eyebrow="Informe de evolución"
        title={profile.displayName ?? 'Paciente sin nombre'}
        description={`${age}Generado el ${formatDate(new Date().toISOString())}. ${protocolSummary(protocol)}`}
        actions={<div className="print:hidden"><PrintButton /></div>}
      />
      <p className="rounded-lg border border-stone-300 bg-white p-3 text-stone-700">
        <strong className="font-semibold">Uso profesional, no entregar al paciente.</strong> Contiene datos de salud y orientación clínica. Tus notas privadas sobre las señales de riesgo no se incluyen. Las sesiones incluidas proceden de informes redactados con ayuda de IA y revisados por un profesional.
        {excludedCount > 0 && (
          <strong className="font-semibold"> {excludedCount === 1
            ? 'Hay 1 sesión cerrada sin informe revisado: su resumen no se incluye.'
            : `Hay ${excludedCount} sesiones cerradas sin informe revisado: sus resúmenes no se incluyen.`}
          </strong>
        )}
        {unreadableCount > 0 && <strong className="font-semibold"> No se han podido leer {unreadableCount} informes revisados. Consúltalos desde la ficha.</strong>}
      </p>

      <Section title="Cuestionarios">
        {questionnaireResults.length === 0 ? <p className="text-muted-foreground">Sin cuestionarios completados.</p> : (
          <>
            <QuestionnaireTrends results={questionnaireResults} showTable={false} />
            <div className="overflow-x-auto"><ResultsTable results={questionnaireResults} /></div>
          </>
        )}
      </Section>

      <Section title="Señales de riesgo registradas">
        {riskEvents.length === 0 ? <p className="text-muted-foreground">Sin señales registradas.</p> : (
          <>
            <p className="text-muted-foreground">Los tipos y niveles registrados requieren valoración clínica y no confirman por sí solos un diagnóstico.</p>
            {detail.riskReviewState === 'failed' && <p role="alert" className="text-red-800">No se pudieron cargar las fechas de revisión. Recarga antes de imprimir.</p>}
            <ul className="divide-y divide-stone-200">
              {riskEvents.map(event => (
                <li key={event.id} className="break-inside-avoid py-2">
                  <span className="font-medium">{formatDate(event.createdAt)}: {riskEventLabel(event)}</span>, nivel {SEVERITY_LABEL[event.severity].toLowerCase()}, {event.acknowledged ? `revisada${event.reviews[0] ? ` el ${formatDate(event.reviews[0].createdAt)}` : ''}` : 'sin revisar'}.
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>

      <Section title="Sesiones revisadas">
        {sessions.length === 0 && <p className="text-muted-foreground">Aún no hay sesiones con informe revisado.</p>}
        {sessions.map(({ sessionId, number, closedAt, summary }) => (
          <div key={sessionId} className="space-y-2 pb-3">
            <h3 className="break-after-avoid font-semibold text-stone-900">Sesión {number}, {formatDate(closedAt)}</h3>
            <dl className="space-y-1.5">
              <Field name="Motivo">{summary.chief_complaint || '—'}</Field>
              <Field name="Ánimo y afecto">{summary.mood_affect || '—'}</Field>
              <Field name="Riesgo">{riskText(summary.risk_assessment)}</Field>
              <Field name="Impresión preliminar">{summary.preliminary_impression || '—'}</Field>
              {summary.diagnostic_impression && <Field name="Orientación diagnóstica">{summary.diagnostic_impression}</Field>}
              {summary.techniques_applied.length > 0 && <Field name="Técnicas">{summary.techniques_applied.join(', ')}</Field>}
              {summary.proposed_tasks.length > 0 && <Field name="Acuerdos">{summary.proposed_tasks.map(t => t.descripcion).join('\n')}</Field>}
            </dl>
          </div>
        ))}
      </Section>

      <Section title="Acuerdos abiertos">
        {openTasks.length === 0 ? <p className="text-muted-foreground">Sin acuerdos abiertos.</p> : (
          <ul className="list-disc space-y-1 pl-5">{openTasks.map(task => <li key={task.id}>{task.descripcion}</li>)}</ul>
        )}
      </Section>
    </article>
  )
}
