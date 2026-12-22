import { PROTOCOL_PHASE_TITLES, PROTOCOL_SESSIONS, type ProtocolProgress } from '@/lib/shared/clinician/protocol-progress'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export function protocolSummary(progress: ProtocolProgress): string {
  switch (progress.stage) {
    case 'not_started': return 'Aún no ha cerrado ninguna sesión.'
    case 'in_protocol': return `${progress.completed} de ${PROTOCOL_SESSIONS} sesiones cerradas.`
    case 'just_finished': return `Ha cerrado las ${PROTOCOL_SESSIONS} sesiones del protocolo.`
    case 'maintenance': return `Protocolo terminado, con ${progress.maintenance} ${progress.maintenance === 1 ? 'sesión' : 'sesiones'} de mantenimiento.`
  }
}

export function ProtocolCard({ progress }: { progress: ProtocolProgress }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Protocolo de ocho sesiones</CardTitle>
        <CardDescription>{protocolSummary(progress)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ol className="grid grid-cols-8 gap-1">
          {PROTOCOL_PHASE_TITLES.map((title, i) => {
            const done = i < progress.completed
            return (
              <li key={title} title={title} className="space-y-1 text-center text-xs tabular-nums text-muted-foreground">
                <span aria-hidden className={`block h-2 rounded-full ${done ? 'bg-primary' : 'bg-stone-200'}`} />
                {i + 1}
                <span className="sr-only">. {title}: {done ? 'cerrada' : 'pendiente'}</span>
              </li>
            )
          })}
        </ol>
        {progress.next && (
          <p><span className="font-medium">Siguiente, sesión {progress.next.number}:</span> {progress.next.title}</p>
        )}
        {progress.stage === 'just_finished' && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">
            <strong className="font-semibold">Última sesión del protocolo.</strong> Toca decidir con criterio clínico entre mantenimiento, alta o un nuevo ciclo.
          </p>
        )}
        {progress.skippedWeek && (
          <p className="text-stone-700">
            Han pasado {progress.daysSinceLast} días desde la última sesión y el ritmo previsto es semanal.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
