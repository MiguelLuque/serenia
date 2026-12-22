import type { AnsweredQuestionnaire } from '@/lib/server/clinician/questionnaire-answers'
import { bandLabel, questionnaireShortLabel } from '@/lib/shared/questionnaires/labels'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/** `null` means the answers could not be read. */
export function QuestionnaireAnswers({ questionnaires }: { questionnaires: AnsweredQuestionnaire[] | null }) {
  if (questionnaires?.length === 0) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Respuestas a los cuestionarios</CardTitle>
        <CardDescription>Lo que marcó el paciente en cada pregunta.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {questionnaires === null && (
          <p role="alert" className="text-sm text-red-800">No se pudieron cargar las respuestas. Recarga para reintentar.</p>
        )}
        {questionnaires?.map(q => (
          <details key={q.instanceId} className="rounded-md border bg-muted/60 p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {questionnaireShortLabel(q.code)}: {q.totalScore} puntos, {bandLabel(q.code, q.band)}
              {q.items.some(i => i.flagged) && <> <Badge variant="destructive">Con señal de riesgo</Badge></>}
            </summary>
            <ol className="mt-3 divide-y divide-stone-200">
              {q.items.map((item, index) => (
                <li key={item.order} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between sm:gap-6">
                  <span className="min-w-0 text-stone-700">
                    {q.code === 'CSSRS' && item.order === 7 ? '6b' : index + 1}. {item.prompt}
                  </span>
                  <span className={`shrink-0 sm:max-w-[45%] sm:text-right ${item.flagged ? 'font-semibold text-red-800' : 'font-medium text-stone-900'}`}>
                    {item.answer === null
                      ? <span className="font-normal text-muted-foreground">No se le preguntó</span>
                      : <>{item.answer}{q.code !== 'CSSRS' && <span className="tabular-nums"> ({item.value})</span>}{item.flagged && <span className="block text-xs">Señal de riesgo</span>}</>}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        ))}
      </CardContent>
    </Card>
  )
}
