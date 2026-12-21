import { generateObject } from 'ai'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/lib/shared/supabase/types'
import { resolveTaskPolicy } from '@/lib/shared/llm/task-policy'
import { resolveTaskModel } from '@/lib/server/llm/model-resolver'
import { getClinicalReportPrompt } from '@/lib/server/llm/prompts'
import { loadQuestionnaireFacts } from './questionnaire-facts'
import { formatRiskEventForAssessment } from './risk-observation'
import { finalizeGeneratedSummary, loadReportProtocolContext } from './protocol-context'

type Supabase = SupabaseClient<Database>
type AssessmentRow = Database['public']['Tables']['assessments']['Row']

const MIN_USER_MESSAGES = 3
/**
 * Longest transcript a report accepts. The chat admits up to 160 stored
 * messages (`checkContextBudget`), so a lower limit here left long sessions
 * without a report, and regenerating them failed the same way.
 */
export const MAX_TRANSCRIPT_MESSAGES = 160

export const ProposedTaskSchema = z.object({
  descripcion: z.string().min(3).max(500),
  // `nullable` (not `optional`) so the JSON schema emits `nota` inside
  // `required` — OpenAI structured-output strict mode rejects schemas where
  // `required` does not list every property in `properties`.
  nota: z.string().max(300).nullable(),
})
export type ProposedTask = z.infer<typeof ProposedTaskSchema>

// Risk assessment used by `generateObject` (OpenAI strict). Every property
// must appear in `required`, so the new fields use `nullable()` (not
// `nullable().default(null)`) to keep them required at the schema level — the
// LLM must explicitly emit a value. `substance_use_acute` is nullable so the
// LLM can mark the topic as not relevant in this session (`null`).
const RiskAssessmentGenerationSchema = z.object({
  suicidality: z.enum(['none', 'passive', 'active', 'acute']),
  self_harm: z.enum(['none', 'historic', 'current']),
  heteroaggression: z.enum(['none', 'verbal', 'plan']),
  substance_use_acute: z.enum(['none', 'suspected', 'confirmed']).nullable(),
  notes: z.string(),
})

// Risk assessment used at the load boundary (parsing stored `summary_json`).
// Legacy rows generated before T4 lack `heteroaggression` and
// `substance_use_acute` entirely; defaults preserve their parseability.
const RiskAssessmentLoadSchema = z.object({
  suicidality: z.enum(['none', 'passive', 'active', 'acute']),
  self_harm: z.enum(['none', 'historic', 'current']),
  heteroaggression: z.enum(['none', 'verbal', 'plan']).default('none'),
  substance_use_acute: z
    .enum(['none', 'suspected', 'confirmed'])
    .nullable()
    .default(null),
  notes: z.string(),
})

const AssessmentCoreFields = {
  chief_complaint: z.string(),
  presenting_issues: z.array(z.string()),
  mood_affect: z.string(),
  cognitive_patterns: z.array(z.string()),
  questionnaires: z.array(
    z.object({
      code: z.string(),
      score: z.number(),
      band: z.string(),
      flags: z.array(
        z.object({ itemOrder: z.number(), reason: z.string() }),
      ),
    }),
  ),
  areas_for_exploration: z.array(z.string()),
  preliminary_impression: z.string(),
  recommended_actions_for_clinician: z.array(z.string()),
  patient_facing_summary: z.string(),
} as const

export const PROTOCOL_COVERAGE = ['on_track', 'partial', 'off_track'] as const
export type ProtocolCoverage = (typeof PROTOCOL_COVERAGE)[number]

// Schema used by `generateObject` for OpenAI strict structured outputs: every
// property must appear in `required`, so `proposed_tasks` and the new
// risk_assessment fields have NO defaults here. The LLM is instructed to emit
// an empty array / explicit null when not applicable.
export const AssessmentGenerationSchema = z.object({
  ...AssessmentCoreFields,
  risk_assessment: RiskAssessmentGenerationSchema,
  // Clinician-only fields signed by Pablo (ADR-024 §9). The patient reads the
  // report through an RPC that returns `patient_facing_summary` alone.
  diagnostic_impression: z.string().nullable(),
  protocol_coverage: z.enum(PROTOCOL_COVERAGE).nullable(),
  techniques_applied: z.array(z.string()),
  proposed_tasks: z.array(ProposedTaskSchema),
})

// Schema used at load boundaries (parsing stored `summary_json`). Legacy rows
// that predate Plan 6 lack `proposed_tasks`; legacy rows that predate Plan 7
// T4 lack `heteroaggression` and `substance_use_acute`; those before v1.3.0
// lack the clinician-only protocol and diagnostic fields. Defaults keep those
// rows parseable without a BD migration (summary_json is jsonb).
export const AssessmentSchema = z.object({
  ...AssessmentCoreFields,
  risk_assessment: RiskAssessmentLoadSchema,
  diagnostic_impression: z.string().nullable().default(null),
  // Copied from `clinical_sessions` when the report is generated, never
  // written by the model. Null in older reports.
  protocol_phase: z.number().int().min(1).max(8).nullable().default(null),
  protocol_coverage: z.enum(PROTOCOL_COVERAGE).nullable().default(null),
  techniques_applied: z.array(z.string()).default([]),
  proposed_tasks: z.array(ProposedTaskSchema).default([]),
})

export type AssessmentSummary = z.infer<typeof AssessmentSchema>

export class AssessmentSkippedError extends Error {
  constructor(public reason: 'session_too_short' | 'no_session' | 'already_exists') {
    super(`Assessment skipped: ${reason}`)
  }
}

export async function generateAssessment(
  supabase: Supabase,
  sessionId: string,
): Promise<AssessmentRow> {
  const { data: session, error: sessionError } = await supabase
    .from('clinical_sessions')
    .select('id, user_id, conversation_id, opened_at, closed_at, closure_reason, protocol_phase')
    .eq('id', sessionId)
    .single()

  if (sessionError || !session) {
    throw new AssessmentSkippedError('no_session')
  }

  const { data: existing } = await supabase
    .from('assessments')
    .select('id')
    .eq('session_id', sessionId)
    .eq('assessment_type', 'closure')
    .maybeSingle()

  if (existing) {
    throw new AssessmentSkippedError('already_exists')
  }

  const { data: msgRows, error: msgError } = await supabase
    .from('messages')
    .select('role, parts, created_at')
    .eq('conversation_id', session.conversation_id)
    .eq('visible_to_user', true)
    .order('created_at', { ascending: true })

  if (msgError) throw msgError

  const messages = msgRows ?? []
  const userMessageCount = messages.filter((m) => m.role === 'user').length
  if (userMessageCount < MIN_USER_MESSAGES) {
    throw new AssessmentSkippedError('session_too_short')
  }

  const transcript = messages
    .slice(-MAX_TRANSCRIPT_MESSAGES)
    .map((m) => {
      const text = extractText(m.parts)
      const speaker = m.role === 'user' ? 'Paciente' : 'Serenia'
      return `${speaker}: ${text}`
    })
    .filter((line) => line.length > 0)
    .join('\n')

  const questionnaireFacts = await loadQuestionnaireFacts(supabase, sessionId, session.user_id)
  const questionnaireBlocks = questionnaireFacts.map(({ name, report }) =>
    `- ${report.code} (${name}): puntuación ${report.score}, banda ${report.band}, flags ${JSON.stringify(report.flags)}`,
  )

  const { data: riskRows, error: riskError } = await supabase
    .from('risk_events')
    .select('risk_type, severity, source_type, created_at, payload_json')
    .eq('session_id', sessionId)
    .order('created_at', { ascending: true })

  if (riskError) throw riskError
  const riskBlocks = (riskRows ?? []).map(formatRiskEventForAssessment)

  const closureNote = session.closure_reason
    ? `Cierre de sesión: ${session.closure_reason}.`
    : 'Sesión sin motivo de cierre registrado.'

  const protocol = await loadReportProtocolContext(supabase, session)

  const userPrompt = [
    closureNote,
    '',
    '## Sesión actual',
    protocol.block,
    '',
    '## Transcripción (últimos mensajes)',
    transcript || '(sin transcripción)',
    '',
    '## Resultados de cuestionarios',
    questionnaireBlocks.length > 0
      ? questionnaireBlocks.join('\n')
      : '(ninguno en esta sesión)',
    '',
    '## Eventos de riesgo',
    riskBlocks.length > 0 ? riskBlocks.join('\n') : '(ninguno)',
  ].join('\n')

  const systemPrompt = getClinicalReportPrompt(session.user_id)

  const policy = resolveTaskPolicy('closureReport')
  const { object: summary, usage } = await generateObject({
    model: resolveTaskModel(policy),
    maxRetries: policy.maxRetries,
    maxOutputTokens: policy.maxOutputTokens,
    abortSignal: AbortSignal.timeout(policy.timeoutMs),
    schema: AssessmentGenerationSchema,
    system: systemPrompt,
    prompt: userPrompt,
  }).catch(() => {
    // SDK errors can include transcript/output and nested causes. Only this
    // safe failure crosses logging, persistence and durable retry boundaries.
    throw new Error('assessment_generation_failed')
  })

  console.info('[assessment] generated', {
    sessionId,
    usage,
    requestedModel: policy.modelId,
  })

  const { data: inserted, error: insertError } = await supabase
    .from('assessments')
    .insert({
      user_id: session.user_id,
      session_id: session.id,
      assessment_type: 'closure',
      status: 'draft_ai',
      generated_by: 'ai',
      summary_json: finalizeGeneratedSummary(summary, protocol, questionnaireFacts.map(fact => fact.report)) as unknown as NonNullable<Json>,
    })
    .select()
    .single()

  if (insertError) throw insertError
  return inserted
}

function extractText(parts: unknown): string {
  if (!Array.isArray(parts)) return ''
  return parts
    .filter(
      (p): p is { type: 'text'; text: string } =>
        typeof p === 'object' &&
        p !== null &&
        (p as { type?: unknown }).type === 'text' &&
        typeof (p as { text?: unknown }).text === 'string',
    )
    .map((p) => p.text)
    .join('')
}
