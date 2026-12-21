import { retryableGateway } from '@/tests/helpers/retryable-gateway'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { generateObjectMock } = vi.hoisted(() => ({
  generateObjectMock: vi.fn(),
}))

vi.mock('ai', async original => ({
  ...await original<typeof import('ai')>(),
  generateObject: generateObjectMock,
}))


vi.mock('@/lib/server/llm/prompts/loader', () => ({
  loadPromptFromMarkdown: () => 'SYSTEM PROMPT',
}))

import {
  generateAssessment,
  AssessmentSkippedError,
} from '@/lib/server/assessments/generator'

interface MockTable {
  rows?: unknown
  error?: unknown
  insertReturn?: unknown
}

function makeQueryChain(result: { data: unknown; error?: unknown }) {
  const chain: Record<string, unknown> = {}
  const methods = [
    'select',
    'insert',
    'update',
    'delete',
    'eq',
    'neq',
    'gt',
    'gte',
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
  ) =>
    Promise.resolve({ data: result.data, error: result.error ?? null }).then(
      resolve,
      reject,
    )
  return chain
}

function makeSupabase(tables: Record<string, MockTable>) {
  return {
    from: vi.fn((name: string) => {
      const table = tables[name] ?? {}
      if (name === 'assessments') {
        // Two shapes: select (existence check) returns maybeSingle null;
        // insert returns the new row from .select().single()
        let mode: 'read' | 'write' = 'read'
        const chain: Record<string, unknown> = {}
        const passthrough = () => chain
        chain.select = vi.fn(passthrough)
        chain.insert = vi.fn(() => {
          mode = 'write'
          return chain
        })
        chain.eq = vi.fn(passthrough)
        chain.maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: null }))
        chain.single = vi.fn(() =>
          mode === 'write'
            ? Promise.resolve({ data: table.insertReturn, error: null })
            : Promise.resolve({ data: null, error: null }),
        )
        return chain
      }
      return makeQueryChain({ data: table.rows ?? null, error: table.error })
    }),
  }
}

function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    id: 'session-1',
    user_id: 'user-1',
    conversation_id: 'conv-1',
    opened_at: new Date().toISOString(),
    closed_at: new Date().toISOString(),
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
  recommended_actions_for_clinician: ['seguimiento en 1 semana'],
  patient_facing_summary: 'Gracias por compartir esto hoy.',
}

afterEach(() => vi.unstubAllEnvs())
beforeEach(() => {
  vi.stubEnv('LLM_STRUCTURED_PROVIDER', 'openai')
  vi.stubEnv('LLM_STRUCTURED_MODEL', 'legacy-report')
  vi.stubEnv('LLM_CLOSURE_REPORT_PROVIDER', 'synthetic')
  vi.stubEnv('LLM_CLOSURE_REPORT_MODEL', 'report-only')
  generateObjectMock.mockReset()
})

describe('generateAssessment', () => {
  it('keeps sensitive SDK error text and causes outside the report boundary', async () => {
    const marker = 'SENSITIVE_SYNTHETIC_SDK_PAYLOAD'
    generateObjectMock.mockRejectedValue(new Error(marker, { cause: new Error(marker) }))
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() }, assessments: { rows: null },
      messages: { rows: makeMessages(4) }, questionnaire_instances: { rows: [] }, risk_events: { rows: [] },
    })
    const error = await generateAssessment(supabase as unknown as Parameters<typeof generateAssessment>[0], 'session-1').catch(error => error)
    expect(error.message).toBe('assessment_generation_failed')
    expect(error.cause).toBeUndefined()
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
    await expect(generateAssessment(supabase as unknown as Parameters<typeof generateAssessment>[0], 'session-1')).rejects.toThrow()
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe('https://synthetic.invalid/v1/ai/language-model')
    expect(JSON.parse(requests[0].body)).toMatchObject({ maxOutputTokens: 6000 })
    expect(timeout).toHaveBeenCalledWith(45_000)
    timeout.mockRestore()
  }, 15_000)
  it('skips with session_too_short when <3 user messages', async () => {
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      messages: { rows: makeMessages(2) },
    })

    await expect(
      generateAssessment(
        supabase as unknown as Parameters<typeof generateAssessment>[0],
        'session-1',
      ),
    ).rejects.toBeInstanceOf(AssessmentSkippedError)
    expect(generateObjectMock).not.toHaveBeenCalled()
  })

  it('inserts a draft_ai closure assessment with the generated summary', async () => {
    generateObjectMock.mockResolvedValue({
      object: summaryResult,
      usage: { inputTokens: 100, outputTokens: 200 },
    })
    const inserted = {
      id: 'assessment-1',
      user_id: 'user-1',
      session_id: 'session-1',
      assessment_type: 'closure',
      status: 'draft_ai',
      summary_json: summaryResult,
    }
    const supabase = makeSupabase({
      clinical_sessions: { rows: makeSession() },
      messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [] },
      risk_events: { rows: [] },
      assessments: { insertReturn: inserted },
    })

    const result = await generateAssessment(
      supabase as unknown as Parameters<typeof generateAssessment>[0],
      'session-1',
    )

    expect(generateObjectMock).toHaveBeenCalledOnce()
    expect(generateObjectMock.mock.calls[0][0]).toMatchObject({ model: 'synthetic/report-only', maxOutputTokens: 6000, maxRetries: 0, abortSignal: expect.any(AbortSignal) })
    expect(result.id).toBe('assessment-1')
    expect(result.status).toBe('draft_ai')
    expect(result.assessment_type).toBe('closure')
    expect(result.summary_json).toEqual(summaryResult)
  })

  it('throws no_session when session is missing', async () => {
    const supabase = makeSupabase({
      clinical_sessions: { rows: null },
    })

    await expect(
      generateAssessment(
        supabase as unknown as Parameters<typeof generateAssessment>[0],
        'session-1',
      ),
    ).rejects.toBeInstanceOf(AssessmentSkippedError)
  })
})


describe('Task11 exported legacy writer uses persisted questionnaire facts', () => {
  it('does not turn an unavailable risk read into a successful no-events draft', async () => {
    const db = makeSupabase({ clinical_sessions: { rows: makeSession() }, messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [] }, risk_events: { error: new Error('risk read unavailable') } })
    await expect(generateAssessment(db as unknown as Parameters<typeof generateAssessment>[0], 'session-1')).rejects.toThrow('risk read unavailable')
    expect(generateObjectMock).not.toHaveBeenCalled()
  })
  it.each([{ questionnaires: [] }, { questionnaires: [{ code: 'FAKE', score: 99, band: 'fake', flags: [] }] }])('overrides model facts %j before the legacy insert', async ({ questionnaires }) => {
    generateObjectMock.mockResolvedValue({ object: { ...summaryResult, questionnaires }, usage: {} })
    const db = makeSupabase({ clinical_sessions: { rows: makeSession() }, messages: { rows: makeMessages(4) },
      questionnaire_instances: { rows: [{ id: 'instance-1', questionnaire_id: 'definition-1', status: 'scored' }] },
      questionnaire_definitions: { rows: { code: 'PHQ9', name: 'PHQ-9' } },
      questionnaire_results: { rows: { total_score: 12, severity_band: 'moderate', flags_json: [] } }, assessments: { insertReturn: { id: 'new' } } })
    await generateAssessment(db as unknown as Parameters<typeof generateAssessment>[0], 'session-1')
    const chain = db.from.mock.results.map(r => r.value as { insert?: { mock: { calls: { summary_json: { questionnaires: unknown } }[][] } } }).find(x => x.insert?.mock.calls.length)
    expect(chain?.insert?.mock.calls[0][0].summary_json.questionnaires).toEqual([{ code: 'PHQ9', score: 12, band: 'moderate', flags: [] }])
  })
  it('propagates questionnaire read failure without calling the model or inserting a draft', async () => {
    const db = makeSupabase({ clinical_sessions: { rows: makeSession() }, messages: { rows: makeMessages(4) }, questionnaire_instances: { error: new Error('questionnaire unavailable') } })
    await expect(generateAssessment(db as unknown as Parameters<typeof generateAssessment>[0], 'session-1')).rejects.toThrow()
    expect(generateObjectMock).not.toHaveBeenCalled()
  })
})


describe('legacy report writer through direct Anthropic', () => {
  const validReport = {
    chief_complaint: 'Datos insuficientes en esta sesión.', presenting_issues: [], mood_affect: '', cognitive_patterns: [], questionnaires: [], areas_for_exploration: [], preliminary_impression: '', diagnostic_impression: null, protocol_coverage: null, techniques_applied: [], recommended_actions_for_clinician: [], patient_facing_summary: '', proposed_tasks: [],
    risk_assessment: { suicidality: 'none', self_harm: 'none', heteroaggression: 'none', substance_use_acute: null, notes: '' },
  }
  async function run(text: string, status = 200, stopReason = 'end_turn') {
    vi.stubEnv('LLM_TRANSPORT', 'direct')
    vi.stubEnv('ANTHROPIC_API_KEY', 'sentinel-anthropic-key-legacy')
    vi.stubEnv('LLM_CLOSURE_REPORT_PROVIDER', 'anthropic')
    vi.stubEnv('LLM_CLOSURE_REPORT_MODEL', 'claude-sonnet-5-5')
    const bodies: Array<Record<string, unknown>> = []
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return status === 200
        ? Response.json({ id: 'msg', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text }], stop_reason: stopReason, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } })
        : Response.json({ type: 'error', error: { type: 'api_error', message: 'x' } }, { status })
    })
    const sdk = await vi.importActual<typeof import('ai')>('ai')
    generateObjectMock.mockImplementation(options => sdk.generateObject(options))
    const db = makeSupabase({ clinical_sessions: { rows: makeSession() }, messages: { rows: makeMessages(4) }, questionnaire_instances: { rows: [] }, risk_events: { rows: [] }, assessments: { insertReturn: { id: 'new', status: 'draft_ai' } } })
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const outcome = await generateAssessment(db as unknown as Parameters<typeof generateAssessment>[0], 'session-1').then(value => ({ value, error: undefined as Error | undefined }), (error: Error) => ({ value: undefined, error }))
      const inserts = db.from.mock.results.map(r => r.value as { insert?: { mock: { calls: unknown[][] } } }).filter(x => x.insert?.mock.calls.length)
      return { ...outcome, bodies, inserts }
    } finally { info.mockRestore(); vi.unstubAllGlobals() }
  }
  it('uses the same schema contract as the workflow path', async () => {
    const { value, bodies, inserts } = await run(JSON.stringify(validReport))
    expect(value).toMatchObject({ id: 'new' })
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ model: 'claude-sonnet-5-5', max_tokens: 6000, output_config: { format: { type: 'json_schema' } } })
    expect(inserts).toHaveLength(1)
  })
  it.each([['{"chief', 200, 'max_tokens'], ['', 200, 'refusal'], ['', 503, 'end_turn']] as const)('does not insert a draft after %j', async (text, status, stopReason) => {
    const { error, bodies, inserts } = await run(text, status, stopReason)
    expect(error?.message).toBe('assessment_generation_failed')
    expect(bodies).toHaveLength(1)
    expect(inserts).toHaveLength(0)
  })
})
