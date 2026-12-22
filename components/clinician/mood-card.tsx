import type { MoodHistory } from '@/lib/server/clinician/patient-reported'
import { TrendChart } from '@/components/clinician/trend-chart'
import { factorLabel, formatDay, MOODS, moodLabel } from '@/lib/shared/patient-checkins'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export function MoodCard({ mood }: { mood: MoodHistory }) {
  if (mood.state === 'missing') return null
  const { checkins } = mood
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Ánimo entre sesiones</CardTitle>
        <CardDescription>Lo que apunta el paciente por su cuenta en los últimos 90 días. No es una escala clínica.</CardDescription>
      </CardHeader>
      <CardContent>
        {mood.state === 'failed' ? (
          <p role="alert" className="text-sm text-red-800">No se pudo cargar. Recarga para reintentar.</p>
        ) : checkins.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aún no ha apuntado su ánimo.</p>
        ) : (
          <div className="space-y-3">
            <TrendChart
              label="Ánimo"
              min={0.5}
              max={5.5}
              zones={MOODS.map(m => ({ from: m.value - 0.5, label: m.label }))}
              points={checkins.map(m => ({ date: `${m.date}T12:00:00Z`, value: m.mood, detail: moodLabel(m.mood) }))}
              showValues={false}
            />
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">Ver los registros en lista</summary>
              <ul className="mt-2 divide-y divide-stone-100">
                {[...checkins].reverse().map(m => (
                  <li key={m.date} className="flex justify-between gap-3 py-1.5">
                    <span className="text-muted-foreground">{formatDay(m.date)}</span>
                    <span className="text-right">
                      <span className="font-medium">{moodLabel(m.mood)}</span>
                      {m.factors.length > 0 && <span className="block text-xs text-muted-foreground">{m.factors.map(factorLabel).join(', ')}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
