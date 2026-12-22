import { convertToModelMessages, createUIMessageStreamResponse, stepCountIs, streamText, tool, type UIMessage, type UIMessageChunk } from 'ai'
import { z } from 'zod'
import { after } from 'next/server'
import { createAuthenticatedClient } from '@/lib/server/supabase/server'
import { requireOwnedSession } from '@/lib/server/sessions/authorization'
import { resolveTaskPolicy } from '@/lib/shared/llm/task-policy'
import { resolveTaskModel, resolveTaskProvider } from '@/lib/server/llm/model-resolver'
import { getSessionTherapistPrompt } from '@/lib/server/llm/prompts'
import { getOrResolveActiveSession, isSessionExpired } from '@/lib/server/sessions/service'
import { isSessionInactive } from '@/lib/shared/chat/session-time'
import { buildSessionTimeNotice } from '@/lib/server/chat/session-time-notice'
import { classifyCrisisSignal, classifySafetyClarificationReply, type CrisisRiskType, type SafetyClarificationReply } from '@/lib/shared/chat/crisis-detector'
import { getSessionSafetyState } from '@/lib/server/chat/safety-state'
import { buildCrisisNotice } from '@/lib/shared/chat/crisis-notice'
import { buildQuestionnaireResultNotice } from '@/lib/shared/chat/questionnaire-result-notice'
import { createInstance, getActiveInstanceForSession } from '@/lib/server/questionnaires/service'
import { listPatientCodes, type QuestionnaireCode } from '@/lib/shared/questionnaires/registry'
import { buildPatientContext } from '@/lib/server/patient-context/builder'
import { assemblePlan6ContextPieces } from '@/lib/server/chat/assemble-plan6-prompt'
import { buildChatSystemPrompt } from '@/lib/server/chat/system-prompt'
import { logContextInjection } from '@/lib/server/patient-context/telemetry'
import { enqueueAssessmentGeneration } from '@/lib/server/workflows'
import { ChatRequestSchema, acceptsClosure, checkContextBudget, readBoundedJson } from '@/lib/server/chat/request-boundary'
import type { Json } from '@/lib/shared/supabase/types'
import type { ProtocolPhase } from '@/lib/shared/protocol/render-phase'
import { SAFETY_RESOURCES } from '@/lib/shared/safety-resources'
import { clinicalPilotEnabled } from '@/lib/server/llm/clinical-pilot'
import { loadQuestionnaireFacts } from '@/lib/server/assessments/questionnaire-facts'
import { renderPilotQuestionnaireFacts } from '@/lib/server/chat/pilot-questionnaire-context'
import { modelHistoryParts } from '@/lib/server/chat/tool-feedback'
import { progressiveProfileEnabled } from '@/lib/server/profile/config'
import { loadProfileContext } from '@/lib/server/profile/context'
import { enqueueProfileExtraction } from '@/lib/server/profile/dispatch'

export const maxDuration = 60
// Mirrors the limit enforced by begin_chat_turn_after_onboarding.
const MAX_TURN_ATTEMPTS = 3

function replay(chunks: UIMessageChunk[]) {
  return createUIMessageStreamResponse({ stream: new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close() } }), headers: { 'Cache-Control': 'no-store' } })
}
function staticReply(id: string, text: string, marker?: { version: '1'; riskType: Exclude<CrisisRiskType, null>; requestId: string }): { parts: UIMessage['parts']; chunks: UIMessageChunk[] } {
  const parts: UIMessage['parts'] = [{ type: 'text', text }]
  const chunks: UIMessageChunk[] = [{ type: 'start', messageId: id }, { type: 'text-start', id: 'text' }, { type: 'text-delta', id: 'text', delta: text }, { type: 'text-end', id: 'text' }]
  if (marker) {
    const data = { version: marker.version, riskType: marker.riskType, requestId: marker.requestId }
    parts.push({ type: 'data-safety-prompt', data })
    chunks.push({ type: 'data-safety-prompt', data })
  }
  chunks.push({ type: 'finish', finishReason: 'stop' })
  return { parts, chunks }
}

export async function POST(req: Request) {
  const supabase = await createAuthenticatedClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('Unauthorized', { status: 401 })
  let body: z.infer<typeof ChatRequestSchema>
  try { body = ChatRequestSchema.parse(await readBoundedJson(req)) }
  catch { return Response.json({ error: 'Solicitud inválida' }, { status: 400 }) }
  const { sessionId, requestId } = body
  const lastUserText = body.messages[0].parts[0].text
  let owned
  try { owned = await requireOwnedSession(supabase, sessionId) }
  catch { return new Response('Session not found', { status: 404 }) }
  const { session, service } = owned
  const { data: ready, error: readinessError } = await supabase.rpc('get_onboarding_ready')
  if (readinessError || ready !== true) return Response.json({ error: 'Completa los datos y la aceptación vigente', onboardingRequired: true }, { status: 403 })
  const pilot = clinicalPilotEnabled(process.env, user.id)
  const { data: existingTurn, error: existingTurnError } = await service.from('chat_turns').select('request_id,status,attempts,response_chunks,response_parts,safety_answer,safety_answer_risk_type,previous_request_id').eq('session_id', sessionId).eq('user_id', user.id).eq('request_id', requestId).maybeSingle()
  if (existingTurnError) return Response.json({ error: 'No se pudo comprobar el turno. Conserva el texto y reintenta.', requestId }, { status: 503 })
  const retryCandidate = existingTurn?.safety_answer && existingTurn?.safety_answer_risk_type
    ? { category: existingTurn.safety_answer as SafetyClarificationReply, riskType: existingTurn.safety_answer_risk_type as Exclude<CrisisRiskType, null>, promptRequestId: existingTurn.previous_request_id as string | null }
    : null
  const classification = retryCandidate ? { disposition: 'none' as const, riskType: null } : classifyCrisisSignal(lastUserText)
  const directSignal = !retryCandidate && classification.disposition === 'explicit_current'
  const directRiskType = directSignal ? classification.riskType : null
  let promptMarker: { requestId: string; riskType: Exclude<CrisisRiskType, null> } | null = null
  if (!directSignal && !retryCandidate && existingTurn?.status !== 'completed') {
    const { data: priorTurn, error: priorTurnError } = await service.from('chat_turns').select('request_id,status,response_parts').eq('session_id', sessionId).eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (priorTurnError) return Response.json({ error: 'No se pudo comprobar la pregunta de seguridad. Conserva el texto y reintenta.', requestId }, { status: 503 })
    const parts = priorTurn?.status === 'completed' && Array.isArray(priorTurn.response_parts) ? priorTurn.response_parts as Array<{ type?: unknown; data?: unknown }> : []
    const markers = parts.filter(part => part.type === 'data-safety-prompt')
    if (markers.length) {
      const data = markers[0].data as Record<string, unknown> | null
      if (markers.length !== 1 || !data || data.version !== '1' || !['suicidal_ideation', 'self_harm', 'crisis_other'].includes(String(data.riskType)) || data.requestId !== priorTurn?.request_id) {
        return Response.json({ error: 'La pregunta de seguridad anterior no se pudo validar. Conserva el texto y recarga.', requestId }, { status: 422 })
      }
      promptMarker = { requestId: priorTurn!.request_id, riskType: data.riskType as Exclude<CrisisRiskType, null> }
    }
    if (promptMarker && body.safetyPromptRequestId !== promptMarker.requestId) {
      return Response.json({ error: 'La referencia a la pregunta anterior no coincide. Conserva el texto y vuelve a intentarlo.', requestId }, { status: 422 })
    }
    if (!promptMarker && body.safetyPromptRequestId) {
      return Response.json({ error: 'La pregunta de seguridad ya no está pendiente. Conserva el texto y vuelve a intentarlo.', requestId }, { status: 422 })
    }
  }
  const safetyAnswer = directSignal ? null : retryCandidate ?? (promptMarker ? {
    category: classifySafetyClarificationReply(lastUserText),
    riskType: promptMarker.riskType,
    promptRequestId: promptMarker.requestId,
  } : null)
  const isSafetyTurn = directSignal || classification.disposition === 'ambiguous' || safetyAnswer !== null
  const profileMemoryEligible = !isSafetyTurn && progressiveProfileEnabled(process.env, user.id)
  // Resolve only NEW ordinary idle turns. Existing IDs must retain replay and
  // recovery, and safety signals must be recorded before any temporal closure.
  if (session.status === 'open' && !isSafetyTurn && !isSessionExpired(session) && isSessionInactive(session)) {
    const { data: prior, error: priorError } = await service.from('chat_turns').select('request_id').eq('session_id', sessionId).eq('user_id', user.id).eq('request_id', requestId).maybeSingle()
    if (priorError) return Response.json({ error: 'No se pudo comprobar el turno. Conserva el texto y reintenta.' }, { status: 503 })
    if (!prior) {
      try {
        const active = await getOrResolveActiveSession(supabase, user.id)
        if (!active || active.id !== sessionId) return Response.json({ error: 'La sesión se cerró por inactividad. Tu texto no se ha enviado.', sessionClosed: true }, { status: 422 })
      } catch { return Response.json({ error: 'No se pudo comprobar la sesión. Conserva el texto y reintenta.' }, { status: 503 }) }
    }
  }
  const { data: claim, error: claimError } = await service.rpc('begin_chat_turn', {
    p_session_id: sessionId, p_user_id: user.id, p_request_id: requestId, p_text: lastUserText,
    p_crisis: directSignal, p_direct_risk_type: directSignal ? directRiskType ?? undefined : undefined, p_urgent: directSignal,
    p_safety_answer: safetyAnswer?.category ?? undefined,
    p_safety_answer_risk_type: safetyAnswer?.riskType ?? undefined,
    p_safety_answer_required: safetyAnswer !== null,
    p_safety_answer_prompt_request_id: safetyAnswer?.promptRequestId ?? undefined,
    p_profile_memory_eligible: profileMemoryEligible,
  })
  if (claimError) return Response.json({ error: 'El turno no está disponible. Reintenta el mismo mensaje o recarga.', requestId }, { status: claimError.code === '55P03' ? 409 : 422 })
  const turn = claim as { replay: boolean; token: string; chunks?: UIMessageChunk[]; urgent?: boolean; userMessageId: string; safetyAnswer?: SafetyClarificationReply; safetyAnswerRiskType?: CrisisRiskType }
  if (turn.replay) return replay(turn.chunks ?? [])
  if (profileMemoryEligible) {
    after(async () => {
      try { await enqueueProfileExtraction(user.id, 1) } catch { /* Admission already persisted; the durable queue remains recoverable. */ }
    })
  }
  const token = turn.token
  let finalWriteStarted = false
  let createdQuestionnaire: { code: QuestionnaireCode; reason: string; instanceId: string } | null = null
  let closureClarification: string | null = null
  let closeReason: string | null = null
  const crisisResourcesText = `Gracias por contármelo. Esta aplicación no puede evaluar tu situación. Puedes llamar a la ${SAFETY_RESOURCES.suicide.name} (${SAFETY_RESOURCES.suicide.description}). Si estás en peligro inmediato, llama al ${SAFETY_RESOURCES.emergency.phone}. La señal se conserva como provisional para revisión profesional; no es un diagnóstico.`
  const timeClosureText = 'Se ha alcanzado el límite de tiempo y la sesión ha terminado. El cierre queda registrado; cualquier informe que se genere requiere revisión clínica.'
  const unclearAnswerText = `No puedo determinar desde aquí si existe peligro actual. Puedes llamar a ${SAFETY_RESOURCES.suicide.name} (${SAFETY_RESOURCES.suicide.description}) o al ${SAFETY_RESOURCES.emergency.phone} si hay peligro inmediato. No insistiré con la pregunta; puedes cambiar de tema.`
  const negativeAnswerText = 'Gracias por aclararlo. No repetiré la pregunta ahora. ¿Sobre qué te gustaría hablar?'
  const markClosed = (parts: UIMessage['parts'], chunks: UIMessageChunk[], reason: string) => {
    const part = { type: 'data-session-closed' as const, data: { closed: true, reason } }
    parts.push(part)
    chunks.splice(chunks.length - 1, 0, part)
  }
  // Neutral on purpose: wording that matches textContainsSafetyCheck (such as the
  // helpline's full name) would count as a safety screening that never happened.
  const incompleteReplyText = `No he podido completar una respuesta a tu mensaje. Puedes contármelo con otras palabras o hablar de otra cosa. Si necesitas ayuda inmediata, llama al ${SAFETY_RESOURCES.suicide.phone} (gratuito, 24 horas) o al ${SAFETY_RESOURCES.emergency.phone} en caso de emergencia.`
  const finishStaticReply = async (closeReason: string | null, textOverride?: string, marker?: { version: '1'; riskType: Exclude<CrisisRiskType, null>; requestId: string }) => {
    // Context/model failures can cross the deadline too. Revalidate at the
    // shared finalizer so fallback success cannot leave an expired turn open.
    if (!closeReason && isSessionExpired(session)) closeReason = 'time_limit'
    let text = textOverride ?? (closeReason === 'time_limit' ? timeClosureText : '')
    if (closeReason === 'time_limit' && !text.startsWith(timeClosureText)) text = `${timeClosureText}\n\n${text || (directSignal ? crisisResourcesText : '')}`
    const response = staticReply(`assistant-${requestId}`, text, marker)
    if (createdQuestionnaire) {
      // The RPC already committed this instance. Preserve that real tool
      // outcome even if the provider failed after executing it, so the client
      // refreshes its SSR card and replay retains the same durable outcome.
      const { code, reason, instanceId } = createdQuestionnaire
      const toolCallId = `persisted-questionnaire-${requestId}`
      const input = { code, reason }, output = { proposed: true, code, instanceId }
      response.parts.push({ type: 'tool-propose_questionnaire', toolCallId, state: 'output-available', input, output })
      response.chunks.splice(response.chunks.length - 1, 0,
        { type: 'tool-input-available', toolCallId, toolName: 'propose_questionnaire', input },
        { type: 'tool-output-available', toolCallId, output })
    }
    if (closeReason) markClosed(response.parts, response.chunks, closeReason)
    finalWriteStarted = true
    const { error } = await service.rpc('finish_chat_turn', { p_session_id: sessionId, p_request_id: requestId, p_token: token, p_parts: response.parts as Json, p_chunks: response.chunks as unknown as Json, p_close_reason: closeReason ?? undefined })
    if (error) throw error
    if (closeReason) void enqueueAssessmentGeneration({ sessionId }).catch(() => console.error('[chat] outbox recovery pending'))
    return replay(response.chunks)
  }
  const prepareContext = async () => {
    const { data: rows, error: historyError } = await service.from('messages').select('id, role, parts, created_at').eq('session_id', sessionId).eq('conversation_id', session.conversation_id).order('created_at', { ascending: true }).order('id', { ascending: true }).limit(161)
    if (historyError) throw historyError
    if (!rows || rows.length >= 161 || !rows.some(row => row.id === turn.userMessageId)) throw new Error('context_limit')
    // Full parts stay available for UI rehydration. The pilot additionally
    // projects confirmed known tool outcomes, never their free-form arguments.
    const messages: UIMessage[] = (rows ?? []).filter(row => row.role === 'user' || row.role === 'assistant').map(row => {
      const role = row.role as 'user' | 'assistant'
      return { id: row.id, role, parts: modelHistoryParts(role, row.parts, pilot) }
    }).filter(message => message.parts.length > 0)
    checkContextBudget(messages)
    const safetyState = await getSessionSafetyState(supabase, sessionId, session.opened_at, { strict: pilot })
    const crisisNotice = buildCrisisNotice({ safetyState, crisis: { detected: false, matchedTerms: [] } })
    const questionnaireNotice = pilot
      ? renderPilotQuestionnaireFacts(await loadQuestionnaireFacts(supabase, sessionId, user.id))
      : await loadQuestionnaireResultNotice(supabase, sessionId, session.opened_at, session.conversation_id)
    let patientContextBlock = '', riskOpeningNotice = '', intakeBlock = '', protocolPhaseBlock = ''
    if (process.env.FEATURE_CROSS_SESSION_CONTEXT === 'on') {
      try {
        // Elevated private context only after getUser + session/conversation
        // ownership above. This internal snapshot never goes to the client.
        const ctx = await buildPatientContext({ supabase: service, userId: user.id, sessionId, protocolPhase: session.protocol_phase as ProtocolPhase })
        const pieces = assemblePlan6ContextPieces(ctx)
        ;({ patientContextBlock, riskOpeningNotice, intakeBlock, protocolPhaseBlock } = pieces)
        void logContextInjection({ userId: user.id, sessionId, ...pieces.telemetry }).catch(() => console.error('[context-telemetry] failed'))
      } catch {
        console.error('[patient-context] unavailable')
      }
    }
    const timeNotice = buildSessionTimeNotice(session.opened_at)
    const profileContextBlock = await loadProfileContext(supabase, lastUserText, user.id)
    const promptPieces = { basePrompt: getSessionTherapistPrompt(user.id), riskOpeningNotice, crisisNotice, questionnaireNotice, timeNotice, intakeBlock, patientContextBlock, protocolPhaseBlock }
    let systemPrompt = buildChatSystemPrompt({ ...promptPieces, profileContextBlock })
    try { checkContextBudget([systemPrompt, ...messages]) }
    catch (error) {
      if (!profileContextBlock) throw error
      // Optional memory cannot break an otherwise admissible conversation.
      systemPrompt = buildChatSystemPrompt(promptPieces)
      checkContextBudget([systemPrompt, ...messages])
    }
    return { messages, systemPrompt }
  }
  let awaitingGeneration = false
  let generationTimeExpired = false
  try {
    // Direct and unclear signals use deterministic responses for every cohort.
    if (isSessionExpired(session)) {
      const timeResponse = directSignal
        ? crisisResourcesText
        : safetyAnswer?.category === 'affirmative'
          ? crisisResourcesText
          : safetyAnswer?.category === 'unclear'
            ? unclearAnswerText
            : safetyAnswer?.category === 'negative'
              ? negativeAnswerText
              : ''
      const timeText = timeResponse ? `${timeClosureText}\n\n${timeResponse}` : timeClosureText
      return await finishStaticReply('time_limit', timeText)
    }
    if (directSignal) return await finishStaticReply(null, crisisResourcesText)
    if (classification.disposition === 'ambiguous' && !safetyAnswer) {
      const question = classification.riskType === 'self_harm'
        ? '¿Estás pensando en hacerte daño intencionalmente ahora? Puedes responder «sí», «no», «no lo sé» o cambiar de tema.'
        : '¿Estás pensando en suicidarte ahora? Puedes responder «sí», «no», «no lo sé» o cambiar de tema.'
      return await finishStaticReply(null, question, { version: '1', riskType: classification.riskType ?? 'crisis_other', requestId })
    }
    if (safetyAnswer && safetyAnswer.category !== 'skip') {
      const text = safetyAnswer.category === 'affirmative'
        ? crisisResourcesText
        : safetyAnswer.category === 'negative'
          ? negativeAnswerText
          : unclearAnswerText
      return await finishStaticReply(null, text)
    }
    let context: Awaited<ReturnType<typeof prepareContext>>
    try { context = await prepareContext() }
    catch (error) {
      throw error
    }
    if (isSessionExpired(session)) return await finishStaticReply('time_limit')
    const { messages, systemPrompt } = context
    const patientCodes = listPatientCodes()
    let proposal: string | null = null
    let modelStep = 0
    let toolContinuationRequired = false
    let validToolContinuation = false
    let lastFinishReason: string | null = null
    let lastStepCalledTools = false
    let actionQueue: Promise<unknown> = Promise.resolve()
    const runToolAction = <T,>(action: () => Promise<T>) => {
      if (!pilot) return action()
      const result = actionQueue.then(async () => {
        if (modelStep > 0) return { skipped: true as const, reason: 'tool_followup_read_only' as const }
        if (closeReason) return { skipped: true as const, reason: 'session_closing' as const }
        return action()
      })
      // Serialize operations even when the provider emits parallel calls.
      // A rejected action still reaches the SDK as an error result.
      actionQueue = result.catch(() => undefined)
      return result
    }
    const close = async (reason: string) => {
      const { data, error } = await service.rpc('close_chat_turn', { p_session_id: sessionId, p_request_id: requestId, p_token: token, p_reason: reason })
      if (error) throw error
      if (!data) return { closed: false, reason: 'confirmation_required' }
      closeReason = reason
      return { closed: true, reason }
    }
    const policy = resolveTaskPolicy('conversation')
    const model = resolveTaskModel(policy)
    // Anthropic Messages rejects tool_use/tool_result history without tool
    // definitions, so its read-only follow-up keeps the definitions and sends
    // tool_choice none. Execution stays blocked by runToolAction either way.
    const followUpTools = resolveTaskProvider(policy) === 'anthropic' ? {} : { activeTools: [] as never[] }
    awaitingGeneration = true
    const result = streamText({
      model, system: systemPrompt,
      messages: await convertToModelMessages(messages),
      maxOutputTokens: policy.maxOutputTokens, maxRetries: policy.maxRetries, abortSignal: AbortSignal.timeout(policy.timeoutMs),
      stopWhen: stepCountIs(pilot ? 2 : 1),
      prepareStep: ({ stepNumber, messages: stepMessages, steps }) => {
        if (isSessionExpired(session)) { generationTimeExpired = true; throw new Error('session_time_limit') }
        // The system prompt stays byte-identical for the whole turn: Anthropic
        // binds each thinking block to it and can reject a changed one.
        checkContextBudget([systemPrompt, ...stepMessages])
        if (!pilot) return {}
        modelStep = stepNumber
        if (stepNumber > 0) {
          let remaining = policy.maxOutputTokens
          for (const step of steps) {
            const used = step.usage.outputTokens
            if (typeof used !== 'number' || !Number.isSafeInteger(used) || used < 0) throw new Error('response_limit')
            remaining -= used
          }
          if (remaining <= 0) throw new Error('response_limit')
          return { toolChoice: 'none', ...followUpTools, maxOutputTokens: remaining }
        }
        return {}
      },
      onStepFinish: step => {
        lastFinishReason = step.finishReason
        lastStepCalledTools = step.toolCalls.length > 0
        if (!pilot) return
        if (step.stepNumber === 0) toolContinuationRequired = step.toolCalls.length > 0
        else validToolContinuation = step.toolCalls.length === 0 && step.text.trim().length > 0
      },
      tools: {
        propose_close_session: tool({ description: 'Propone cierre anticipado por user_request o time_limit. Espera aceptación explícita del siguiente turno antes de confirmar. El límite duro se aplica en servidor.', inputSchema: z.object({ reason: z.enum(['user_request','time_limit']) }), execute: async ({ reason }) => runToolAction(async () => { if (isSessionExpired(session)) return { skipped: true, reason: 'time_limit' }; proposal = reason; return { proposed: true, reason } }) }),
        confirm_close_session: tool({ description: 'Confirma exclusivamente la propuesta anterior con el mismo motivo y aceptación explícita del turno siguiente.', inputSchema: z.object({ reason: z.enum(['user_request','time_limit']) }), execute: async ({ reason }) => runToolAction(async () => {
          if (acceptsClosure(lastUserText)) return close(reason)
          let proposalRenewed = false
          const normalized = lastUserText.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()
          if (pilot && /^(si|de acuerdo|vale|acepto)\b/.test(normalized) && !/[?¿]|\b(no|pero|quizas|duda)\b/.test(normalized)) {
            const { data: prior, error } = await service.from('session_close_proposals').select('reason').eq('session_id', sessionId).maybeSingle()
            if (error) throw error
            if (prior?.reason === reason) { proposal = reason; proposalRenewed = true }
          }
          if (pilot) closureClarification = proposalRenewed
            ? 'La sesión sigue abierta. Para confirmar el cierre pendiente, puedes responder «Sí, cerramos».'
            : 'La sesión sigue abierta. Si quieres terminar, podemos volver a proponer el cierre y confirmarlo en el siguiente turno.'
          return { closed: false, reason: 'confirmation_required', proposalRenewed }
        }) }),
        propose_questionnaire: tool({ description: 'Propone PHQ9 o GAD7 para screening y BDI2/BAI para profundización tras primario moderado. C-SSRS (CSSRS) tiene prioridad ante señal suicida/autolesión. Los cuestionarios scored no bloquean otros; como máximo un cuestionario pendiente. Anuncia por texto y espera consentimiento, excepto la atención urgente a seguridad.', inputSchema: z.object({ code: z.enum(patientCodes as [QuestionnaireCode,...QuestionnaireCode[]]), reason: z.string().min(10).max(300) }), execute: async ({ code, reason }) => runToolAction(async () => {
          if (isSessionExpired(session)) return { skipped: true, reason: 'time_limit' }
          if (code !== 'CSSRS' && await getActiveInstanceForSession(supabase, sessionId)) return { skipped: true, reason: 'already_active' }
          if (isSessionExpired(session)) return { skipped: true, reason: 'time_limit' }
          const instance = await createInstance(supabase, { userId: user.id, sessionId, conversationId: session.conversation_id, questionnaireCode: code, triggerReason: reason, requestId, turnToken: token })
          createdQuestionnaire = { code, reason, instanceId: instance.id }
          return { proposed: true, code, instanceId: instance.id }
        }) }),
      },
    })
    let responseMessage: UIMessage | undefined
    const chunks: UIMessageChunk[] = []
    const reader = result.toUIMessageStream({ originalMessages: messages, onFinish: ({ responseMessage: message }) => { responseMessage = message }, onError: () => 'No se pudo generar una respuesta. Reintenta el mismo mensaje.' }).getReader()
    // Buffer the AI SDK stream until its final assistant message commits.
    // A disconnect does not cancel accepted server work. Failed persistence
    // produces an observable HTTP error, never a displayed ghost assistant.
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (value.type === 'error' || value.type === 'abort') throw new Error('generation_failed')
      chunks.push(value)
      if (JSON.stringify(chunks).length > 100_000) { await reader.cancel(); throw new Error('response_limit') }
    }
    // Never store a reply that was cut off (token limit, provider filter, dropped
    // stream) or has no visible text. A single-step tool call may lack text.
    const cutOff = lastFinishReason !== null && lastFinishReason !== 'stop' && lastFinishReason !== 'tool-calls'
    const missingText = (toolContinuationRequired && !validToolContinuation)
      || (!lastStepCalledTools && !responseMessage?.parts.some(part => part.type === 'text' && part.text.trim()))
    if (cutOff || missingText) {
      // A failed turn blocks the next ordinary message and SQL admits only three
      // attempts, so a filter (likely to repeat) or the last attempt completes
      // the turn with a fixed text instead of leaving the person stuck.
      const lastAttempt = (existingTurn?.attempts ?? 0) >= MAX_TURN_ATTEMPTS - 1
      if (lastFinishReason !== 'content-filter' && !lastAttempt) throw new Error('incomplete_response')
      console.error('[chat] incomplete reply replaced', { requestId, finishReason: lastFinishReason })
      awaitingGeneration = false
      return await finishStaticReply(closeReason, closeReason ? 'Cerramos aquí la sesión, como has confirmado.' : incompleteReplyText)
    }
    if (!responseMessage?.parts.length) throw new Error('empty_response')
    const expiredOnCompletion = isSessionExpired(session)
    if (!closeReason && expiredOnCompletion) { closeReason = 'time_limit'; proposal = null }
    if (closureClarification && !closeReason) {
      const text = `\n\n${closureClarification}`
      const id = `server-close-clarification-${requestId}`
      responseMessage.parts.push({ type: 'text', text })
      chunks.splice(chunks.length - 1, 0, { type: 'text-start', id }, { type: 'text-delta', id, delta: text }, { type: 'text-end', id })
    }
    if (closeReason) {
      if (closeReason === 'time_limit' || expiredOnCompletion) {
        const text = `\n\n${timeClosureText}`, id = `server-time-close-${requestId}`
        responseMessage.parts.push({ type: 'text', text })
        chunks.splice(chunks.length - 1, 0, { type: 'text-start', id }, { type: 'text-delta', id, delta: text }, { type: 'text-end', id })
      }
      markClosed(responseMessage.parts, chunks, closeReason)
    }
    awaitingGeneration = false
    finalWriteStarted = true
    const { error } = await service.rpc('finish_chat_turn', { p_session_id: sessionId, p_request_id: requestId, p_token: token, p_parts: responseMessage.parts as Json, p_chunks: chunks as unknown as Json, p_proposal: proposal ?? undefined, p_close_reason: closeReason ?? undefined })
    if (error) throw error
    if (closeReason) void enqueueAssessmentGeneration({ sessionId }).catch(() => console.error('[chat] outbox recovery pending'))
    return replay(chunks)
  } catch (error) {
    if (!finalWriteStarted && ((awaitingGeneration && generationTimeExpired) || isSessionExpired(session))) {
      awaitingGeneration = false
      try { return await finishStaticReply('time_limit', directSignal ? `${timeClosureText}\n\n${crisisResourcesText}` : timeClosureText) }
      catch { /* Ambiguous persistence follows the same fenced recovery path. */ }
    }
    // Only a model-generation failure may use this fallback. A failed/ambiguous
    // final write must keep the existing retry contract, never replace a
    // possibly committed contextual response with different text.
    const { error: persistenceError } = await service.rpc('fail_chat_turn', { p_session_id: sessionId, p_request_id: requestId, p_token: token, p_error: error instanceof Error && error.message === 'context_limit' ? 'context_limit' : 'turn_failed' })
    // A successful void RPC does not prove that a matching row was updated.
    // Log only the failure class: provider messages can echo request content.
    const failure = error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : error instanceof Error ? error.name : 'unknown'
    const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : undefined
    const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(error.code) ? error.code : undefined
    console.error('[chat] turn failed', { requestId, failure, statusCode, code, failureRpcSucceeded: !persistenceError })
    return Response.json({ error: 'No se pudo completar el turno. Reintenta el mismo mensaje o recarga.', requestId }, { status: 503 })
  }
}

type SupabaseClient = Awaited<ReturnType<typeof createAuthenticatedClient>>

async function loadQuestionnaireResultNotice(
  supabase: SupabaseClient,
  sessionId: string,
  openedAt: string,
  conversationId: string,
): Promise<string> {
  const { data: instance } = await supabase
    .from('questionnaire_instances')
    .select('id, questionnaire_id, status, scored_at')
    .eq('session_id', sessionId)
    .eq('status', 'scored')
    .gte('scored_at', openedAt)
    .order('scored_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!instance || !instance.scored_at) return ''

  const { count } = await supabase
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .eq('role', 'assistant')
    .gt('created_at', instance.scored_at)

  if (count && count > 0) return ''

  const [{ data: def }, { data: result }] = await Promise.all([
    supabase
      .from('questionnaire_definitions')
      .select('code')
      .eq('id', instance.questionnaire_id)
      .single(),
    supabase
      .from('questionnaire_results')
      .select('total_score, severity_band, flags_json')
      .eq('instance_id', instance.id)
      .single(),
  ])

  if (!def || !result) return ''

  const flags = Array.isArray(result.flags_json)
    ? (result.flags_json as Array<{ reason: string; itemOrder: number }>)
    : []

  return buildQuestionnaireResultNotice({
    code: def.code,
    totalScore: Number(result.total_score),
    severityBand: result.severity_band,
    flags,
  })
}
