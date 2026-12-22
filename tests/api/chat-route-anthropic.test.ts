import { afterEach, describe, expect, it, vi } from 'vitest'
import { chatHarness } from '../helpers/chat-harness'
import { ANTHROPIC_MESSAGES_URL, anthropicError, anthropicStream, recordAnthropic } from '../helpers/anthropic-response-stream'

const KEY = 'sentinel-anthropic-key-chat'
const haiku = { provider: 'anthropic', model: 'claude-haiku-5-5' }
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })
function directAnthropic(pilot = false) {
  vi.stubEnv('LLM_TRANSPORT', 'direct')
  vi.stubEnv('ANTHROPIC_API_KEY', KEY)
  vi.stubEnv('OPENAI_API_KEY', '')
  if (pilot) { vi.stubEnv('FEATURE_CLINICAL_CONVERSATION_PILOT', 'on'); vi.stubEnv('FEATURE_CROSS_SESSION_CONTEXT', 'off') }
}
const strictFetch = (recorder: ReturnType<typeof recordAnthropic>) => async (url: string, init: RequestInit) => {
  if (String(url) !== ANTHROPIC_MESSAGES_URL) throw Error('Unexpected service')
  return recorder.fetch(url, init)
}

describe('chat route through direct Anthropic', () => {
  it('persists a fragmented streamed reply before returning it, without exposing keys or reasoning', async () => {
    directAnthropic()
    const recorder = recordAnthropic([anthropicStream([{ type: 'thinking', thinking: 'CENTINELA-RAZONAMIENTO', signature: 'sig-fictional' }, { type: 'text', fragments: ['Gracias por ', 'contármelo. ', '¿Cómo has dormido?'] }])])
    vi.stubGlobal('fetch', strictFetch(recorder))
    const h = await chatHarness({ directModel: haiku })
    const reply = await h.post('Prueba de conversación ficticia')
    expect(reply.status).toBe(200)
    const body = await reply.text()
    expect(body).toContain('¿Cómo has dormido?')
    expect(body).not.toContain(KEY)
    expect(recorder.requests).toHaveLength(1)
    expect(recorder.requests[0].body).toMatchObject({ model: 'claude-haiku-5-5', stream: true, max_tokens: 2500 })
    expect(recorder.requests[0].body.thinking).toBeUndefined()
    const assistant = h.state.rows.filter(row => row.role === 'assistant')
    expect(assistant).toHaveLength(1)
    const visible = assistant[0].parts.filter((part: { type: string }) => part.type === 'text').map((part: { text: string }) => part.text).join('')
    expect(visible).toBe('Gracias por contármelo. ¿Cómo has dormido?')
    expect(visible).not.toContain('CENTINELA')
    expect(h.state.turns.get('turn-1').status).toBe('completed')
  })
  it('executes a pilot tool once, continues read-only with tool_choice none and replays without another request', async () => {
    directAnthropic(true)
    const recorder = recordAnthropic([
      anthropicStream([{ type: 'thinking', signature: 'sig-tool' }, { type: 'tool_use', id: 'toolu_fictional', name: 'propose_questionnaire', input: { code: 'PHQ9', reason: 'Comprender cómo afecta el ánimo actualmente.' } }], { outputTokens: 5 }),
      anthropicStream([{ type: 'text', fragments: ['La propuesta está disponible; ', 'podemos continuar hablando.'] }]),
    ])
    vi.stubGlobal('fetch', strictFetch(recorder))
    const h = await chatHarness({ directModel: haiku })
    const first = await h.post('Sí, acepto ese cuestionario.')
    expect(first.status).toBe(200)
    const body = await first.text()
    expect(body).toContain('podemos continuar hablando.')
    expect(h.state.questionnaireCreations).toHaveLength(1)
    const [step0, step1] = recorder.requests.map(request => request.body)
    expect(recorder.requests).toHaveLength(2)
    expect([step0.max_tokens, step1.max_tokens]).toEqual([2500, 2495])
    expect(step0.tool_choice).toEqual({ type: 'auto' })
    expect(step1.tool_choice).toEqual({ type: 'none' })
    expect((step1.tools as Array<{ name: string }>).map(definition => definition.name).sort()).toEqual(['confirm_close_session', 'propose_close_session', 'propose_questionnaire'])
    expect(JSON.stringify(step1.messages)).toContain('"tool_result"')
    expect(JSON.stringify(step1.messages)).toContain('quiz')
    expect(await (await h.post('Sí, acepto ese cuestionario.')).text()).toBe(body)
    expect(recorder.requests).toHaveLength(2)
    expect(h.state.questionnaireCreations).toHaveLength(1)
  })
  it('rejects a follow-up that tries to call a tool again and keeps the action single', async () => {
    directAnthropic(true)
    const call = { type: 'tool_use' as const, id: 'toolu_fictional', name: 'propose_questionnaire', input: { code: 'PHQ9', reason: 'Comprender cómo afecta el ánimo actualmente.' } }
    const recorder = recordAnthropic([anthropicStream([call]), anthropicStream([{ ...call, id: 'toolu_second' }])])
    vi.stubGlobal('fetch', strictFetch(recorder))
    const h = await chatHarness({ directModel: haiku })
    expect((await h.post('Sí, acepto ese cuestionario.')).status).toBe(503)
    expect(h.state.questionnaireCreations).toHaveLength(1)
    expect(h.state.rows.filter(row => row.role === 'assistant')).toHaveLength(0)
  })
  it('keeps the direct crisis reply deterministic without calling the provider', async () => {
    directAnthropic()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const h = await chatHarness({ directModel: haiku })
    const response = await h.post('Voy a suicidarme esta noche')
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('024')
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each([
    ['a 429', () => anthropicError(429, 'rate_limit_error')],
    ['a 401', () => anthropicError(401, 'authentication_error')],
    ['a dropped connection', () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('event: message_start\ndata: {"type":"message_start","message":{"id":"msg","type":"message","role":"assistant","model":"claude-haiku-5-5","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":1}}}\n\n')); controller.error(new Error('socket closed')) } }), { headers: { 'content-type': 'text/event-stream' } })],
  ])('fails the turn without an assistant message after %s', async (_label, respond) => {
    directAnthropic()
    const recorder = recordAnthropic([respond])
    vi.stubGlobal('fetch', strictFetch(recorder))
    const h = await chatHarness({ directModel: haiku })
    const response = await h.post('Hola')
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain(KEY)
    expect(recorder.requests).toHaveLength(1)
    expect(h.state.turns.get('turn-1').status).toBe('failed')
    expect(h.state.rows.filter(row => row.role === 'assistant')).toHaveLength(0)
  })
  it.each([
    ['an empty reply', () => anthropicStream([])],
    ['only thinking when the limit is reached', () => anthropicStream([{ type: 'thinking', signature: 'sig' }], { stopReason: 'max_tokens' })],
    ['text cut by the token limit', () => anthropicStream([{ type: 'text', fragments: ['Puedes llamar al'] }], { stopReason: 'max_tokens' })],
    ['text cut by a refusal', () => anthropicStream([{ type: 'text', fragments: ['Lo que cuentas'] }], { stopReason: 'refusal' })],
    ['a refusal without text', () => anthropicStream([], { stopReason: 'refusal' })],
  ])('fails the turn and lets the same message be retried after %s', async (_label, respond) => {
    directAnthropic()
    const recorder = recordAnthropic([respond, anthropicStream([{ type: 'text', fragments: ['Gracias por contármelo.'] }])])
    vi.stubGlobal('fetch', strictFetch(recorder))
    const h = await chatHarness({ directModel: haiku })
    expect((await h.post('Hola')).status).toBe(503)
    expect(h.state.turns.get('turn-1').status).toBe('failed')
    expect(h.state.rows.filter(row => row.role === 'assistant')).toHaveLength(0)
    const retry = await h.post('Hola')
    expect(retry.status).toBe(200)
    expect(await retry.text()).toContain('Gracias por contármelo.')
    expect(h.state.rows.filter(row => row.role === 'assistant')).toHaveLength(1)
  })
  it('sends the same system prompt in both steps when the minute changes in between', async () => {
    directAnthropic(true)
    const recorder = recordAnthropic([
      anthropicStream([{ type: 'thinking', signature: 'sig-tool' }, { type: 'tool_use', id: 'toolu_fictional', name: 'propose_questionnaire', input: { code: 'PHQ9', reason: 'Comprender cómo afecta el ánimo actualmente.' } }]),
      anthropicStream([{ type: 'text', fragments: ['Seguimos hablando.'] }]),
    ])
    const h = await chatHarness({ directModel: haiku })
    const realNow = Date.now
    let offset = 0
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset)
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { const response = await strictFetch(recorder)(url, init); offset = 61_000; return response })
    expect((await h.post('Sí, acepto ese cuestionario.')).status).toBe(200)
    const [step0, step1] = recorder.requests.map(request => request.body)
    expect(JSON.stringify(step0.system)).toContain('[TIEMPO DE SESIÓN]')
    expect(step1.system).toEqual(step0.system)
  })
  it('fails closed before any request when the Anthropic key is absent', async () => {
    directAnthropic()
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const h = await chatHarness({ directModel: haiku })
    expect((await h.post('Hola')).status).toBe(503)
    expect(fetch).not.toHaveBeenCalled()
    expect(h.state.turns.get('turn-1').status).toBe('failed')
  })
})
