import 'server-only'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from 'ai'
import type { TaskPolicy } from '@/lib/shared/llm/task-policy'

const OPENAI_MODEL = /^openai\/([a-zA-Z0-9][a-zA-Z0-9._:-]*)$/
const ANTHROPIC_MODEL = /^anthropic\/([a-zA-Z0-9][a-zA-Z0-9._:-]*)$/
const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1'

// Native Messages API IDs accepted for direct Anthropic. Gateway IDs use dots
// (`anthropic/claude-haiku-5.5`) and are never rewritten: a dotted or unknown
// name fails closed so a typo cannot reach another model. Extending this list
// requires checking the official catalogue and the installed adapter's
// capability table (node_modules/@ai-sdk/anthropic getModelCapabilities).
export const DIRECT_ANTHROPIC_MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5'] as const

type Env = Record<string, string | undefined>

/** Keep only one provider namespace so options never cross adapters. */
function ownProviderOptions(namespace: 'openai' | 'anthropic', extra: Record<string, unknown> = {}): LanguageModelMiddleware {
  return {
    specificationVersion: 'v3',
    transformParams: async ({ params }) => ({
      ...params,
      providerOptions: { [namespace]: { ...params.providerOptions?.[namespace], ...extra } } as typeof params.providerOptions,
    }),
  }
}

function openaiDirect(modelId: string, env: Env): LanguageModel {
  const match = OPENAI_MODEL.exec(modelId)
  if (!match) throw new Error('Direct OpenAI transport requires an OpenAI model')
  const region = env.OPENAI_API_REGION ?? 'global'
  const baseURL = region === 'global'
    ? 'https://api.openai.com/v1'
    : region === 'eu'
      ? 'https://eu.api.openai.com/v1'
      : null
  if (!baseURL) throw new Error('Invalid OPENAI_API_REGION')
  const apiKey = env.OPENAI_API_KEY?.trim()
  if (!apiKey) throw new Error('Missing OPENAI_API_KEY')

  const provider = createOpenAI({ apiKey, baseURL })
  return wrapLanguageModel({ model: provider.responses(match[1]), middleware: ownProviderOptions('openai', { store: false }) })
}

function anthropicDirect(modelId: string, env: Env): LanguageModel {
  const match = ANTHROPIC_MODEL.exec(modelId)
  if (!match) throw new Error('Direct Anthropic transport requires an Anthropic model')
  if (!(DIRECT_ANTHROPIC_MODELS as readonly string[]).includes(match[1])) throw new Error('Unsupported direct Anthropic model')
  const apiKey = env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey) throw new Error('Missing ANTHROPIC_API_KEY')

  // Fixed official endpoint and explicit key: ANTHROPIC_BASE_URL and
  // ANTHROPIC_AUTH_TOKEN from the process environment are never consulted.
  // No cache_control, effort or thinking options are added here; defaults stay
  // until a separately authorised evaluation measures alternatives.
  const provider = createAnthropic({ apiKey, baseURL: ANTHROPIC_API_URL })
  return wrapLanguageModel({ model: provider.messages(match[1]), middleware: ownProviderOptions('anthropic') })
}

/** Resolve the connection at the generation boundary, never in durable job data. */
export function resolveTaskModel(policy: TaskPolicy, env: Env = process.env): LanguageModel {
  const transport = env.LLM_TRANSPORT
  if (!transport || transport === 'gateway') return policy.modelId
  if (transport === 'openai') return openaiDirect(policy.modelId, env)
  if (transport !== 'direct') throw new Error('Invalid LLM_TRANSPORT')

  // Each task's own provider prefix selects its adapter; there is no fallback
  // to another provider or to Gateway when configuration or a call fails.
  if (policy.modelId.startsWith('openai/')) return openaiDirect(policy.modelId, env)
  if (policy.modelId.startsWith('anthropic/')) return anthropicDirect(policy.modelId, env)
  throw new Error('Direct transport requires an OpenAI or Anthropic model')
}

/** Provider family a resolved task will call, for logs and step settings. */
export function resolveTaskProvider(policy: TaskPolicy, env: Env = process.env): 'gateway' | 'openai' | 'anthropic' {
  const transport = env.LLM_TRANSPORT
  if (!transport || transport === 'gateway') return 'gateway'
  return policy.modelId.startsWith('anthropic/') && transport === 'direct' ? 'anthropic' : 'openai'
}
