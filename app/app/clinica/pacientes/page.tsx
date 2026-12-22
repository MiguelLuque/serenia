import { PageHeader } from '@/components/brand/page-header'
import { PatientList } from '@/components/clinician/patient-list'
import { createAuthenticatedClient } from '@/lib/server/supabase/server'
import { getClinicianPatients } from '@/lib/server/clinician/patients'
import { protocolProgress } from '@/lib/shared/clinician/protocol-progress'

export default async function PatientsIndexPage() {
  const supabase = await createAuthenticatedClient()
  const { patients, inSession, truncated } = await getClinicianPatients(supabase)
  const rows = patients.map(patient => {
    const { daysSinceLast, skippedWeek } = protocolProgress({
      closedCount: patient.closedSessionCount, lastClosedAt: patient.lastClosedAt, hasOpenSession: inSession.has(patient.userId),
    })
    return { ...patient, daysSinceLast, skippedWeek }
  })

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Panel clínico"
        title="Pacientes"
        description="Pacientes con al menos una sesión cerrada."
      />
      {truncated && (
        <p role="alert" className="text-sm text-muted-foreground">
          Hay más sesiones de las que caben en esta lista. Pueden faltar pacientes con sesiones antiguas y sin riesgo.
        </p>
      )}
      {rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-stone-300 bg-white/60 px-4 py-8 text-center text-sm text-muted-foreground">
          Aún no hay pacientes con sesiones cerradas.
        </p>
      ) : <PatientList patients={rows} />}
    </div>
  )
}
