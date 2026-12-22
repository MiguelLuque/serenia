import type { PatientQuestionnaireResult } from '@/lib/server/clinician/patient'
import { TrendChart } from '@/components/clinician/trend-chart'
import { formatDate } from '@/lib/shared/clinician/format'
import { SCORE_SCALES } from '@/lib/shared/questionnaires/bands'
import { bandLabel, questionnaireShortLabel } from '@/lib/shared/questionnaires/labels'
import { LONGITUDINAL_CODES } from '@/lib/shared/questionnaires/registry'

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
/** «moderadamente severo» does not fit beside the chart. */
const zoneLabel = (code: string, band: string) => band === 'moderately_severe' ? 'Mod. severo' : capital(bandLabel(code, band))

/** States the difference and nothing else: whether it matters is clinical judgement. */
export function changeText(first: number, last: number): string {
  const diff = last - first
  if (diff === 0) return 'Misma puntuación que la primera vez'
  return `${Math.abs(diff)} ${Math.abs(diff) === 1 ? 'punto' : 'puntos'} ${diff < 0 ? 'menos' : 'más'} que la primera vez`
}

export function QuestionnaireTrends({ results, showTable = true }: { results: PatientQuestionnaireResult[]; showTable?: boolean }) {
  const dated = results.filter((r): r is PatientQuestionnaireResult & { scoredAt: string } => r.scoredAt !== null)
    .sort((a, b) => a.scoredAt.localeCompare(b.scoredAt))
  return (
    <div className="space-y-5">
      <div className="grid gap-x-6 gap-y-7 md:grid-cols-2 print:grid-cols-2">
        {LONGITUDINAL_CODES.map(code => {
          const own = dated.filter(r => r.code === code)
          const last = own.at(-1)
          if (!last) return null
          const scale = SCORE_SCALES[code]
          return (
            <figure key={code} className="min-w-0 break-inside-avoid space-y-1">
              <figcaption className="text-sm">
                <span className="font-semibold text-stone-900">{questionnaireShortLabel(code)}</span>{' '}
                <span className="text-stone-700">{last.totalScore} de {scale.max}, {bandLabel(code, last.severityBand)}</span>
                <span className="block text-xs text-muted-foreground">
                  {own.length > 1 ? changeText(own[0]!.totalScore, last.totalScore) : 'Una sola medición'}
                </span>
              </figcaption>
              <TrendChart
                label={questionnaireShortLabel(code)}
                min={0}
                max={scale.max}
                zones={scale.bands.map(b => ({ from: b.from, label: zoneLabel(code, b.band) }))}
                points={own.map(r => ({ date: r.scoredAt, value: r.totalScore, detail: `${r.totalScore}, ${bandLabel(code, r.severityBand)}` }))}
              />
            </figure>
          )
        })}
      </div>
      {showTable && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Ver todas las puntuaciones en tabla</summary>
          <div className="mt-3 overflow-x-auto"><ResultsTable results={results} /></div>
        </details>
      )}
    </div>
  )
}

export function ResultsTable({ results }: { results: PatientQuestionnaireResult[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-muted-foreground">
          <th className="py-2 pr-3 font-medium">Cuestionario</th>
          <th className="py-2 pr-3 font-medium">Fecha</th>
          <th className="py-2 pr-3 font-medium">Puntuación</th>
          <th className="py-2 font-medium">Nivel</th>
        </tr>
      </thead>
      <tbody>
        {results.map((r, i) => (
          <tr key={`${r.code}-${r.scoredAt ?? i}`} className="border-b last:border-b-0">
            <td className="py-2 pr-3 font-medium">{questionnaireShortLabel(r.code)}</td>
            <td className="py-2 pr-3 text-muted-foreground">{formatDate(r.scoredAt)}</td>
            <td className="py-2 pr-3 tabular-nums">{r.totalScore}</td>
            <td className="py-2">{capital(bandLabel(r.code, r.severityBand))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
