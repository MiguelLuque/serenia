import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateObject, generateText, Output, stepCountIs, streamText, tool } from 'ai'
import { z } from 'zod'
import { resolveTaskModel, resolveTaskProvider, DIRECT_ANTHROPIC_MODELS } from '@/lib/server/llm/model-resolver'
import { resolveTaskPolicy, type TaskPolicy } from '@/lib/shared/llm/task-policy'
import { ANTHROPIC_MESSAGES_URL, anthropicError, anthropicMessage, anthropicStream, recordAnthropic } from '../helpers/anthropic-response-stream'

const KEY = 'sentinel-anthropic-key-0000'
const OPENAI_KEY = 'sentinel-openai-key-0000'
const haiku: TaskPolicy<'profileExtraction'> = { task: 'profileExtraction', modelId: 'anthropic/claude-haiku-5-5', timeoutMs: 20_000, maxOutputTokens: 1500, maxRetries: 0 }
const sonnet: TaskPolicy<'closureReport'> = { task: 'closureReport', modelId: 'anthropic/claude-sonnet-5-5', timeoutMs: 45_000, maxOutputTokens: 6000, maxRetries: 0 }
const luna: TaskPolicy<'conversation'> = { task: 'conversation', modelId: 'openai/gpt-6-luna', timeoutMs: 45_000, maxOutputTokens: 2500, maxRetries: 0 }
const direct = { LLM_TRANSPORT: 'direct', ANTHROPIC_API_KEY: KEY }
const mixedEnv = {
  LLM_TRANSPORT: 'direct', OPENAI_API_KEY: OPENAI_KEY, ANTHROPIC_API_KEY: KEY,
  LLM_CONVERSATIONAL_PROVIDER: 'openai', LLM_CONVERSATIONAL_MODEL: 'gpt-6-luna',
  LLM_PROFILE_EXTRACTION_PROVIDER: 'anthropic', LLM_PROFILE_EXTRACTION_MODEL: 'claude-haiku-5-5',
  LLM_CLOSURE_REPORT_PROVIDER: 'anthropic', LLM_CLOSURE_REPORT_MODEL: 'claude-sonnet-5-5',
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
const errorOf = (run: () => unknown) => { try { run(); return null } catch (error) { return error as Error } }

describe('direct transport resolution matrix', () => {
  it.each([undefined, '', 'gateway'])('keeps Gateway IDs untouched for transport %s even with direct keys present', transport => {
    const env = { LLM_TRANSPORT: transport, ANTHROPIC_API_KEY: KEY, OPENAI_API_KEY: OPENAI_KEY }
    expect(resolveTaskModel(haiku, env)).toBe('anthropic/claude-haiku-5-5')
    expect(resolveTaskModel({ ...sonnet, modelId: 'anthropic/claude-sonnet-5.5' }, env)).toBe('anthropic/claude-sonnet-5.5')
    expect(resolveTaskProvider(haiku, env)).toBe('gateway')
  })
  it('keeps the openai transport closed to Anthropic models', () => {
    expect(() => resolveTaskModel(haiku, { LLM_TRANSPORT: 'openai', OPENAI_API_KEY: OPENAI_KEY, ANTHROPIC_API_KEY: KEY })).toThrow('Direct OpenAI transport requires an OpenAI model')
  })
  it('resolves a mixed configuration per task with only the selected provider key', () => {
    const conversation = resolveTaskPolicy('conversation', mixedEnv)
    const profile = resolveTaskPolicy('profileExtraction', mixedEnv)
    const report = resolveTaskPolicy('closureReport', mixedEnv)
    expect([conversation.modelId, profile.modelId, report.modelId]).toEqual(['openai/gpt-6-luna', 'anthropic/claude-haiku-5-5', 'anthropic/claude-sonnet-5-5'])
    expect(resolveTaskProvider(conversation, mixedEnv)).toBe('openai')
    expect(resolveTaskProvider(profile, mixedEnv)).toBe('anthropic')
    // The provider that a task does not use needs no key.
    expect(() => resolveTaskModel(conversation, { ...mixedEnv, ANTHROPIC_API_KEY: undefined })).not.toThrow()
    expect(() => resolveTaskModel(profile, { ...mixedEnv, OPENAI_API_KEY: undefined })).not.toThrow()
    expect(() => resolveTaskModel(profile, { ...mixedEnv, ANTHROPIC_API_KEY: ' ' })).toThrow('Missing ANTHROPIC_API_KEY')
    expect(() => resolveTaskModel(conversation, { ...mixedEnv, OPENAI_API_KEY: '' })).toThrow('Missing OPENAI_API_KEY')
  })
  it.each([
    ['anthropic/claude-haiku-5.5', 'Unsupported direct Anthropic model'],
    ['anthropic/claude-opus-5-5', 'Unsupported direct Anthropic model'],
    ['anthropic/claude-haiku-5-5-20260101', 'Unsupported direct Anthropic model'],
    ['google/private-model', 'Direct transport requires an OpenAI or Anthropic model'],
    ['synthetic/conversation', 'Direct transport requires an OpenAI or Anthropic model'],
  ])('fails closed before any request for %s', (modelId, message) => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const error = errorOf(() => resolveTaskModel({ ...haiku, modelId }, { ...direct, OPENAI_API_KEY: OPENAI_KEY }))
    expect(error?.message).toBe(message)
    expect(error?.message).not.toContain(KEY)
    expect(error?.cause).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each(['DIRECT', ' direct ', 'anthropic', 'auto'])('rejects transport %s without fallback', transport => {
    expect(() => resolveTaskModel(haiku, { ...direct, LLM_TRANSPORT: transport })).toThrow('Invalid LLM_TRANSPORT')
  })
  it('lists only the native IDs whose adapter capabilities were reviewed', () => {
    expect(DIRECT_ANTHROPIC_MODELS).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5'])
  })
  it('never echoes key values in configuration errors', () => {
    for (const [policy, env] of [[haiku, { LLM_TRANSPORT: 'direct', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: OPENAI_KEY }], [luna, { LLM_TRANSPORT: 'direct', ANTHROPIC_API_KEY: KEY, OPENAI_API_KEY: OPENAI_KEY, OPENAI_API_REGION: 'moon' }]] as const) {
      {
        const error = errorOf(() => resolveTaskModel(policy, env))
        expect(error).toBeInstanceOf(Error)
        expect(JSON.stringify({ message: error?.message, stack: error?.stack })).not.toMatch(/sentinel-/)
      }
    }
  })
})

describe('direct Anthropic HTTP contract', () => {
  it('sends the native model to the fixed official endpoint with the server key only', async () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://synthetic.invalid/must-not-be-used')
    vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'sentinel-auth-token-must-not-be-used')
    vi.stubEnv('AI_GATEWAY_API_KEY', 'sentinel-gateway-must-not-be-used')
    const { requests, fetch } = recordAnthropic([anthropicMessage([{ type: 'text', text: 'Hola' }])])
    vi.stubGlobal('fetch', fetch)
    const result = await generateText({
      model: resolveTaskModel(haiku, direct), prompt: 'Caso ficticio', maxOutputTokens: 64, maxRetries: 0,
      providerOptions: { openai: { store: true, serviceTier: 'flex' }, gateway: { order: ['openai'] } },
    })
    expect(result.text).toBe('Hola')
    expect(requests).toHaveLength(1)
    const [request] = requests
    expect(request.url).toBe(ANTHROPIC_MESSAGES_URL)
    expect(request.headers.get('x-api-key')).toBe(KEY)
    expect(request.headers.get('authorization')).toBeNull()
    expect(request.headers.get('anthropic-version')).toBe('2023-06-01')
    expect(request.body).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 64 })
    const body = JSON.stringify(request.body)
    // No OpenAI/Gateway options, persistent cache, sampling, thinking or effort overrides.
    for (const forbidden of ['store', 'service_tier', 'serviceTier', 'cache_control', 'temperature', 'thinking', 'effort', 'order', 'inference_geo', 'container']) expect(body).not.toContain(forbidden)
  })
  it('does not retry a direct 503 nor fall back to another provider', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { urls.push(String(url)); return anthropicError(503, 'overloaded_error') })
    await expect(generateText({ model: resolveTaskModel(haiku, { ...direct, OPENAI_API_KEY: OPENAI_KEY }), prompt: 'Ficticio', maxRetries: haiku.maxRetries })).rejects.toThrow()
    expect(urls).toEqual([ANTHROPIC_MESSAGES_URL])
  })
  it.each(['claude-haiku-5-5', 'claude-sonnet-5-5'])('uses native structured output for %s instead of a forced tool', async model => {
    const { requests, fetch } = recordAnthropic([anthropicMessage([{ type: 'text', text: '{"observations":[]}' }], { model })])
    vi.stubGlobal('fetch', fetch)
    const result = await generateText({ model: resolveTaskModel({ ...haiku, modelId: `anthropic/${model}` }, direct), prompt: 'Caso ficticio', output: Output.object({ schema: z.object({ observations: z.array(z.string()) }) }), maxRetries: 0 })
    expect(result.output).toEqual({ observations: [] })
    expect(requests[0].body).toMatchObject({ model, output_config: { format: { type: 'json_schema' } } })
    expect(requests[0].body.tools).toBeUndefined()
    expect(requests[0].body.tool_choice).toBeUndefined()
  })
  it('keeps generateObject schema validation strict on Sonnet', async () => {
    const { requests, fetch } = recordAnthropic([anthropicMessage([{ type: 'text', text: '{"value":"no es número"}' }], { model: 'claude-sonnet-5-5' })])
    vi.stubGlobal('fetch', fetch)
    await expect(generateObject({ model: resolveTaskModel(sonnet, direct), schema: z.object({ value: z.number() }), prompt: 'Ficticio', maxRetries: 0 })).rejects.toThrow()
    expect(requests[0].body).toMatchObject({ output_config: { format: { type: 'json_schema' } } })
    expect(JSON.stringify(requests[0].body)).not.toContain('"tool_choice"')
  })
  it.each([
    ['refusal', [{ type: 'text', text: '' }]],
    ['max_tokens', [{ type: 'text', text: '{"observations":["trunc' }]],
  ])('does not turn a %s stop into structured output', async (stopReason, content) => {
    vi.stubGlobal('fetch', recordAnthropic([anthropicMessage(content, { stopReason })]).fetch)
    // The extractor reads `output`, which must throw rather than yield memory.
    await expect(generateText({ model: resolveTaskModel(haiku, direct), prompt: 'Ficticio', output: Output.object({ schema: z.object({ observations: z.array(z.string()) }) }), maxRetries: 0 }).then(result => result.output)).rejects.toThrow()
  })
  it('executes a tool once and continues with tool definitions plus tool_choice none', async () => {
    const { requests, fetch } = recordAnthropic([
      anthropicMessage([{ type: 'thinking', thinking: '', signature: 'sig-fictional' }, { type: 'tool_use', id: 'toolu_fictional', name: 'lookup', input: {} }], { stopReason: 'tool_use', model: 'claude-sonnet-5-5' }),
      anthropicMessage([{ type: 'text', text: 'Resultado ficticio' }], { model: 'claude-sonnet-5-5' }),
    ])
    vi.stubGlobal('fetch', fetch)
    let executions = 0
    const result = await generateText({
      model: resolveTaskModel({ ...luna, modelId: 'anthropic/claude-sonnet-5-5' }, direct), prompt: 'Consulta ficticia', maxRetries: 0, stopWhen: stepCountIs(2),
      prepareStep: ({ stepNumber }) => stepNumber > 0 ? { toolChoice: 'none' } : {},
      tools: { lookup: tool({ inputSchema: z.object({}), execute: async () => { executions++; return { available: true } } }) },
    })
    expect(result.text).toBe('Resultado ficticio')
    expect(executions).toBe(1)
    expect(requests).toHaveLength(2)
    expect(requests[0].body.tool_choice).toEqual({ type: 'auto' })
    expect(requests[1].body.tool_choice).toEqual({ type: 'none' })
    expect(requests[1].body.tools).toEqual([expect.objectContaining({ name: 'lookup' })])
    const followUp = JSON.stringify(requests[1].body.messages)
    expect(followUp).toContain('"tool_result"')
    expect(followUp).toContain('sig-fictional')
  })
  it('documents why the read-only follow-up cannot drop tool definitions for Anthropic', async () => {
    // With activeTools: [] the installed adapter sends tool_use/tool_result
    // history without any tools, which the Messages API documents as invalid.
    const { requests, fetch } = recordAnthropic([
      anthropicMessage([{ type: 'tool_use', id: 'toolu_fictional', name: 'lookup', input: {} }], { stopReason: 'tool_use' }),
      anthropicMessage([{ type: 'text', text: 'Fin' }]),
    ])
    vi.stubGlobal('fetch', fetch)
    await generateText({
      model: resolveTaskModel(haiku, direct), prompt: 'Ficticio', maxRetries: 0, stopWhen: stepCountIs(2),
      prepareStep: ({ stepNumber }) => stepNumber > 0 ? { toolChoice: 'none', activeTools: [] } : {},
      tools: { lookup: tool({ inputSchema: z.object({}), execute: async () => ({}) }) },
    })
    expect(requests[1].body.tools).toBeUndefined()
    expect(JSON.stringify(requests[1].body.messages)).toContain('"tool_result"')
  })
  it('streams fragmented text and reports the provider finish reason for truncation', async () => {
    const { requests, fetch } = recordAnthropic([anthropicStream([{ type: 'thinking', signature: 'sig' }, { type: 'text', fragments: ['Ho', 'la, ', 'sigo aquí'] }], { stopReason: 'max_tokens' })])
    vi.stubGlobal('fetch', fetch)
    const result = streamText({ model: resolveTaskModel(haiku, direct), prompt: 'Ficticio', maxOutputTokens: 50, maxRetries: 0 })
    expect(await result.text).toBe('Hola, sigo aquí')
    expect(await result.finishReason).toBe('length')
    expect(requests[0].body).toMatchObject({ stream: true, max_tokens: 50 })
  })
  it('stops a cancelled stream without further requests', async () => {
    const controller = new AbortController()
    const { requests, fetch } = recordAnthropic([() => { controller.abort(); throw Object.assign(new Error('aborted'), { name: 'AbortError' }) }])
    vi.stubGlobal('fetch', fetch)
    const result = streamText({ model: resolveTaskModel(haiku, direct), prompt: 'Ficticio', maxRetries: 0, abortSignal: controller.signal, onError: () => {} })
    await expect(result.text).rejects.toThrow()
    expect(requests).toHaveLength(1)
  })
  it.each([[401, 'authentication_error'], [429, 'rate_limit_error'], [500, 'api_error'], [529, 'overloaded_error']])('surfaces HTTP %s as one failed request', async (status, type) => {
    const { requests, fetch } = recordAnthropic([anthropicError(status, type)])
    vi.stubGlobal('fetch', fetch)
    await expect(generateObject({ model: resolveTaskModel(sonnet, direct), schema: z.object({ value: z.number() }), prompt: 'Ficticio', maxRetries: 0 })).rejects.toThrow()
    expect(requests).toHaveLength(1)
  })
})
