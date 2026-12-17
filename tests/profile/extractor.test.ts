import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const { generateText } = vi.hoisted(() => ({ generateText: vi.fn() }))
vi.mock('ai', async original => ({ ...await original<typeof import('ai')>(), generateText }))
import { ProfileExtractionSchema } from '@/lib/shared/profile/schema'
import { canonicalProfileSource, extractProfileObservations, validateProfileExtraction } from '@/lib/server/profile/extractor'
const id = '11111111-1111-4111-8111-111111111111'
const observation = { category: 'concern', quote: 'Me cuesta dormir', time_scope: 'current', supersedes_id: null }
const target = { id, category: 'concern', quote: 'Dormía bien', time_scope: 'current', status: 'confirmed', source_created_at: '2026-10-01T12:00:00Z' }
beforeEach(() => {
  vi.stubEnv('LLM_STRUCTURED_PROVIDER', 'synthetic')
  vi.stubEnv('LLM_STRUCTURED_MODEL', 'structured')
  vi.stubEnv('LLM_PROFILE_EXTRACTION_PROVIDER', '')
  vi.stubEnv('LLM_PROFILE_EXTRACTION_MODEL', '')
  generateText.mockReset().mockResolvedValue({ output: { observations: [observation] } }) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })
describe('literal bounded profile extraction', () => {
  it('preserves text-part order and LF exactly, without normalization or assistant content', () => {
    expect(canonicalProfileSource([{ type: 'text', text: 'Á' }, { type: 'tool', text: 'omitido' }, { type: 'text', text: '🙂' }])).toBe('Á\n🙂')
  })
  it('accepts empty results and returns only the literal observation fields', () => {
    expect(validateProfileExtraction({ observations: [] }, '', [])).toEqual({ observations: [] })
    expect(validateProfileExtraction({ observations: [observation] }, 'Hoy: Me cuesta dormir.', [])).toEqual({ observations: [observation] })
  })
  it.each([
    { observations: Array(6).fill(observation) },
    { observations: [{ ...observation, quote: 'Me cuesta Dormir' }] },
    { observations: [{ ...observation, quote: '' }] },
    { observations: [{ ...observation, quote: 'x'.repeat(401) }] },
    { observations: [observation, observation] },
    { observations: [{ ...observation, supersedes_id: id }] },
    { observations: [{ ...observation, diagnosis: 'inferido' }] },
    { observations: [{ ...observation, category: 'diagnosis' }] },
    { observations: [observation], score: 2 },
  ])('rejects the entire malformed or ungrounded output %#', output => {
    expect(() => validateProfileExtraction(output, 'Me cuesta dormir' + 'x'.repeat(401), [])).toThrow('profile_extraction_invalid')
  })
  it('counts PostgreSQL characters rather than UTF16 units at source and quote boundaries', () => {
    const quote = '🙂'.repeat(400)
    expect(validateProfileExtraction({ observations: [{ ...observation, quote }] }, '🙂'.repeat(8000), [])).toMatchObject({ observations: [{ quote }] })
    expect(() => validateProfileExtraction({ observations: [] }, '🙂'.repeat(8001), [])).toThrow('profile_source_invalid')
    expect(() => validateProfileExtraction({ observations: [] }, '\u0000', [])).toThrow('profile_source_invalid')
  })
  it('allows correction references only to confirmed, same-category known targets', () => {
    const output = { observations: [{ ...observation, supersedes_id: id }] }
    expect(validateProfileExtraction(output, observation.quote, [target])).toEqual(output)
    for (const change of [{ status: 'pending' }, { status: 'rejected' }, { category: 'history' }]) {
      expect(() => validateProfileExtraction(output, observation.quote, [{ ...target, ...change }])).toThrow('profile_extraction_invalid')
    }
  })
  it('schema never accepts diagnostic fields even before source validation', () => {
    expect(ProfileExtractionSchema.safeParse({ observations: [{ ...observation, clinical_notes: 'x' }] }).success).toBe(false)
  })
  it('uses structured output with a bounded single call and JSON data prompt', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    expect(await extractProfileObservations('Me cuesta dormir', [target])).toEqual({ observations: [observation] })
    const options = generateText.mock.calls[0][0]
    expect(options).toMatchObject({ model: 'synthetic/structured', maxOutputTokens: 1500, maxRetries: 0, output: { name: 'object' } })
    expect(options.abortSignal).toBeInstanceOf(AbortSignal)
    expect(timeout).toHaveBeenCalledWith(20_000)
    expect(JSON.parse(options.prompt)).toEqual({ sourceText: 'Me cuesta dormir', knownTargets: [target] })
  })
  it('honors a captured profile policy instead of resolving the changed environment again', async () => {
    vi.stubEnv('LLM_PROFILE_EXTRACTION_PROVIDER', 'openai')
    vi.stubEnv('LLM_PROFILE_EXTRACTION_MODEL', 'changed-after-capture')
    await extractProfileObservations('Me cuesta dormir', [], { task: 'profileExtraction', modelId: 'synthetic/captured', timeoutMs: 20_000, maxOutputTokens: 1500, maxRetries: 0 })
    expect(generateText.mock.calls[0][0].model).toBe('synthetic/captured')
  })
  it('does not send oversize input or excess correction references to the provider', async () => {
    await expect(extractProfileObservations('x'.repeat(8001), [])).rejects.toThrow('profile_source_invalid')
    await expect(extractProfileObservations('Hola', Array(21).fill(target))).rejects.toThrow('profile_targets_invalid')
    expect(generateText).not.toHaveBeenCalled()
  })
  it('does not leak provider text, causes or raw errors to workflow history', async () => {
    generateText.mockRejectedValue(new Error('PRIVATE PROVIDER TEXT'))
    const error = await extractProfileObservations('Hola', []).catch(error => error)
    expect(error.message).toBe('profile_extraction_failed')
    expect(error.cause).toBeUndefined()
  })
  // Semantic corpus inputs exercise literal transport only. Provider/Pablo review
  // must establish the intended third-party, negation and historical meanings.
  it.each(['Mi hermana dice que no duerme.', 'Antes no podía dormir; ahora sí.', 'Yo decía «soy un desastre»; no lo afirmo ahora.', 'Quiero estar mejor 🙂'])('preserves semantic corpus source verbatim: %s', async sourceText => {
    generateText.mockResolvedValue({ output: { observations: [] } })
    await extractProfileObservations(sourceText, [])
    expect(JSON.parse(generateText.mock.calls[0][0].prompt).sourceText).toBe(sourceText)
  })
})

describe('profile extraction through direct Anthropic Haiku', () => {
  const KEY = 'sentinel-anthropic-key-profile'
  const reply = (body: unknown, stopReason = 'end_turn') => Response.json({ id: 'msg_fictional', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: typeof body === 'string' ? body : JSON.stringify(body) }], stop_reason: stopReason, stop_sequence: null, usage: { input_tokens: 60, output_tokens: 20 } })
  async function run(sourceText: string, response: () => Response | Promise<Response>, targets: typeof target[] = []) {
    vi.stubEnv('LLM_TRANSPORT', 'direct')
    vi.stubEnv('ANTHROPIC_API_KEY', KEY)
    vi.stubEnv('LLM_PROFILE_EXTRACTION_PROVIDER', 'anthropic')
    vi.stubEnv('LLM_PROFILE_EXTRACTION_MODEL', 'claude-haiku-5-5')
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { requests.push({ url: String(url), body: JSON.parse(String(init.body)) }); return response() })
    const sdk = await vi.importActual<typeof import('ai')>('ai')
    generateText.mockImplementation(options => sdk.generateText(options))
    try {
      const outcome = await extractProfileObservations(sourceText, targets).then(value => ({ value, error: undefined as Error | undefined }), (error: Error) => ({ value: undefined, error }))
      return { ...outcome, requests }
    } finally { vi.unstubAllGlobals() }
  }
  it('sends literal JSON data with native structured output and keeps grounded quotes', async () => {
    const source = 'Antes vivía solo, ahora comparto piso.'
    const observations = [{ category: 'context', quote: 'ahora comparto piso', time_scope: 'current', supersedes_id: null }, { category: 'history', quote: 'Antes vivía solo', time_scope: 'historical', supersedes_id: null }]
    expect(ProfileExtractionSchema.safeParse({ observations }).success).toBe(true)
    const { value, requests } = await run(source, () => reply({ observations }))
    expect(requests).toHaveLength(1)
    expect(requests[0].body).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 1500, output_config: { format: { type: 'json_schema' } } })
    expect(JSON.parse((requests[0].body.messages as Array<{ content: Array<{ text: string }> }>)[0].content[0].text)).toEqual({ sourceText: source, knownTargets: [] })
    expect(value).toEqual({ observations })
  })
  it.each([
    ['an ungrounded quote', () => reply({ observations: [{ ...observation, quote: 'Mi hermano no duerme' }] })],
    ['a third-party fact reworded as the user', () => reply({ observations: [{ ...observation, quote: 'Estoy pasando una mala época' }] })],
    ['a correction to an unknown target', () => reply({ observations: [{ ...observation, supersedes_id: '22222222-2222-4222-8222-222222222222' }] })],
    ['invalid JSON', () => reply('{"observations": [')],
    ['a refusal', () => reply('', 'refusal')],
    ['truncation', () => reply('{"observations":[{"category":"concern"', 'max_tokens')],
    ['HTTP 401', () => Response.json({ type: 'error', error: { type: 'authentication_error', message: 'x' } }, { status: 401 })],
    ['HTTP 429', () => Response.json({ type: 'error', error: { type: 'rate_limit_error', message: 'x' } }, { status: 429 })],
    ['HTTP 529', () => Response.json({ type: 'error', error: { type: 'overloaded_error', message: 'x' } }, { status: 529 })],
    ['a timeout', () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }) }],
  ])('never turns %s into memory', async (_label, response) => {
    const { error, requests } = await run('Mi hermano está pasando una mala época. Me cuesta dormir.', response)
    expect(error?.message).toBe('profile_extraction_failed')
    expect(error?.cause).toBeUndefined()
    expect(requests).toHaveLength(1)
  })
  it('accepts a grounded correction only for a confirmed same-category target', async () => {
    const { value } = await run('Me cuesta dormir', () => reply({ observations: [{ ...observation, supersedes_id: id }] }), [target])
    expect(value).toEqual({ observations: [{ ...observation, supersedes_id: id }] })
  })
})
