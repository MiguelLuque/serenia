// Fictitious Anthropic Messages SSE events, consumed by the installed real
// @ai-sdk/anthropic adapter. Field shapes follow the public Messages streaming
// format; nothing here is a recorded provider response.
type Block =
  | { type: 'text'; fragments: string[] }
  | { type: 'thinking'; thinking?: string; signature: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }

export const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages'

export function anthropicStream(blocks: Block[], options: { model?: string; stopReason?: string; inputTokens?: number; outputTokens?: number } = {}): Response {
  const events: Array<[string, unknown]> = [['message_start', { type: 'message_start', message: { id: 'msg_fictional', type: 'message', role: 'assistant', model: options.model ?? 'claude-haiku-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: options.inputTokens ?? 20, output_tokens: 1 } } }]]
  blocks.forEach((block, index) => {
    if (block.type === 'text') {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } }])
      for (const text of block.fragments) events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text } }])
    } else if (block.type === 'thinking') {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } }])
      if (block.thinking) events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: block.thinking } }])
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: block.signature } }])
    } else {
      const json = JSON.stringify(block.input)
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } }])
      for (const partial_json of [json.slice(0, Math.ceil(json.length / 2)), json.slice(Math.ceil(json.length / 2))]) events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } }])
    }
    events.push(['content_block_stop', { type: 'content_block_stop', index }])
  })
  const stop = options.stopReason ?? (blocks.some(block => block.type === 'tool_use') ? 'tool_use' : 'end_turn')
  events.push(['message_delta', { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: options.outputTokens ?? 5 } }])
  events.push(['message_stop', { type: 'message_stop' }])
  return new Response(events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
}

export function anthropicMessage(content: unknown[], options: { model?: string; stopReason?: string } = {}): Response {
  return Response.json({ id: 'msg_fictional', type: 'message', role: 'assistant', model: options.model ?? 'claude-haiku-5-5', content, stop_reason: options.stopReason ?? 'end_turn', stop_sequence: null, usage: { input_tokens: 30, output_tokens: 12 } })
}

export function anthropicError(status: number, type: string): Response {
  return Response.json({ type: 'error', error: { type, message: 'Synthetic provider error' } }, { status })
}

/** Records requests without serialising headers or bodies into snapshots/logs. */
export function recordAnthropic(responses: Array<Response | (() => Response | Promise<Response>)>) {
  const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
  const fetch = async (url: string, init: RequestInit) => {
    requests.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)) })
    const next = responses.shift()
    if (!next) throw Error('Unexpected extra request')
    return typeof next === 'function' ? next() : next
  }
  return { requests, fetch }
}
