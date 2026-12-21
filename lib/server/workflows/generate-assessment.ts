import { generateObject } from 'ai'
import { FatalError } from 'workflow'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/lib/shared/supabase/types'
import { createServiceRoleClient } from '@/lib/server/supabase/server'
import { resolveTaskPolicy } from '@/lib/shared/llm/task-policy'
import { resolveTaskModel } from '@/lib/server/llm/model-resolver'
import { getClinicalReportPrompt } from '@/lib/server/llm/prompts'
import { formatRiskEventForAssessment } from '@/lib/server/assessments/risk-observation'
import { loadQuestionnaireFacts } from '@/lib/server/assessments/questionnaire-facts'
import { finalizeGeneratedSummary, loadReportProtocolContext } from '@/lib/server/assessments/protocol-context'
import {
  AssessmentGenerationSchema,
  MAX_TRANSCRIPT_MESSAGES,
  type AssessmentSummary,
} from '@/lib/server/assessments/generator'

type Supabase = SupabaseClient<Database>

const MIN_USER_MESSAGES = 3
const MAX_TRANSCRIPT_CHARS = 80_000

export type RejectionContext = {
  rejectionReason: string
  clinicalNotes: string | null
}

export type GenerateAssessmentInput = {
  sessionId: string
  rejectionContext?: RejectionContext
  jobToken?: string
}

type LoadedSession = {
  id: string
  user_id: string
  conversation_id: string
  closure_reason: string | null
}

// ---------------------------------------------------------------------------
// Workflow
// ---------------------------------------------------------------------------

/**
 * Background generation of the closure assessment for a clinical session.
 *
 * Pipeline:
 *   1. loadClosedSessionStep    → confirm session is closed; bail if missing.
 *   2. assessmentExistsStep     → idempotency: bail if a closure row exists.
 *   3. generateAssessmentStep   → build prompt + call LLM. Retried on errors.
 *   4. persistAssessmentStep    → insert row with status='draft_ai'.
 *
 * On final failure of (3) after retries, the catch block invokes
 * `recordManualReviewStep` to insert a row with status='requires_manual_review'
 * so the clinician can regenerate from the inbox.
 */
export async function generateAssessmentWorkflow(
  input: GenerateAssessmentInput,
) {
  'use workflow'

  const { sessionId, rejectionContext, jobToken } = input
  if (jobToken && !(await assessmentJobStep(sessionId, jobToken, 'start'))) return { status: 'skipped' as const, reason: 'job_claim_lost' as const }

  console.info('[assessment-workflow]', {
    sessionId,
    step: 'workflow_started',
    hasRejectionContext: Boolean(rejectionContext),
  })

  const session = await loadClosedSessionStep(sessionId)
  if (!session) {
    console.info('[assessment-workflow]', {
      sessionId,
      step: 'session_not_found_or_open',
      action: 'terminate',
    })
    return { status: 'skipped' as const, reason: 'no_session' as const }
  }

  const exists = await assessmentExistsStep(sessionId)
  if (exists) {
    console.info('[assessment-workflow]', {
      sessionId,
      step: 'already_exists',
      action: 'terminate',
    })
    if (jobToken) await assessmentJobStep(sessionId, jobToken, 'completed')
    return { status: 'skipped' as const, reason: 'already_exists' as const }
  }

  let summary: AssessmentSummary
  try {
    summary = await generateAssessmentStep(session, rejectionContext, jobToken)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[assessment-workflow]', {
      sessionId,
      step: 'generate_failed_final',
      error: message,
    })
    await recordManualReviewStep(session, message, jobToken)
    if (jobToken) await assessmentJobStep(sessionId, jobToken, 'completed')
    return { status: 'manual_review' as const, error: message }
  }

  await persistAssessmentStep(session, summary, jobToken)
  if (jobToken) await assessmentJobStep(sessionId, jobToken, 'completed')
  console.info('[assessment-workflow]', {
    sessionId,
    step: 'completed',
  })
  return { status: 'completed' as const }
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/**
 * Reads the clinical session by id using service-role. Returns null if the
 * session does not exist or is still open.
 *
 * Marked retryable for transient DB hiccups but `FatalError` on missing rows
 * to avoid 3 retries when the session simply was not found.
 */
export async function loadClosedSessionStep(
  sessionId: string,
): Promise<LoadedSession | null> {
  'use step'

  const supabase = serviceClient()
  const { data, error } = await supabase
    .from('clinical_sessions')
    .select('id, user_id, conversation_id, status, closure_reason')
    .eq('id', sessionId)
    .maybeSingle()

  if (error) throw error
  if (!data) return null
  if (data.status !== 'closed') {
    // Don't retry — the workflow was enqueued before close was committed,
    // or the row got reopened. Either way, generating an assessment would be
    // wrong. Treat as a soft skip.
    console.info('[assessment-workflow]', {
      sessionId,
      step: 'session_not_closed',
      status: data.status,
    })
    return null
  }
  await assertConversationOwner(supabase, data.conversation_id, data.user_id)
  return {
    id: data.id,
    user_id: data.user_id,
    conversation_id: data.conversation_id,
    closure_reason: data.closure_reason,
  }
}

/**
 * Idempotency check: returns true if a "live" closure assessment already
 * exists for this session.
 *
 * "Live" means status NOT IN ('superseded', 'rejected') — i.e. only rows
 * that should block a regeneration. This MUST stay in sync with the partial
 * unique index `assessments_session_closure_live_unique` defined in
 * migration 20260424000004, which enforces at-most-one-live row per session
 * at the BD level. The persist step traps 23505 as a safety net.
 *
 * Why filter out `rejected` and `superseded`:
 *  - When a clinician rejects a draft, T-B's regenerate flow marks it as
 *    `superseded` and enqueues this workflow. If we counted rejected /
 *    superseded rows here, the workflow would short-circuit on
 *    `already_exists` and never produce the new draft — bug that closes the
 *    rejection-regeneration loop.
 *  - Plan 5's edit flow already uses `superseded` as the audit-history
 *    marker for prior versions; we never want a superseded row to block a
 *    new live draft.
 */
export async function assessmentExistsStep(
  sessionId: string,
): Promise<boolean> {
  'use step'

  const supabase = serviceClient()
  const { data, error } = await supabase
    .from('assessments')
    .select('id')
    .eq('session_id', sessionId)
    .eq('assessment_type', 'closure')
    .not('status', 'in', '("superseded","rejected")')
    .maybeSingle()

  if (error) throw error
  return Boolean(data)
}

/**
 * Build the user prompt from the transcript + questionnaires + risk events,
 * then call the LLM and return the validated structured summary.
 *
 * Retryable on any error (network, LLM 5xx, schema validation transient
 * issues). Throws `FatalError` only if there are not enough user messages —
 * retrying won't fix a too-short session.
 */
export async function generateAssessmentStep(
  session: LoadedSession,
  rejectionContext?: RejectionContext,
  jobToken?: string,
): Promise<AssessmentSummary> {
  'use step'

  const supabase = serviceClient()

  if (jobToken && !(await checkAssessmentJob(supabase, session.id, jobToken, 'check'))) throw new FatalError('Assessment job claim lost')

  // Each durable retry rechecks the relationship before elevated reads.
  const { data: current, error: sessionError } = await supabase.from('clinical_sessions')
    .select('user_id, conversation_id, status, closed_at, protocol_phase').eq('id', session.id).maybeSingle()
  if (sessionError) throw sessionError
  if (!current || current.status !== 'closed' || current.user_id !== session.user_id || current.conversation_id !== session.conversation_id) {
    throw new FatalError('Session ownership changed')
  }
  await assertConversationOwner(supabase, current.conversation_id, current.user_id)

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
    throw new FatalError(
      `Session ${session.id} has only ${userMessageCount} user messages; min is ${MIN_USER_MESSAGES}`,
    )
  }

  if (messages.length > MAX_TRANSCRIPT_MESSAGES) throw new FatalError('Transcript exceeds safe context limit; manual review required')
  const transcript = messages
    .map((m) => {
      const text = extractText(m.parts)
      const speaker = m.role === 'user' ? 'Paciente' : 'Serenia'
      return `${speaker}: ${text}`
    })
    .filter((line) => line.length > 0)
    .join('\n')
  // Measure only what reaches the model. Stored parts also carry reasoning and
  // tool payloads, which pushed ordinary ~14-turn sessions past the limit.
  if (transcript.length > MAX_TRANSCRIPT_CHARS) throw new FatalError('Transcript exceeds safe context limit; manual review required')

  const questionnaireFacts = await loadQuestionnaireFacts(supabase, session.id, session.user_id)
  const questionnaireBlocks: string[] = []
  for (const { instanceId, name, report } of questionnaireFacts) {
    // Preserve the existing item-level context for assistive judgment. Scored
    // report fields come exclusively from the authoritative loader above.
    const { data: answerRows, error: answerError } = await supabase
      .from('questionnaire_answers')
      .select('answer_raw, answer_numeric, item:questionnaire_items!inner(order_index, prompt)')
      .eq('instance_id', instanceId)
    if (answerError) throw answerError
    const flagsLabel = report.flags.length > 0 ? JSON.stringify(report.flags) : 'ninguno'
    const headerLine = `- ${report.code} (${name}): puntuación ${report.score}, banda ${report.band}, flags ${flagsLabel}`

    const itemLines = formatItemLines(answerRows, report.code)
    questionnaireBlocks.push(
      itemLines.length > 0
        ? `${headerLine}\n${itemLines.map((l) => `  ${l}`).join('\n')}`
        : headerLine,
    )
  }

  const { data: riskRows, error: riskError } = await supabase
    .from('risk_events')
    .select('risk_type, severity, source_type, created_at, payload_json')
    .eq('session_id', session.id)
    .eq('user_id', session.user_id)
    .order('created_at', { ascending: true })

  if (riskError) throw riskError
  const riskBlocks = (riskRows ?? []).map(formatRiskEventForAssessment)

  const closureNote = session.closure_reason
    ? `Cierre de sesión: ${session.closure_reason}.`
    : 'Sesión sin motivo de cierre registrado.'

  const protocol = await loadReportProtocolContext(supabase, current)

  const sections = [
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
  ]

  if (rejectionContext) {
    sections.push('', '## Contexto de regeneración (informe rechazado previamente)')
    sections.push(`Motivo del rechazo: ${rejectionContext.rejectionReason}`)
    if (rejectionContext.clinicalNotes) {
      sections.push(`Notas del clínico: ${rejectionContext.clinicalNotes}`)
    }
  }

  const userPrompt = sections.join('\n')
  const systemPrompt = getClinicalReportPrompt(session.user_id)

  const policy = resolveTaskPolicy('closureReport')
  const { object: summary, usage } = await generateObject({
    model: resolveTaskModel(policy),
    maxRetries: policy.maxRetries,
    schema: AssessmentGenerationSchema,
    abortSignal: AbortSignal.timeout(policy.timeoutMs),
    maxOutputTokens: policy.maxOutputTokens,
    system: systemPrompt,
    prompt: userPrompt,
  }).catch(() => {
    // SDK errors can include transcript/output and nested causes. Only this
    // safe failure crosses logging, persistence and durable retry boundaries.
    throw new Error('assessment_generation_failed')
  })

  console.info('[assessment-workflow]', {
    sessionId: session.id,
    step: 'generate_succeeded',
    usage,
    requestedModel: policy.modelId,
  })

  return finalizeGeneratedSummary(summary, protocol, questionnaireFacts.map(fact => fact.report))
}
generateAssessmentStep.maxRetries = 3

/**
 * Insert the generated assessment as a draft. If a duplicate insert race
 * occurs (e.g. a stale-session cron fired while the user-triggered close also
 * enqueued the workflow), gracefully treat it as success.
 */
export async function persistAssessmentStep(
  session: LoadedSession,
  summary: AssessmentSummary,
  jobToken?: string,
): Promise<void> {
  'use step'

  const supabase = serviceClient()
  if (jobToken) {
    await finishAssessmentJob(supabase, session.id, jobToken, 'draft_ai', summary as unknown as Json)
    return
  }
  const { error } = await supabase.from('assessments').insert({
    user_id: session.user_id,
    session_id: session.id,
    assessment_type: 'closure',
    status: 'draft_ai',
    generated_by: 'ai',
    summary_json: summary as unknown as NonNullable<Json>,
  })

  if (error) {
    if (isUniqueViolation(error)) {
      console.info('[assessment-workflow]', {
        sessionId: session.id,
        step: 'persist_duplicate_ignored',
      })
      return
    }
    throw error
  }
}

/**
 * Final-failure recovery: persist a row with status='requires_manual_review'
 * so the clinician's inbox surfaces this session and can regenerate manually
 * (T-B will wire the regenerate CTA).
 */
export async function recordManualReviewStep(
  session: LoadedSession,
  errorMessage: string,
  jobToken?: string,
): Promise<void> {
  'use step'

  const supabase = serviceClient()
  const failurePayload = {
    generation_failure: {
      error: errorMessage,
      occurred_at: new Date().toISOString(),
    },
  }

  if (jobToken) {
    await finishAssessmentJob(supabase, session.id, jobToken, 'requires_manual_review', failurePayload as unknown as Json)
    return
  }

  const { error } = await supabase.from('assessments').insert({
    user_id: session.user_id,
    session_id: session.id,
    assessment_type: 'closure',
    status: 'requires_manual_review',
    generated_by: 'ai',
    summary_json: failurePayload as unknown as NonNullable<Json>,
  })

  if (error) {
    if (isUniqueViolation(error)) {
      console.info('[assessment-workflow]', {
        sessionId: session.id,
        step: 'manual_review_duplicate_ignored',
      })
      return
    }
    throw error
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function serviceClient(): Supabase {
  // The workflow runs outside the request scope. Always service-role.
  return createServiceRoleClient()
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

function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const code = (err as { code?: unknown }).code
  return code === '23505'
}

/**
 * Format the per-item answers of a questionnaire instance into one line per
 * item, sorted by `order_index`. Defensive against the various shapes the
 * Supabase JOIN can return (object, array, missing) and against malformed
 * rows so a partial DB state never crashes the assessment generation.
 *
 * Returns an empty array when there are no usable rows; the caller falls
 * back to the aggregated header-only line in that case.
 *
 * Why `answer_raw` is preferred over `answer_numeric`: the questionnaire
 * frontend (`components/chat/questionnaire-card.tsx`) stores the human label
 * (e.g. "Sí", "No", "Casi todos los días") in `answer_raw` and the numeric
 * coding in `answer_numeric`. Feeding the LLM the labels makes the binding
 * rules in `clinical-report.md` directly checkable ("ítem 5 = No"). We only
 * fall back to the numeric if the label is missing for any reason.
 */
function formatItemLines(rows: unknown, code: string): string[] {
  if (!Array.isArray(rows)) return []

  type Parsed = { order: number; prompt: string; answer: string; numeric: number | undefined }
  const parsed: Parsed[] = []

  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const r = row as {
      answer_raw?: unknown
      answer_numeric?: unknown
      item?: unknown
    }

    // The embedded `item` shape from a !inner join is normally an object,
    // but supabase-js sometimes wraps single rows as a 1-element array.
    const itemRaw = Array.isArray(r.item) ? r.item[0] : r.item
    if (typeof itemRaw !== 'object' || itemRaw === null) continue
    const item = itemRaw as { order_index?: unknown; prompt?: unknown }

    if (typeof item.order_index !== 'number') continue
    if (typeof item.prompt !== 'string' || item.prompt.length === 0) continue

    let answer: string
    if (typeof r.answer_raw === 'string' && r.answer_raw.length > 0) {
      answer = r.answer_raw
    } else if (typeof r.answer_numeric === 'number') {
      answer = String(r.answer_numeric)
    } else {
      continue
    }

    parsed.push({ order: item.order_index, prompt: item.prompt, answer,
      numeric: typeof r.answer_numeric === 'number' ? r.answer_numeric : undefined })
  }

  parsed.sort((a, b) => a.order - b.order)
  return parsed.map((p) => {
    // validateAnswers normalizes CSSRS skip branches to zero. Those rows do
    // not establish that the person was asked or explicitly denied the item.
    // Preserve scoring, but never turn a normalized zero into direct evidence.
    const skipParent = code === 'CSSRS'
      ? [3, 4, 5].includes(p.order) ? 2 : p.order === 7 ? 6 : null
      : null
    const skipApplies = skipParent !== null && parsed.some(item => item.order === skipParent && item.numeric === 0)
    let answer = p.answer
    const normalizedLabel = p.answer.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    const labelValue = ['si', '1'].includes(normalizedLabel) ? 1 : ['no', '0'].includes(normalizedLabel) ? 0 : null
    if (code === 'CSSRS' && labelValue !== null && p.numeric !== undefined && labelValue !== p.numeric) {
      answer += ` [Discrepancia entre etiqueta y valor numérico ${p.numeric}; requiere revisión]`
    } else if (skipApplies && p.numeric === 0) {
      answer = `[No aplicable por regla de salto desde ítem ${skipParent}; valor 0 normalizado, sin constancia de respuesta directa]`
    } else if (skipApplies) {
      // Do not hide a contradictory positive or an unverified coding as a
      // skipped negative. Keep the supplied value visible for human review.
      answer += ' [Discrepancia con regla de salto; requiere revisión]'
    }
    return `Item ${p.order}: ${p.prompt} — ${answer}`
  })
}

async function assertConversationOwner(supabase: Supabase, conversationId: string, userId: string) {
  const { data, error } = await supabase.from('conversations')
    .select('id, user_id').eq('id', conversationId).maybeSingle()
  if (error) throw error
  if (!data || data.user_id !== userId) throw new FatalError('Conversation ownership mismatch')
}

export async function assessmentJobStep(sessionId: string, token: string, action: string): Promise<boolean> {
  'use step'
  return checkAssessmentJob(serviceClient(), sessionId, token, action)
}

async function checkAssessmentJob(supabase: Supabase, sessionId: string, token: string, action: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('update_assessment_job', { p_session_id: sessionId, p_token: token, p_action: action })
  if (error) throw error
  return Boolean(data)
}


async function finishAssessmentJob(supabase: Supabase, sessionId: string, token: string, status: string, summary: Json): Promise<void> {
  const { data, error } = await supabase.rpc('finish_assessment_job', { p_session_id: sessionId, p_token: token, p_status: status, p_summary: summary })
  if (error) throw error
  if (!data) throw new FatalError('Assessment job claim lost')
}
