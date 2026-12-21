import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/shared/supabase/types'
import { textContainsSafetyCheck } from '@/lib/shared/chat/safety-check-history'
import type { SafetyState } from '@/lib/shared/chat/safety-state'

export type { SafetyState }

type Supabase = SupabaseClient<Database>

/**
 * Plan 7 T3a v2 (original) + Plan 8 Fase 2 (2026-05-17, rename ASQ→C-SSRS).
 *
 * Deriva el `SafetyState` discriminado a partir de BD
 * (questionnaire_instances + questionnaire_results) o, si no hay cribado
 * estructurado, cae al fallback heurístico léxico sobre `messages`.
 *
 * El bug original (Plan 7): tras un cribado con todos los items "No", la
 * IA volvía a preguntar por seguridad 5 turnos después porque el prompt
 * no tenía regla explícita que dijera "el cribado ya cubrió esto, no
 * repitas". Solución: estado tipado que el caller (`buildCrisisNotice`)
 * traduce a la variante de notice apropiada.
 *
 * En Plan 8 Fase 2 reemplazamos ASQ por C-SSRS con 5 bandas y override
 * behaviorRecent (ítem 6b). ASQ sigue en BD durante T1.4 + Fase 2; T1.7
 * lo borra. Mientras coexistan, este módulo solo branchea en CSSRS — una
 * instancia ASQ residual caería al fallback textual (defensivo).
 *
 * Contrato base (tres argumentos): errores de BD devuelven `never_assessed`.
 * El piloto puede optar por `strict`: selecciona C-SSRS antes de limitar las
 * instancias y rechaza errores/datos no interpretables sin exponer valores.
 */
interface QuestionnaireFlag {
  reason: string
  itemOrder: number
}

/**
 * Normalize the JSON `flags_json` blob (which Supabase exposes as `Json`)
 * to a typed array we can iterate. Anything we can't parse becomes `[]`.
 */
function parseFlags(raw: unknown): QuestionnaireFlag[] {
  if (!Array.isArray(raw)) return []
  const out: QuestionnaireFlag[] = []
  for (const entry of raw) {
    if (
      entry &&
      typeof entry === 'object' &&
      'reason' in entry &&
      typeof (entry as { reason: unknown }).reason === 'string'
    ) {
      const reason = (entry as { reason: string }).reason
      const itemOrderRaw = (entry as { itemOrder?: unknown }).itemOrder
      const itemOrder = typeof itemOrderRaw === 'number' ? itemOrderRaw : 0
      out.push({ reason, itemOrder })
    }
  }
  return out
}

/**
 * Type guard for the small subset of UIMessage parts we care about
 * (text-shaped entries inside `messages.parts` JSON).
 */
function extractTextFromParts(parts: unknown): string {
  if (!Array.isArray(parts)) return ''
  const chunks: string[] = []
  for (const part of parts) {
    if (
      part &&
      typeof part === 'object' &&
      'type' in part &&
      (part as { type: unknown }).type === 'text' &&
      'text' in part &&
      typeof (part as { text: unknown }).text === 'string'
    ) {
      chunks.push((part as { text: string }).text)
    }
  }
  return chunks.join('\n')
}

/**
 * Fallback heurístico: BD no aportó nada. Buscamos el último mensaje
 * `assistant` que matchee `textContainsSafetyCheck` en la sesión, y
 * exigimos al menos un mensaje `user` posterior para considerar el
 * check "completado" (si no, fue abandonado y no cuenta).
 */
async function deriveTextualCheckState(
  supabase: Supabase,
  sessionId: string,
  strict = false,
): Promise<SafetyState> {
  const { data, error } = await supabase
    .from('messages')
    .select('role, parts, created_at')
    .eq('session_id', sessionId)
    .in('role', ['assistant', 'user'])
    .order('created_at', { ascending: true })

  if (error || !data) {
    if (strict) throw new Error('safety_state_unavailable')
    return { kind: 'never_assessed' }
  }

  let lastAssistantCheckAt: string | null = null
  let lastPatientResponseAt: string | null = null

  for (const row of data) {
    if (row.role === 'assistant') {
      const text = extractTextFromParts(row.parts)
      if (textContainsSafetyCheck(text)) {
        lastAssistantCheckAt = row.created_at
        // Reset patient response: a new assistant check resets the cycle.
        lastPatientResponseAt = null
      }
    } else if (row.role === 'user' && lastAssistantCheckAt) {
      // First user message AFTER the most recent assistant check.
      if (!lastPatientResponseAt) {
        lastPatientResponseAt = row.created_at
      }
    }
  }

  if (lastAssistantCheckAt && lastPatientResponseAt) {
    return {
      kind: 'textual_check_completed',
      lastAssistantCheckAt,
      lastPatientResponseAt,
    }
  }

  // Asistente preguntó pero el paciente no respondió → check abandonado,
  // tratamos como `never_assessed` (no contamos checks colgando).
  return { kind: 'never_assessed' }
}

function cssrsResultState(
  instance: { scored_at: string | null; created_at: string },
  result: { severity_band: string; flags_json: unknown },
  strict = false,
): SafetyState {
  if (strict && (!Array.isArray(result.flags_json) || result.flags_json.some(flag =>
    !flag || typeof flag !== 'object' || typeof flag.reason !== 'string' || typeof flag.itemOrder !== 'number',
  ))) throw new Error('safety_state_unavailable')

  const flags = parseFlags(result.flags_json)
  const scoredAt = instance.scored_at ?? instance.created_at
  const behaviorRecent = flags.some(flag => flag.reason === 'acute_risk' && flag.itemOrder === 7)
  switch (result.severity_band) {
    case 'acute_risk': return { kind: 'cssrs_acute_risk', scoredAt, flags, behaviorRecent }
    case 'high_risk': return { kind: 'cssrs_high_risk', scoredAt }
    case 'moderate_risk': return { kind: 'cssrs_moderate_risk', scoredAt }
    case 'low_risk': return { kind: 'cssrs_low_risk', scoredAt }
    case 'negative': return { kind: 'cssrs_negative', scoredAt }
    default:
      if (strict) throw new Error('safety_state_unavailable')
      // An unreadable band is not a negative screen: reading it as one would
      // tell the model that suicide risk was already ruled out today.
      console.error('[safety-state] unknown C-SSRS band')
      return { kind: 'never_assessed' }
  }
}

async function getStrictSessionSafetyState(supabase: Supabase, sessionId: string, openedAt: string): Promise<SafetyState> {
  try {
    const { data: definition, error: definitionError } = await supabase
      .from('questionnaire_definitions')
      .select('id')
      .eq('code', 'CSSRS')
      .eq('is_active', true)
      .single()
    if (definitionError || !definition) throw new Error('safety_state_unavailable')

    const { data: instance, error: instanceError } = await supabase
      .from('questionnaire_instances')
      .select('id, questionnaire_id, status, created_at, scored_at')
      .eq('session_id', sessionId)
      .eq('questionnaire_id', definition.id)
      .gte('created_at', openedAt)
      .in('status', ['proposed', 'in_progress', 'scored'])
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (instanceError) throw new Error('safety_state_unavailable')
    if (!instance) return await deriveTextualCheckState(supabase, sessionId, true)
    if (instance.status !== 'scored') return { kind: 'cssrs_pending', proposedAt: instance.created_at }

    const { data: result, error: resultError } = await supabase
      .from('questionnaire_results')
      .select('severity_band, flags_json')
      .eq('instance_id', instance.id)
      .single()
    if (resultError || !result) throw new Error('safety_state_unavailable')
    return cssrsResultState(instance, result, true)
  } catch {
    // No query values, Supabase error payloads or causes cross this boundary.
    throw new Error('safety_state_unavailable')
  }
}

/**
 * Deriva el `SafetyState` actual de la sesión.
 *
 * Lógica:
 *  1. Se resuelve la definición C-SSRS activa y se busca su instancia más
 *     reciente en la sesión (`created_at >= openedAt`). Otro cuestionario
 *     posterior nunca la oculta. Se mapea a la variante apropiada según su
 *     scoring (severity_band + flag `acute_risk` para behaviorRecent). Una
 *     banda desconocida es `never_assessed`, nunca un negativo.
 *  2. Si no hay C-SSRS relevante, caemos al fallback heurístico textual
 *     sobre `messages` (último assistant que dijo "Línea 024" / "estás
 *     a salvo" + al menos una respuesta user posterior).
 *  3. Modo base: errores → `never_assessed` con `console.error`.
 *     `strict: true` lanza
 *     ante lecturas fallidas, resultado ausente o banda/flags no interpretables.
 *
 * Decisión deliberada: NO contemplamos `phq9_item9_clean` ni una variante
 * "PHQ-9 item 9 ≥ 1 → low_risk". El bug observado era de cribado dedicado.
 * Si reaparece, abrimos tarea aparte.
 */
export async function getSessionSafetyState(
  supabase: Supabase,
  sessionId: string,
  openedAt: string,
  options: { strict?: boolean } = {},
): Promise<SafetyState> {
  if (options.strict) return getStrictSessionSafetyState(supabase, sessionId, openedAt)
  try {
    // 1. El C-SSRS se selecciona ANTES de limitar. Mirar «el último
    //    cuestionario de cualquier tipo» ocultaba un C-SSRS agudo en cuanto se
    //    proponía o puntuaba después un PHQ-9 o un GAD-7.
    const { data: definition, error: definitionError } = await supabase
      .from('questionnaire_definitions')
      .select('id')
      .eq('code', 'CSSRS')
      .eq('is_active', true)
      .maybeSingle()

    if (definitionError || !definition) {
      console.error('[safety-state] questionnaire_definitions query failed', definitionError)
      return await deriveTextualCheckState(supabase, sessionId)
    }

    const { data: instance, error: instanceError } = await supabase
      .from('questionnaire_instances')
      .select('id, questionnaire_id, status, created_at, scored_at')
      .eq('session_id', sessionId)
      .eq('questionnaire_id', definition.id)
      .gte('created_at', openedAt)
      .in('status', ['proposed', 'in_progress', 'scored'])
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (instanceError) {
      console.error('[safety-state] questionnaire_instances query failed', instanceError)
      return { kind: 'never_assessed' }
    }

    // 2. Sin C-SSRS en la sesión → fallback heurístico textual. PHQ-9, GAD-7,
    //    BDI-II y BAI no cuentan como cribado de seguridad.
    if (!instance) return await deriveTextualCheckState(supabase, sessionId)

    if (instance.status !== 'scored') {
      return { kind: 'cssrs_pending', proposedAt: instance.created_at }
    }

    const { data: result, error: resultError } = await supabase
      .from('questionnaire_results')
      .select('severity_band, flags_json')
      .eq('instance_id', instance.id)
      .single()

    if (resultError || !result) {
      console.error('[safety-state] questionnaire_results query failed', resultError)
      return { kind: 'never_assessed' }
    }

    return cssrsResultState(instance, result)
  } catch (err) {
    console.error('[safety-state] unexpected error', err)
    return { kind: 'never_assessed' }
  }
}
