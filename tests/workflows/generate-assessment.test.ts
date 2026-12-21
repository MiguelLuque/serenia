import { retryableGateway } from '@/tests/helpers/retryable-gateway'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ---------------------------------------------------------------------------
// Mocks (must be hoisted so module-init time imports use them)
// ---------------------------------------------------------------------------

const { generateObjectMock, createServiceRoleClientMock } = vi.hoisted(() => ({
  generateObjectMock: vi.fn(),
  createServiceRoleClientMock: vi.fn(),
}))

vi.mock('ai', async original => ({
  ...await original<typeof import('ai')>(),
  generateObject: generateObjectMock,
}))


vi.mock('@/lib/server/llm/prompts/loader', () => ({
  loadPromptFromMarkdown: () => 'SYSTEM PROMPT',
}))

vi.mock('@/lib/server/supabase/server', () => ({
  createServiceRoleClient: createServiceRoleClientMock,
}))

// 'use workflow' / 'use step' directives are no-op string literals at runtime
// outside the WDK plugin context — invoking the workflow function directly in
// vitest just runs each step inline as a regular async function. That's what
// we want for unit testing the orchestration logic (retry → manual_review,
// idempotency short-circuits, FatalError flow, etc.). The actual durable
// retry machinery is owned by `@workflow/core` and out of scope here.
import { generateAssessmentWorkflow } from '@/lib/server/workflows/generate-assessment'
import { generateAssessmentStep, persistAssessmentStep, recordManualReviewStep } from '@/lib/server/workflows/generate-assessment'

// ---------------------------------------------------------------------------
// Supabase mock helpers
// ---------------------------------------------------------------------------

type QueryResult = { data: unknown; error: unknown }

/**
 * Build a chainable, awaitable Supabase query mock that resolves with the
 * given { data, error } shape. All filter/select methods return the same
 * chain so any combination of `.eq().order().limit()` etc. works.
 */
function makeChain(result: QueryResult) {
  const chain: Record<string, unknown> = {}
  const methods = [
    'select',
    'insert',
    'update',
    'delete',
    'upsert',
    'eq',
    'neq',
    'gt',
    'gte',
    'lt',
    'lte',
    'in',
    'order',
    'limit',
    'single',
    'maybeSingle',
  ]
  for (const m of methods) {
    chain[m] = vi.fn(() => chain)
  }
  ;(chain as { then: unknown }).then = (
    resolve: (v: unknown) => unknown,
    reject?: (e: unknown) => unknown,
  ) => Promise.resolve(result).then(resolve, reject)
  return chain
}

type TableSpec = {
  /** Default result for any chain on this table. */
  rows?: unknown
  error?: unknown
  /** Override per-method result (e.g. distinguish select vs insert). */
  insertResult?: QueryResult
}

/**
 * Build a Supabase client mock keyed by table name. `assessments` gets a
 * special handler that distinguishes the existence check (select) from the
 * persist insert so the workflow can hit both paths in the same run.
 */
function makeSupabase(tables: Record<string, TableSpec>) {
  const fromMock = vi.fn((name: string) => {
    const spec = tables[name] ?? (name === 'conversations'
      ? { rows: { id: 'conv-1', user_id: 'user-1' } }
      : name === 'questionnaire_instances' ? { rows: [] } : {})

    if (name === 'assessments') {
      let mode: 'read' | 'write' = 'read'
      const chain: Record<string, unknown> = {}
      const passthrough = () => chain
      chain.select = vi.fn(passthrough)
      chain.insert = vi.fn((row: unknown) => {
        mode = 'write'
        ;(chain as { _insertedRow: unknown })._insertedRow = row
        return chain
      })
      chain.eq = vi.fn(passthrough)
      chain.neq = vi.fn(passthrough)
      chain.in = vi.fn(passthrough)
      chain.not = vi.fn(passthrough)
      chain.maybeSingle = vi.fn(() =>
        Promise.resolve({ data: spec.rows ?? null, error: spec.error ?? null }),
      )
      // Make insert chain awaitable — workflow does `await supabase.from('assessments').insert(...)`
      ;(chain as { then: unknown }).then = (
        resolve: (v: unknown) => unknown,
        reject?: (e: unknown) => unknown,
      ) => {
        if (mode === 'write') {
          const result = spec.insertResult ?? { data: null, error: null }
          return Promise.resolve(result).then(resolve, reject)
        }
        return Promise.resolve({ data: spec.rows ?? null, error: spec.error ?? null }).then(
          resolve,
          reject,
        )
      }
      return chain
    }

    return makeChain({ data: spec.rows ?? null, error: spec.error ?? null })
  })

  return { from: fromMock }
}

it('refuses foreign conversation ownership before reading transcript with service role', async () => {
  const supabase = makeSupabase({
    clinical_sessions: { rows: makeSession() },
    conversations: { rows: { id: 'conv-1', user_id: 'other-patient' } },
    messages: { rows: makeMessages(4) },
  })
  createServiceRoleClientMock.mockReturnValue(supabase)
  await expect(generateAssessmentStep(makeSession())).rejects.toThrow(/ownership/i)
  expect(supabase.from).not.toHaveBeenCalledWith('messages')
})

it('refuses a missing risk read rather than presenting no risk events to the model', async () => {
  const db = makeSupabase({ clinical_sessions: { rows: makeSession() }, assessments: { rows: null },
    messages: { rows: makeMessages(4) }, questionnaire_instances: { rows: [] },
    risk_events: { error: new Error('risk read unavailable') } })
  createServiceRoleClientMock.mockReturnValue(db)
  await expect(generateAssessmentStep(makeSession())).rejects.toThrow('risk read unavailable')
  expect(generateObjectMock).not.toHaveBeenCalled()
})

it('identifies a lexical event as an automatic observation in the report input', async () => {
  const db = makeSupabase({ clinical_sessions: { rows: makeSession() }, assessments: { rows: null },
    messages: { rows: makeMessages(4) }, questionnaire_instances: { rows: [] },
    risk_events: { rows: [{ risk_type: 'suicidal_ideation', severity: 'high', source_type: 'conversation', created_at: '2026-10-25', payload_json: { signal: 'textual_crisis' } }] } })
  createServiceRoleClientMock.mockReturnValue(db)
  generateObjectMock.mockResolvedValue({ object: summaryResult, usage: {} })
  await generateAssessmentStep(makeSession())
  expect(generateObjectMock.mock.calls[0][0].prompt).toContain('observación léxica automática')
})

it('measures only transcript text: stored reasoning parts do not trip the context limit', async () => {
  const reasoning = 'r'.repeat(12_000)
  const messages = makeMessages(8).map((m) => m.role === 'assistant'
    ? { ...m, parts: [{ type: 'step-start' }, { type: 'reasoning', text: reasoning, providerMetadata: { openai: { reasoningEncryptedContent: reasoning } } }, ...m.parts] }
    : m)
  expect(JSON.stringify(messages).length).toBeGreaterThan(80_000)
  const db = makeSupabase({ clinical_sessions: { rows: makeSession() }, assessments: { rows: null },
    messages: { rows: messages }, questionnaire_instances: { rows: [] }, risk_events: { rows: [] } })
  createServiceRoleClientMock.mockReturnValue(db)
  generateObjectMock.mockResolvedValue({ object: summaryResult, usage: {} })
  await generateAssessmentStep(makeSession())
  const prompt = generateObjectMock.mock.calls[0][0].prompt as string
  expect(prompt).toContain('Paciente: msg 0')
  expect(prompt).not.toContain(reasoning)
})

it('still refuses a transcript whose text exceeds the safe context limit', async () => {
  const messages = makeMessages(4).map((m) => ({ ...m, parts: [{ type: 'text', text: 'x'.repeat(25_000) }] }))
  const db = makeSupabase({ clinical_sessions: { rows: makeSession() }, assessments: { rows: null },
    messages: { rows: messages }, questionnaire_instances: { rows: [] }, risk_events: { rows: [] } })
  createServiceRoleClientMock.mockReturnValue(db)
  await expect(generateAssessmentStep(makeSession())).rejects.toThrow(/safe context limit/)
  expect(generateObjectMock).not.toHaveBeenCalled()
})

function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    id: 'session-1',
    user_id: 'user-1',
    conversation_id: 'conv-1',
    status: 'closed',
    closure_reason: 'user_request',
    ...overrides,
  }
}

function makeMessages(userCount: number) {
  return Array.from({ length: userCount * 2 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    parts: [{ type: 'text', text: `msg ${i}` }],
    created_at: new Date(Date.now() + i).toISOString(),
  }))
}

const summaryResult = {
  chief_complaint: 'Tristeza persistente',
  presenting_issues: ['ánimo bajo'],
  mood_affect: 'deprimido',
  cognitive_patterns: ['rumiación'],
  risk_assessment: { suicidality: 'none', self_harm: 'none', notes: '' },
  questionnaires: [],
  areas_for_exploration: ['antecedentes familiares'],
  preliminary_impression: 'Sintomatología consistente con ánimo bajo leve.',
  diagnostic_impression: null,
  protocol_coverage: null,
  techniques_applied: [],
  recommended_actions_for_clinician: ['seguimiento en 1 semana'],
  patient_facing_summary: 'Gracias por compartir esto hoy.',
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

afterEach(() => vi.unstubAllEnvs())
beforeEach(() => {
  vi.stubEnv('LLM_STRUCTURED_PROVIDER', 'openai')
  vi.stubEnv('LLM_STRUCTURED_MODEL', 'legacy-report')
  vi.stubEnv('LLM_CLOSURE_REPORT_PROVIDER', 'synthetic')
  vi.stubEnv('LLM_CLOSURE_REPORT_MODEL', 'report-only')
  generateObjectMock.mockReset()
  createServiceRoleClientMock.mockReset()
})

describe('generateAssessmentWorkflow', () => {
  it('keeps sensitive SDK error text and causes outside the report boundary', async () => {
    const marker = 'SENSITIVE_SYNTHETIC_SDK_PAYLOAD'
    generateObjectMock.mockRejectedValue(new Error(marker, { cause: new Error(marker) }))
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() }, assessments: { rows: null },
      messages: { rows: makeMessages(4) }, questionnaire_instances: { rows: [] }, risk_events: { rows: [] },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)
    const error = await generateAssessmentStep(makeSession()).catch(error => error)
    expect(error.message).toBe('assessment_generation_failed')
    expect(error.cause).toBeUndefined()
    const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(await generateAssessmentWorkflow({ sessionId: 'session-1' })).toEqual({ status: 'manual_review', error: 'assessment_generation_failed' })
      const inserted = supabase.from.mock.results.flatMap(result => result.value.insert.mock.calls)
      expect(JSON.stringify(inserted)).toContain('assessment_generation_failed')
      expect(JSON.stringify(inserted)).not.toContain(marker)
      expect(JSON.stringify(logs.mock.calls)).toContain('assessment_generation_failed')
      expect(JSON.stringify(logs.mock.calls)).not.toContain(marker)
    } finally { logs.mockRestore() }
  })
  it('reports a session as long as the chat allows, with its phase in the prompt and in the row', async () => {
    generateObjectMock.mockResolvedValue({ object: { ...summaryResult, diagnostic_impression: 'Impresiona X' }, usage: {} })
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession({ protocol_phase: 3 }) }, assessments: { rows: null },
      messages: { rows: makeMessages(80) }, questionnaire_instances: { rows: [] }, risk_events: { rows: [] },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)
    const summary = await generateAssessmentStep(makeSession())
    expect(summary).toMatchObject({ protocol_phase: 3, diagnostic_impression: 'Impresiona X' })
    const { prompt } = generateObjectMock.mock.calls.at(-1)![0]
    expect(prompt).toContain('Sesión 3: Pensamientos automáticos')
    expect(prompt).toContain('msg 0')
    expect(prompt).toContain('msg 159')
  })
  it('makes one real SDK transport attempt on retryable 503 with the report policy', async () => {
    const { gateway, requests } = retryableGateway()
    const sdk = await vi.importActual<typeof import('ai')>('ai')
    generateObjectMock.mockImplementationOnce(options => sdk.generateObject({ ...options, model: gateway(options.model) }))
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [] }, risk_events: { rows: [] },
      assessments: { rows: null },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)
    await expect(generateAssessmentStep(makeSession())).rejects.toThrow()
    expect(generateAssessmentStep.maxRetries).toBe(3)
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe('https://synthetic.invalid/v1/ai/language-model')
    expect(JSON.parse(requests[0].body)).toMatchObject({ maxOutputTokens: 6000 })
    expect(timeout).toHaveBeenCalledWith(45_000)
    timeout.mockRestore()
  }, 15_000)
  it('happy path: inserts draft_ai assessment with the generated summary', async () => {
    generateObjectMock.mockResolvedValue({
      object: summaryResult,
      usage: { inputTokens: 100, outputTokens: 200 },
    })

    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      assessments: { rows: null }, // existence check returns null
      messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [] },
      risk_events: { rows: [] },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })

    expect(result).toEqual({ status: 'completed' })
    expect(generateObjectMock).toHaveBeenCalledOnce()
    expect(generateObjectMock.mock.calls[0][0]).toMatchObject({ model: 'synthetic/report-only', maxOutputTokens: 6000, maxRetries: 0, abortSignal: expect.any(AbortSignal) })

    // Verify the persist insert shape
    const assessmentsCalls = supabase.from.mock.calls.filter(
      ([name]) => name === 'assessments',
    )
    expect(assessmentsCalls.length).toBeGreaterThanOrEqual(2) // existence check + insert

    const assessmentChains = supabase.from.mock.results
      .filter((_r, i) => supabase.from.mock.calls[i][0] === 'assessments')
      .map((r) => r.value as { insert: ReturnType<typeof vi.fn>; _insertedRow?: unknown })
    const insertCall = assessmentChains.find((c) => c.insert.mock.calls.length > 0)
    expect(insertCall).toBeDefined()
    expect(insertCall!.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'user-1',
        session_id: 'session-1',
        assessment_type: 'closure',
        status: 'draft_ai',
        generated_by: 'ai',
        summary_json: { ...summaryResult, protocol_phase: null },
      }),
    )
  })

  it('idempotent: bails with already_exists when an assessment row already exists', async () => {
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      assessments: { rows: { id: 'existing-assessment' } }, // existence check returns a row
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })

    expect(result).toEqual({ status: 'skipped', reason: 'already_exists' })
    // The LLM must not be invoked when we short-circuit on existence.
    expect(generateObjectMock).not.toHaveBeenCalled()
  })

  // T-B blocker 1d: a `requires_manual_review` row is "live" — it must block
  // a SPONTANEOUS spawn of the workflow (e.g. cron retry firing on the same
  // session). The explicit regenerate path (`prepareRegeneration`) handles
  // it correctly because it flips the row to `superseded` BEFORE enqueueing
  // the workflow, so by the time `assessmentExistsStep` runs there is no
  // live row left. This test pins both sides of that contract.
  it('T-B: requires_manual_review row blocks a spontaneous workflow run', async () => {
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      // The assessmentExistsStep query filters status NOT IN
      // (superseded,rejected); a requires_manual_review row PASSES that
      // filter and so the existence check returns truthy.
      assessments: { rows: { id: 'manual-review-row' } },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })

    expect(result).toEqual({ status: 'skipped', reason: 'already_exists' })
    expect(generateObjectMock).not.toHaveBeenCalled()
  })

  it('T-B: explicit regenerate from requires_manual_review proceeds (row was flipped to superseded by prepareRegeneration)', async () => {
    // Simulate the post-prepareRegeneration state: the manual-review row is
    // now superseded, so the live-status filter excludes it and the
    // existence check returns null. This is the contract that makes the
    // regenerate-from-manual-review path work end-to-end.
    generateObjectMock.mockResolvedValue({
      object: summaryResult,
      usage: { inputTokens: 5, outputTokens: 5 },
    })
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      assessments: { rows: null }, // post-flip: no live row
      messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [] },
      risk_events: { rows: [] },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    const result = await generateAssessmentWorkflow({
      sessionId: 'session-1',
      rejectionContext: {
        // requires_manual_review rows have no rejection_reason; pass empty
        // string + null clinical_notes — the prompt section is still added.
        rejectionReason: '',
        clinicalNotes: null,
      },
    })

    expect(result).toEqual({ status: 'completed' })
    expect(generateObjectMock).toHaveBeenCalledOnce()
  })

  it('skips with no_session when the session is missing or still open', async () => {
    const supabase = makeSupabase({
      clinical_sessions: { rows: null },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })
    expect(result).toEqual({ status: 'skipped', reason: 'no_session' })
    expect(generateObjectMock).not.toHaveBeenCalled()
  })

  it('skips with no_session when session exists but is still open', async () => {
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession({ status: 'open' }) },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })
    expect(result).toEqual({ status: 'skipped', reason: 'no_session' })
    expect(generateObjectMock).not.toHaveBeenCalled()
  })

  it('retry → manual_review: persists requires_manual_review when the LLM keeps failing', async () => {
    // Simulate WDK-exhausted retries: from the workflow body's perspective, the
    // step throws once (the catch sees a single error after WDK has retried).
    const llmError = new Error('LLM 5xx upstream timeout')
    generateObjectMock.mockRejectedValue(llmError)

    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      assessments: { rows: null },
      messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [] },
      risk_events: { rows: [] },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })

    expect(result).toEqual({
      status: 'manual_review',
      error: 'assessment_generation_failed',
    })

    // Verify a single requires_manual_review insert with the failure payload.
    const assessmentChains = supabase.from.mock.results
      .filter((_r, i) => supabase.from.mock.calls[i][0] === 'assessments')
      .map((r) => r.value as { insert: ReturnType<typeof vi.fn> })
    const insertCalls = assessmentChains.flatMap((c) => c.insert.mock.calls)
    expect(insertCalls).toHaveLength(1)
    const inserted = insertCalls[0][0] as Record<string, unknown>
    expect(inserted.status).toBe('requires_manual_review')
    expect(inserted.session_id).toBe('session-1')
    expect(inserted.user_id).toBe('user-1')
    expect(inserted.assessment_type).toBe('closure')
    expect(inserted.generated_by).toBe('ai')
    const failure = inserted.summary_json as {
      generation_failure: { error: string; occurred_at: string }
    }
    expect(failure.generation_failure.error).toBe('assessment_generation_failed')
    expect(failure.generation_failure.occurred_at).toEqual(expect.any(String))
  })

  it('FatalError path (session too short): persists requires_manual_review with the FatalError message', async () => {
    // Only 1 user message → step throws FatalError before the LLM is called.
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      assessments: { rows: null },
      messages: { rows: makeMessages(1) },
      questionnaire_instances: { rows: [] },
      risk_events: { rows: [] },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })

    expect(generateObjectMock).not.toHaveBeenCalled()
    expect(result.status).toBe('manual_review')
    expect((result as { status: 'manual_review'; error: string }).error).toMatch(
      /only 1 user messages/,
    )

    const assessmentChains = supabase.from.mock.results
      .filter((_r, i) => supabase.from.mock.calls[i][0] === 'assessments')
      .map((r) => r.value as { insert: ReturnType<typeof vi.fn> })
    const insertCalls = assessmentChains.flatMap((c) => c.insert.mock.calls)
    expect(insertCalls).toHaveLength(1)
    const inserted = insertCalls[0][0] as Record<string, unknown>
    expect(inserted.status).toBe('requires_manual_review')
    const failure = inserted.summary_json as {
      generation_failure: { error: string }
    }
    expect(failure.generation_failure.error).toMatch(/only 1 user messages/)
  })

  // ── T-B: assessmentExistsStep filters by live status ──────────────────────
  // The existence check must IGNORE rows with status in ('superseded',
  // 'rejected'); otherwise rejecting a draft + enqueueing regeneration would
  // hit `already_exists` and the new draft would never persist. This test
  // asserts the filter is in the query (the supabase mock records `.not(…)`
  // calls) AND that when the stub returns null for the live-row check the
  // workflow proceeds to generation.
  it('T-B: assessmentExistsStep filters by status NOT IN (superseded, rejected) and proceeds to generation when only rejected/superseded rows exist', async () => {
    generateObjectMock.mockResolvedValue({
      object: summaryResult,
      usage: { inputTokens: 10, outputTokens: 20 },
    })

    // The mock returns null because the live-status filter excludes the
    // pre-existing rejected row. If the filter were missing, the test
    // setup would have to choose between simulating the rejected row
    // (causing `already_exists`) or hiding it (passing trivially).
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      assessments: { rows: null },
      messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [] },
      risk_events: { rows: [] },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    const result = await generateAssessmentWorkflow({
      sessionId: 'session-1',
      rejectionContext: {
        rejectionReason: 'No refleja la transcripción',
        clinicalNotes: 'Profundizar en duelo reciente',
      },
    })

    expect(result).toEqual({ status: 'completed' })

    // Confirm the filter was actually applied — the existence-check chain
    // must have called `.not('status', 'in', …)` with the live-row exclusion.
    const assessmentChains = supabase.from.mock.results
      .filter((_r, i) => supabase.from.mock.calls[i][0] === 'assessments')
      .map((r) => r.value as { not?: ReturnType<typeof vi.fn> })
    const notCalls = assessmentChains.flatMap((c) => c.not?.mock.calls ?? [])
    expect(notCalls.length).toBeGreaterThanOrEqual(1)
    const [column, op, value] = notCalls[0] as [string, string, string]
    expect(column).toBe('status')
    expect(op).toBe('in')
    expect(value).toContain('superseded')
    expect(value).toContain('rejected')
  })

  it('T-B: passes rejectionContext into the user prompt of generateObject', async () => {
    generateObjectMock.mockResolvedValue({
      object: summaryResult,
      usage: { inputTokens: 10, outputTokens: 20 },
    })

    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      assessments: { rows: null },
      messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [] },
      risk_events: { rows: [] },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    await generateAssessmentWorkflow({
      sessionId: 'session-1',
      rejectionContext: {
        rejectionReason: 'Falta detalle del riesgo de autolesión',
        clinicalNotes: 'Paciente reporta cortes superficiales recientes',
      },
    })

    const promptArg = generateObjectMock.mock.calls[0][0] as { prompt: string }
    expect(promptArg.prompt).toContain('Contexto de regeneración')
    expect(promptArg.prompt).toContain('Falta detalle del riesgo de autolesión')
    expect(promptArg.prompt).toContain(
      'Paciente reporta cortes superficiales recientes',
    )
  })

  // ── T5: per-item answers in the LLM transcript ───────────────────────────
  // The score+band alone don't let the LLM apply the anti-overclassification
  // rules in clinical-report.md (e.g. "ASQ ítem 5 = No → not 'active'"). The
  // workflow must include each item's prompt + answer so those rules become
  // checkable. These tests pin the exact format so a future refactor can't
  // silently revert the contract.
  describe('T5: questionnaire item-level lines in user prompt', () => {
    it.each([
      { ideation: 0, behavior: 0, skipped: [3, 4, 5, 7] },
      { ideation: 1, behavior: 0, skipped: [7] },
      { ideation: 0, behavior: 1, skipped: [3, 4, 5] },
      { ideation: 1, behavior: 1, skipped: [] },
      { ideation: 0, behavior: 0, skipped: [4, 5, 7], conflicting: 3 },
      { ideation: 0, behavior: 0, skipped: [4, 5, 7], conflicting: 3, storedNumeric: 0, storedRaw: 'Sí' },
      { ideation: 0, behavior: 0, skipped: [4, 5, 7], conflicting: 3, storedNumeric: 1, storedRaw: 'No' },
    ])('distinguishes CSSRS normalized values from direct answers: %j', async ({ ideation, behavior, skipped, conflicting, storedNumeric, storedRaw }) => {
      generateObjectMock.mockResolvedValue({ object: summaryResult, usage: {} })
      const db = makeSupabase({
        clinical_sessions: { rows: makeSession() }, assessments: { rows: null },
        messages: { rows: makeMessages(4) },
        questionnaire_instances: { rows: [{ id: 'cssrs-1', questionnaire_id: 'cssrs-def', status: 'scored' }] },
        questionnaire_definitions: { rows: { code: 'CSSRS', name: 'C-SSRS' } },
        questionnaire_results: { rows: { total_score: 0, severity_band: 'negative', flags_json: [] } },
        questionnaire_answers: { rows: [7, 5, 3, 1, 6, 4, 2].map(order => ({
          answer_numeric: order === conflicting ? storedNumeric ?? 1 : order === 2 ? ideation : order === 6 ? behavior : 0,
          answer_raw: order === conflicting && storedRaw ? storedRaw : (order === conflicting ? 1 : order === 2 ? ideation : order === 6 ? behavior : 0) ? 'Sí' : 'No',
          item: { order_index: order, prompt: `Pregunta ${order}` },
        })) },
        risk_events: { rows: [] },
      })
      createServiceRoleClientMock.mockReturnValue(db)
      const result = await generateAssessmentStep(makeSession())
      const prompt = generateObjectMock.mock.calls[0][0].prompt as string
      for (const order of skipped) {
        expect(prompt).toContain(`Item ${order}: Pregunta ${order} — [No aplicable por regla de salto`)
        expect(prompt).not.toContain(`Item ${order}: Pregunta ${order} — No\n`)
      }
      if (conflicting) {
        if (storedRaw) {
          expect(prompt).toContain(`Item ${conflicting}: Pregunta ${conflicting} — ${storedRaw} [Discrepancia entre etiqueta y valor numérico ${storedNumeric}`)
        } else expect(prompt).toContain(`Item ${conflicting}: Pregunta ${conflicting} — Sí [Discrepancia con regla de salto`)
      }
      for (const order of [1, 2, 3, 4, 5, 6, 7].filter(n => !skipped.includes(n) && n !== conflicting)) {
        expect(prompt).toContain(`Item ${order}: Pregunta ${order} — ${(order === 2 ? ideation : order === 6 ? behavior : 0) ? 'Sí' : 'No'}`)
      }
      expect(result.questionnaires).toEqual([{ code: 'CSSRS', score: 0, band: 'negative', flags: [] }])
    })

    it('ASQ instance: includes the 5 items with their prompts and labels (Paciente D regression)', async () => {
      generateObjectMock.mockResolvedValue({
        object: summaryResult,
        usage: { inputTokens: 10, outputTokens: 20 },
      })

      // Paciente D: ASQ score=1, only ítem 2 ("¿familia/amigos estarían
      // mejor sin ti?") = Sí, ítems 1/3/4/5 = No. The LLM must see this so
      // the binding rule "ítem 5 = No → not 'active'" is applicable.
      const supabase = makeSupabase({
        clinical_sessions: { rows: makeSession() },
        assessments: { rows: null },
        messages: { rows: makeMessages(4) },
        questionnaire_instances: {
          rows: [{ id: 'qi-asq', questionnaire_id: 'def-asq', status: 'scored' }],
        },
        questionnaire_definitions: {
          rows: { code: 'ASQ', name: 'Cuestionario de Evaluación de la Conducta Suicida' },
        },
        questionnaire_results: {
          rows: { total_score: 1, severity_band: 'positive', flags_json: [] },
        },
        questionnaire_answers: {
          rows: [
            {
              answer_raw: 'No',
              answer_numeric: 0,
              item: { order_index: 1, prompt: '¿Ha deseado estar muerto/a o dormido/a y no volver a despertar?' },
            },
            {
              answer_raw: 'Sí',
              answer_numeric: 1,
              item: { order_index: 2, prompt: '¿Ha tenido algún pensamiento de hacerse daño o quitarse la vida?' },
            },
            {
              answer_raw: 'No',
              answer_numeric: 0,
              item: { order_index: 3, prompt: '¿Ha pensado en cómo podría hacerlo?' },
            },
            {
              answer_raw: 'No',
              answer_numeric: 0,
              item: { order_index: 4, prompt: '¿Ha tenido alguna intención de actuar según esos pensamientos?' },
            },
            {
              answer_raw: 'No',
              answer_numeric: 0,
              item: { order_index: 5, prompt: '¿Tiene pensado hacerse daño en el próximo mes? (Responda solo si ha respondido Sí a alguna pregunta anterior)' },
            },
          ],
        },
        risk_events: { rows: [] },
      })
      createServiceRoleClientMock.mockReturnValue(supabase)

      const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })

      expect(result).toEqual({ status: 'completed' })
      const promptArg = generateObjectMock.mock.calls[0][0] as { prompt: string }

      // Header line still present, with the friendlier flag rendering.
      expect(promptArg.prompt).toContain(
        '- ASQ (Cuestionario de Evaluación de la Conducta Suicida): puntuación 1, banda positive, flags ninguno',
      )

      // All 5 items must appear, in order, with prompt and label answer.
      expect(promptArg.prompt).toContain(
        'Item 1: ¿Ha deseado estar muerto/a o dormido/a y no volver a despertar? — No',
      )
      expect(promptArg.prompt).toContain(
        'Item 2: ¿Ha tenido algún pensamiento de hacerse daño o quitarse la vida? — Sí',
      )
      expect(promptArg.prompt).toContain(
        'Item 3: ¿Ha pensado en cómo podría hacerlo? — No',
      )
      expect(promptArg.prompt).toContain(
        'Item 4: ¿Ha tenido alguna intención de actuar según esos pensamientos? — No',
      )
      expect(promptArg.prompt).toContain(
        'Item 5: ¿Tiene pensado hacerse daño en el próximo mes? (Responda solo si ha respondido Sí a alguna pregunta anterior) — No',
      )

      // Items must be ordered (1 before 2 before 3...). Pin the relative
      // order so the LLM can rely on item-N positional reasoning.
      const idx1 = promptArg.prompt.indexOf('Item 1:')
      const idx2 = promptArg.prompt.indexOf('Item 2:')
      const idx3 = promptArg.prompt.indexOf('Item 3:')
      const idx5 = promptArg.prompt.indexOf('Item 5:')
      expect(idx1).toBeGreaterThan(-1)
      expect(idx2).toBeGreaterThan(idx1)
      expect(idx3).toBeGreaterThan(idx2)
      expect(idx5).toBeGreaterThan(idx3)
    })

    it('PHQ-9 instance with all-zero items: includes "Ningún día" labels', async () => {
      generateObjectMock.mockResolvedValue({
        object: summaryResult,
        usage: { inputTokens: 10, outputTokens: 20 },
      })

      const phq9Items = [
        'Poco interés o placer en hacer las cosas',
        'Sentirse desanimado/a, deprimido/a, o sin esperanza',
        'Con problemas para dormir o para mantenerse dormido/a, o durmiendo demasiado',
        'Sintiéndose cansado/a o con poca energía',
        'Con poco apetito o comiendo en exceso',
        'Sintiéndose mal consigo mismo/a, o que es un fracaso, o que ha fallado a sí mismo/a o a su familia',
        'Con dificultad para concentrarse en cosas como leer el periódico o ver la televisión',
        'Moviéndose o hablando tan lento que otras personas lo han notado, o lo contrario: tan inquieto/a que se ha estado moviendo mucho más de lo normal',
        'Pensamientos de que estaría mejor muerto/a o de hacerse daño de alguna manera',
      ]

      const supabase = makeSupabase({
        clinical_sessions: { rows: makeSession() },
        assessments: { rows: null },
        messages: { rows: makeMessages(4) },
        questionnaire_instances: {
          rows: [{ id: 'qi-phq', questionnaire_id: 'def-phq', status: 'scored' }],
        },
        questionnaire_definitions: {
          rows: { code: 'PHQ9', name: 'Cuestionario de Salud del Paciente-9' },
        },
        questionnaire_results: {
          rows: { total_score: 0, severity_band: 'minimal', flags_json: [] },
        },
        questionnaire_answers: {
          rows: phq9Items.map((prompt, i) => ({
            answer_raw: 'Ningún día',
            answer_numeric: 0,
            item: { order_index: i + 1, prompt },
          })),
        },
        risk_events: { rows: [] },
      })
      createServiceRoleClientMock.mockReturnValue(supabase)

      const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })
      expect(result).toEqual({ status: 'completed' })

      const promptArg = generateObjectMock.mock.calls[0][0] as { prompt: string }
      expect(promptArg.prompt).toContain(
        '- PHQ9 (Cuestionario de Salud del Paciente-9): puntuación 0, banda minimal, flags ninguno',
      )
      expect(promptArg.prompt).toContain(
        'Item 1: Poco interés o placer en hacer las cosas — Ningún día',
      )
      expect(promptArg.prompt).toContain(
        'Item 9: Pensamientos de que estaría mejor muerto/a o de hacerse daño de alguna manera — Ningún día',
      )
    })

    it('falls back to numeric when answer_raw is missing on a row (defensive)', async () => {
      generateObjectMock.mockResolvedValue({
        object: summaryResult,
        usage: { inputTokens: 10, outputTokens: 20 },
      })

      const supabase = makeSupabase({
        clinical_sessions: { rows: makeSession() },
        assessments: { rows: null },
        messages: { rows: makeMessages(4) },
        questionnaire_instances: {
          rows: [{ id: 'qi-asq', questionnaire_id: 'def-asq', status: 'scored' }],
        },
        questionnaire_definitions: {
          rows: { code: 'ASQ', name: 'ASQ test' },
        },
        questionnaire_results: {
          rows: { total_score: 0, severity_band: 'negative', flags_json: [] },
        },
        questionnaire_answers: {
          rows: [
            // Edge case: answer_raw empty, only numeric present. Should
            // render as the numeric coercion ("0") instead of being dropped.
            {
              answer_raw: '',
              answer_numeric: 0,
              item: { order_index: 1, prompt: 'Pregunta test' },
            },
          ],
        },
        risk_events: { rows: [] },
      })
      createServiceRoleClientMock.mockReturnValue(supabase)

      await generateAssessmentWorkflow({ sessionId: 'session-1' })
      const promptArg = generateObjectMock.mock.calls[0][0] as { prompt: string }
      expect(promptArg.prompt).toContain('Item 1: Pregunta test — 0')
    })

    it('no questionnaires: prompt still has the (ninguno) placeholder, no items', async () => {
      generateObjectMock.mockResolvedValue({
        object: summaryResult,
        usage: { inputTokens: 10, outputTokens: 20 },
      })

      const supabase = makeSupabase({
        clinical_sessions: { rows: makeSession() },
        assessments: { rows: null },
        messages: { rows: makeMessages(4) },
        questionnaire_instances: { rows: [] },
        risk_events: { rows: [] },
      })
      createServiceRoleClientMock.mockReturnValue(supabase)

      const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })
      expect(result).toEqual({ status: 'completed' })
      const promptArg = generateObjectMock.mock.calls[0][0] as { prompt: string }
      expect(promptArg.prompt).toContain('(ninguno en esta sesión)')
      expect(promptArg.prompt).not.toMatch(/Item \d+:/)
    })

    it('questionnaire instance with no answers rows: falls back to header-only line, no crash', async () => {
      generateObjectMock.mockResolvedValue({
        object: summaryResult,
        usage: { inputTokens: 10, outputTokens: 20 },
      })

      // Pathological: a scored result row with zero corresponding answer
      // rows (e.g. orphan after manual cleanup). Must not crash and must
      // still surface the aggregated line so the LLM has something.
      const supabase = makeSupabase({
        clinical_sessions: { rows: makeSession() },
        assessments: { rows: null },
        messages: { rows: makeMessages(4) },
        questionnaire_instances: {
          rows: [{ id: 'qi-orphan', questionnaire_id: 'def-orphan', status: 'scored' }],
        },
        questionnaire_definitions: {
          rows: { code: 'ASQ', name: 'ASQ test' },
        },
        questionnaire_results: {
          rows: { total_score: 0, severity_band: 'negative', flags_json: [] },
        },
        questionnaire_answers: { rows: [] },
        risk_events: { rows: [] },
      })
      createServiceRoleClientMock.mockReturnValue(supabase)

      const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })
      expect(result).toEqual({ status: 'completed' })
      const promptArg = generateObjectMock.mock.calls[0][0] as { prompt: string }
      expect(promptArg.prompt).toContain(
        '- ASQ (ASQ test): puntuación 0, banda negative, flags ninguno',
      )
      expect(promptArg.prompt).not.toMatch(/Item \d+:/)
    })
  })

  it('manual_review insert idempotency: unique-violation (23505) is treated as success', async () => {
    generateObjectMock.mockRejectedValue(new Error('LLM unavailable'))

    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      assessments: {
        rows: null, // existence check returns null
        insertResult: {
          data: null,
          error: { code: '23505', message: 'duplicate key value' },
        },
      },
      messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [] },
      risk_events: { rows: [] },
    })
    createServiceRoleClientMock.mockReturnValue(supabase)

    // Should not throw despite the unique-violation on the manual_review insert.
    const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })

    expect(result.status).toBe('manual_review')
    expect((result as { status: 'manual_review'; error: string }).error).toBe(
      'assessment_generation_failed',
    )
  })
})


describe('durable assessment result fencing', () => {
  it.each(['draft', 'manual'])('rejects a stale %s result before table writes', async (kind) => {
    const rpc = vi.fn().mockResolvedValue({ data: false, error: null })
    const from = vi.fn(() => makeChain({ data: null, error: null }))
    createServiceRoleClientMock.mockReturnValue({ rpc, from })
    const action = kind === 'draft'
      ? persistAssessmentStep(makeSession() as never, summaryResult as never, 'stale-token')
      : recordManualReviewStep(makeSession() as never, 'synthetic failure', 'stale-token')
    await expect(action).rejects.toThrow('Assessment job claim lost')
    expect(rpc).toHaveBeenCalledWith('finish_assessment_job', expect.objectContaining({ p_token: 'stale-token', p_status: kind === 'draft' ? 'draft_ai' : 'requires_manual_review' }))
    expect(from).not.toHaveBeenCalled()
  })
  it('commits a valid result and its job together', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null })
    const from = vi.fn()
    createServiceRoleClientMock.mockReturnValue({ rpc, from })
    await persistAssessmentStep(makeSession() as never, summaryResult as never, 'valid-token')
    expect(rpc).toHaveBeenCalledWith('finish_assessment_job', { p_session_id: 'session-1', p_token: 'valid-token', p_status: 'draft_ai', p_summary: summaryResult })
    expect(from).not.toHaveBeenCalled()
  })
})


describe('Task11 deterministic questionnaire facts in active reports', () => {
  const scored = { code: 'PHQ9', score: 12, band: 'moderate', flags: [{ itemOrder: 9, reason: 'suicidality' }] }
  function database(overrides: Record<string, TableSpec> = {}) {
    return makeSupabase({
      clinical_sessions: { rows: makeSession() }, assessments: { rows: null }, messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [{ id: 'instance-b', questionnaire_id: 'definition-1', status: 'scored' }] },
      questionnaire_definitions: { rows: { code: 'PHQ9', name: 'PHQ-9' } },
      questionnaire_results: { rows: { total_score: 12, severity_band: 'moderate', flags_json: [{ itemOrder: 9, reason: 'suicidality' }] } },
      questionnaire_answers: { rows: [] }, risk_events: { rows: [] }, ...overrides,
    })
  }
  it.each([{ questionnaires: [] }, { questionnaires: [{ code: 'FAKE', score: 9999, band: 'invented', flags: [{ itemOrder: 1, reason: 'invented' }] }] }])('persists scored facts even when the model returns %j', async ({ questionnaires }) => {
    generateObjectMock.mockResolvedValue({ object: { ...summaryResult, questionnaires }, usage: {} })
    const db = database(); createServiceRoleClientMock.mockReturnValue(db)
    expect(await generateAssessmentWorkflow({ sessionId: 'session-1' })).toEqual({ status: 'completed' })
    const row = db.from.mock.results.map(r => r.value as { _insertedRow?: { status: string; summary_json: { questionnaires: unknown } } }).find(x => x._insertedRow)?._insertedRow
    expect(row?.status).toBe('draft_ai'); expect(row?.summary_json.questionnaires).toEqual([scored])
  })
  it('discards model-invented questionnaires when the persisted scored set is empty', async () => {
    generateObjectMock.mockResolvedValue({ object: { ...summaryResult, questionnaires: [scored] }, usage: {} })
    createServiceRoleClientMock.mockReturnValue(database({ questionnaire_instances: { rows: [] } }))
    expect((await generateAssessmentStep(makeSession())).questionnaires).toEqual([])
  })
  it('retains flags and each separately persisted repeated instrument instance', async () => {
    generateObjectMock.mockResolvedValue({ object: summaryResult, usage: {} })
    createServiceRoleClientMock.mockReturnValue(database({ questionnaire_instances: { rows: [
      { id: 'instance-b', questionnaire_id: 'definition-1', status: 'scored' },
      { id: 'instance-a', questionnaire_id: 'definition-1', status: 'scored' },
    ] } }))
    expect((await generateAssessmentStep(makeSession())).questionnaires).toEqual([scored, scored])
  })
  it('orders distinct persisted results by instance ID and scopes reads to the session owner', async () => {
    generateObjectMock.mockResolvedValue({ object: summaryResult, usage: {} })
    const db = database({ questionnaire_instances: { rows: [
      { id: 'instance-b', questionnaire_id: 'definition-1', status: 'scored' },
      { id: 'instance-a', questionnaire_id: 'definition-1', status: 'scored' },
    ] } })
    const from = db.from.getMockImplementation()!
    db.from.mockImplementation(name => {
      if (name !== 'questionnaire_results') return from(name)
      const result = { data: { total_score: 12, severity_band: 'moderate', flags_json: [{ itemOrder: 9, reason: 'suicidality' }] }, error: null }
      const chain = makeChain(result)
      chain.eq = vi.fn((_column, id) => {
        if (id === 'instance-a') result.data = { total_score: 1, severity_band: 'minimal', flags_json: [] }
        return chain
      })
      return chain
    })
    createServiceRoleClientMock.mockReturnValue(db)
    expect((await generateAssessmentStep(makeSession())).questionnaires).toEqual([
      { code: 'PHQ9', score: 1, band: 'minimal', flags: [] }, scored,
    ])
    const query = db.from.mock.results[db.from.mock.calls.findIndex(([table]) => table === 'questionnaire_instances')].value
    expect(query.eq).toHaveBeenCalledWith('session_id', 'session-1')
    expect(query.eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(query.eq).toHaveBeenCalledWith('status', 'scored')
  })
  it.each(['instances-query', 'definition-query', 'result-query', 'answers-query', 'missing-result', 'missing-definition', 'null-instances', 'invalid-flags', 'invalid-flag-reason', 'invalid-flag-order', 'invalid-score', 'invalid-band'])('enters manual review instead of a successful empty report for %s', async scenario => {
    generateObjectMock.mockResolvedValue({ object: summaryResult, usage: {} })
    const overrides: Record<string, TableSpec> = {}
    if (scenario === 'instances-query') overrides.questionnaire_instances = { error: new Error('questionnaire query failed') }
    if (scenario === 'definition-query') overrides.questionnaire_definitions = { error: new Error('definition read failed') }
    if (scenario === 'answers-query') overrides.questionnaire_answers = { error: new Error('answers read failed') }
    if (scenario === 'null-instances') overrides.questionnaire_instances = { rows: null }
    if (scenario === 'result-query') overrides.questionnaire_results = { error: new Error('result read failed') }
    if (scenario === 'missing-result') overrides.questionnaire_results = { rows: null }
    if (scenario === 'missing-definition') overrides.questionnaire_definitions = { rows: null }
    if (scenario.startsWith('invalid-')) overrides.questionnaire_results = { rows: { total_score: scenario === 'invalid-score' ? '12' : 12, severity_band: scenario === 'invalid-band' ? '' : 'moderate', flags_json: scenario === 'invalid-flags' ? {} : [{ itemOrder: scenario === 'invalid-flag-order' ? 0 : 9, reason: scenario === 'invalid-flag-reason' ? 'unrecognized' : 'suicidality' }] } }
    const db = database(overrides); createServiceRoleClientMock.mockReturnValue(db)
    expect(await generateAssessmentWorkflow({ sessionId: 'session-1' })).toMatchObject({ status: 'manual_review' })
    const row = db.from.mock.results.map(r => r.value as { _insertedRow?: { status: string } }).find(x => x._insertedRow)?._insertedRow
    expect(row?.status).toBe('requires_manual_review'); expect(generateObjectMock).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Direct Anthropic closure report: real installed adapter, fictitious HTTP
// ---------------------------------------------------------------------------

describe('closure report through direct Anthropic', () => {
  const KEY = 'sentinel-anthropic-key-report'
  const validReport = {
    chief_complaint: 'Datos insuficientes en esta sesión.', presenting_issues: [], mood_affect: '', cognitive_patterns: [], questionnaires: [], areas_for_exploration: [], preliminary_impression: '', diagnostic_impression: null, protocol_coverage: null, techniques_applied: [], recommended_actions_for_clinician: [], patient_facing_summary: '', proposed_tasks: [],
    risk_assessment: { suicidality: 'none', self_harm: 'none', heteroaggression: 'none', substance_use_acute: null, notes: '' },
  }
  const reply = (body: unknown, stopReason = 'end_turn') => Response.json({ id: 'msg_fictional', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: typeof body === 'string' ? body : JSON.stringify(body) }], stop_reason: stopReason, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 50 } })
  async function run(response: () => Response | Promise<Response>) {
    vi.stubEnv('LLM_TRANSPORT', 'direct')
    vi.stubEnv('ANTHROPIC_API_KEY', KEY)
    vi.stubEnv('OPENAI_API_KEY', '')
    vi.stubEnv('LLM_CLOSURE_REPORT_PROVIDER', 'anthropic')
    vi.stubEnv('LLM_CLOSURE_REPORT_MODEL', 'claude-sonnet-5-5')
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { requests.push({ url: String(url), body: JSON.parse(String(init.body)) }); return response() })
    const sdk = await vi.importActual<typeof import('ai')>('ai')
    generateObjectMock.mockImplementation(options => sdk.generateObject(options))
    const db = makeSupabase({ clinical_sessions: { rows: makeSession() }, assessments: { rows: null, insertResult: { data: null, error: null } },
      messages: { rows: makeMessages(4) }, questionnaire_instances: { rows: [] }, risk_events: { rows: [] } })
    createServiceRoleClientMock.mockReturnValue(db)
    const logs = [vi.spyOn(console, 'error').mockImplementation(() => undefined), vi.spyOn(console, 'info').mockImplementation(() => undefined)]
    try {
      const result = await generateAssessmentWorkflow({ sessionId: 'session-1' })
      const inserted = db.from.mock.results.map(r => r.value as { _insertedRow?: { status: string; summary_json: Record<string, unknown> } }).filter(x => x._insertedRow).map(x => x._insertedRow!)
      return { result, inserted, requests, logs: JSON.stringify(logs.map(log => log.mock.calls)) }
    } finally { logs.forEach(log => log.mockRestore()); vi.unstubAllGlobals() }
  }
  it('persists one draft from a schema-valid report with native structured output', async () => {
    const { result, inserted, requests, logs } = await run(() => reply(validReport))
    expect(result).toEqual({ status: 'completed' })
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe('https://api.anthropic.com/v1/messages')
    expect(requests[0].body).toMatchObject({ model: 'claude-sonnet-5-5', max_tokens: 6000, output_config: { format: { type: 'json_schema' } } })
    expect(requests[0].body.tool_choice).toBeUndefined()
    expect(inserted).toHaveLength(1)
    expect(inserted[0].status).toBe('draft_ai')
    // Questionnaire facts come from persisted rows, never from the model.
    expect(inserted[0].summary_json.questionnaires).toEqual([])
    expect(logs).not.toContain(KEY)
    expect(logs).not.toContain('msg 0')
  })
  it.each([
    ['a refusal', () => reply('', 'refusal')],
    ['truncation', () => reply('{"chief_complaint":"Datos', 'max_tokens')],
    ['invalid JSON', () => reply('no es JSON')],
    ['a schema violation', () => reply({ ...validReport, risk_assessment: { ...validReport.risk_assessment, suicidality: 'unknown' } })],
    ['HTTP 401', () => Response.json({ type: 'error', error: { type: 'authentication_error', message: 'x' } }, { status: 401 })],
    ['HTTP 429', () => Response.json({ type: 'error', error: { type: 'rate_limit_error', message: 'x' } }, { status: 429 })],
    ['HTTP 500', () => Response.json({ type: 'error', error: { type: 'api_error', message: 'x' } }, { status: 500 })],
    ['a timeout', () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }) }],
  ])('keeps manual review after %s without publishing a draft', async (_label, response) => {
    const { result, inserted, requests, logs } = await run(response)
    expect(result).toEqual({ status: 'manual_review', error: 'assessment_generation_failed' })
    expect(requests).toHaveLength(1)
    expect(inserted).toHaveLength(1)
    expect(inserted[0].status).toBe('requires_manual_review')
    expect(logs).not.toContain(KEY)
  })
})
