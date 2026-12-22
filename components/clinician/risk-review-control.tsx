'use client'

import { useId, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { reviewRiskEventAction } from '@/app/app/clinica/paciente/[userId]/actions'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

export function RiskReviewControl({ eventId, userId, acknowledged, patientInSession }: {
  eventId: string
  userId: string
  acknowledged: boolean
  patientInSession: boolean
}) {
  const fieldId = useId()
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  if (!acknowledged && patientInSession) {
    return <p className="text-xs text-muted-foreground">El paciente tiene una sesión abierta. Podrás marcar la señal como revisada cuando se cierre. Si la dejó a medias, se cierra sola en el repaso diario.</p>
  }
  if (!open) {
    return (
      <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setOpen(true)}>
        {acknowledged ? 'Reabrir señal' : 'Marcar como revisada'}
      </Button>
    )
  }
  function submit() {
    setError(null)
    startTransition(async () => {
      try {
        const result = await reviewRiskEventAction({ eventId, userId, action: acknowledged ? 'reopened' : 'acknowledged', note })
        if (!result.ok) { setError(result.error); return }
        toast.success(acknowledged ? 'Señal reabierta' : 'Señal marcada como revisada')
        setOpen(false)
        setNote('')
      } catch {
        setError('No se pudo guardar. Comprueba la conexión y vuelve a intentarlo.')
      }
    })
  }
  return (
    <div className="space-y-2 rounded-md border bg-muted/40 p-3">
      <Label htmlFor={fieldId}>{acknowledged ? 'Por qué la reabres' : 'Qué has valorado'}</Label>
      <p id={`${fieldId}-help`} className="text-xs text-muted-foreground">
        {acknowledged
          ? 'La señal volverá a contar para el nivel de riesgo del paciente. '
          : 'Dejará de contar para el nivel de riesgo del paciente y Serenia no la tendrá en cuenta como señal abierta en las próximas sesiones. Seguirá en el historial. '}
        La nota es privada: el paciente no la ve.
      </p>
      <Textarea id={fieldId} aria-describedby={`${fieldId}-help`} rows={3} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} disabled={isPending} />
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="min-h-11 sm:min-h-8" onClick={submit} disabled={isPending || note.trim().length < 3}>
          {isPending ? 'Guardando…' : acknowledged ? 'Reabrir' : 'Guardar revisión'}
        </Button>
        <Button size="sm" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => { setOpen(false); setError(null) }} disabled={isPending}>Cancelar</Button>
      </div>
    </div>
  )
}
