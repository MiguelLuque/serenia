import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/lib/shared/supabase/types'

export type AnsweredItem = {
  order: number
  prompt: string
  /** What the patient chose, or null when the question was never shown. */
  answer: string | null
  value: number | null
  flagged: boolean
}

export type AnsweredQuestionnaire = {
  instanceId: string
  code: string
  scoredAt: string | null
  totalScore: number
  band: string
  items: AnsweredItem[]
}

const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? value[0] : value) ?? null

function optionLabel(options: Json, value: number | null, raw: string): string {
  if (!Array.isArray(options)) return raw
  const matching = options.filter((o): o is { value: Json; label: string } =>
    !!o && typeof o === 'object' && !Array.isArray(o) && Number(o.value) === value && typeof o.label === 'string')
  // BDI-II items 16 and 18 have two options with the same value; prefer the raw label.
  if (matching.some(o => o.label === raw)) return raw
  return matching.length === 1 ? matching[0]!.label : matching.map(o => o.label).join(' / ') || raw
}

/** C-SSRS stores a 0 for questions the skip rules never showed. A 0 there is not a «no». */
function skippedOrders(code: string, values: Map<number, number | null>): Set<number> {
  const skipped = new Set<number>()
  if (code !== 'CSSRS') return skipped
  if (values.get(2) === 0) [3, 4, 5].forEach(order => skipped.add(order))
  if (values.get(6) === 0) skipped.add(7)
  // A stored «sí» contradicts the skip rule: show it rather than hide it.
  return new Set([...skipped].filter(order => values.get(order) === 0))
}

/** Scored questionnaires of one session with every question and answer. */
export async function getSessionQuestionnaireAnswers(
  supabase: SupabaseClient<Database>, sessionId: string,
): Promise<AnsweredQuestionnaire[]> {
  const { data, error } = await supabase.from('questionnaire_instances')
    .select('id, scored_at, questionnaire_definitions!inner(code), questionnaire_results!inner(total_score, severity_band, flags_json), questionnaire_answers(answer_raw, answer_numeric, questionnaire_items!inner(order_index, prompt, options_json))')
    .eq('session_id', sessionId).eq('status', 'scored').order('scored_at', { ascending: true })
  if (error) throw error
  return (data ?? []).flatMap(row => {
    const definition = one(row.questionnaire_definitions)
    const result = one(row.questionnaire_results)
    if (!definition || !result) return []
    const answers = (row.questionnaire_answers ?? []).flatMap(answer => {
      const item = one(answer.questionnaire_items)
      return item ? [{ item, raw: answer.answer_raw, value: answer.answer_numeric }] : []
    }).sort((a, b) => a.item.order_index - b.item.order_index)
    const skipped = skippedOrders(definition.code, new Map(answers.map(a => [a.item.order_index, a.value])))
    const flags = new Set((Array.isArray(result.flags_json) ? result.flags_json : [])
      .flatMap(f => f && typeof f === 'object' && !Array.isArray(f) && typeof f.itemOrder === 'number' ? [f.itemOrder] : []))
    return [{
      instanceId: row.id, code: definition.code, scoredAt: row.scored_at,
      totalScore: result.total_score, band: result.severity_band,
      items: answers.map(({ item, raw, value }) => ({
        order: item.order_index, prompt: item.prompt, value: skipped.has(item.order_index) ? null : value,
        answer: skipped.has(item.order_index) ? null : optionLabel(item.options_json, value, raw),
        flagged: flags.has(item.order_index),
      })),
    }]
  })
}
