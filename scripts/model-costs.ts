import { estimateProjection, PRICING_SNAPSHOT, pricing20261217, type CallGroup } from '../lib/shared/llm/model-costs'

// Synthetic tokens per call, including any billed reasoning in output.
const baseline = (profileCalls: number): CallGroup[] => [
  { modelId: 'openai/gpt-5.4-mini', calls: 20, usage: { inputTokens: 8000, outputTokens: 600, cacheReadTokens: 0, cacheWriteTokens: 0 } },
  { modelId: 'openai/gpt-5.4-mini', calls: profileCalls, usage: { inputTokens: 6000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 } },
  { modelId: 'openai/gpt-5.4-mini', calls: 1, usage: { inputTokens: 16000, outputTokens: 2500, cacheReadTokens: 0, cacheWriteTokens: 0 } },
]

const candidate = (profileCalls: number): CallGroup[] => baseline(profileCalls).map((group, index) => ({
  ...group,
  modelId: index === 2 ? 'openai/gpt-6.1-sol' : 'openai/gpt-6-luna',
}))

const scenario = (profileCalls: number) => ({
  calls: 21 + profileCalls,
  baseline: estimateProjection(baseline(profileCalls)),
  lunaLunaSol: estimateProjection(candidate(profileCalls)),
})

// 2026-12-17 first-party list prices. The pilot reference is the deployed
// Luna (conversation) · Luna (profile) · Sol 6.1 (closure report) routing.
// Tiers apply per request; never to the summed session.
const PILOT_REFERENCE = { conversation: 'openai/gpt-6-luna', profileExtraction: 'openai/gpt-6-luna', closureReport: 'openai/gpt-6.1-sol' } as const
const combos = {
  pilotReference_luna_luna_sol61: PILOT_REFERENCE,
  haiku_haiku_sonnet: { conversation: 'anthropic/claude-haiku-5-5', profileExtraction: 'anthropic/claude-haiku-5-5', closureReport: 'anthropic/claude-sonnet-5-5' },
  terra_haiku_sol62: { conversation: 'openai/gpt-6.1-terra', profileExtraction: 'anthropic/claude-haiku-5-5', closureReport: 'openai/gpt-6.2-sol' },
  sonnet_haiku_sonnet: { conversation: 'anthropic/claude-sonnet-5-5', profileExtraction: 'anthropic/claude-haiku-5-5', closureReport: 'anthropic/claude-sonnet-5-5' },
} as const
const session = (models: { conversation: string; profileExtraction: string; closureReport: string }, profileCalls: number): CallGroup[] => [
  { modelId: models.conversation, calls: 20, usage: { inputTokens: 8000, outputTokens: 600, cacheReadTokens: 0, cacheWriteTokens: 0 } },
  { modelId: models.profileExtraction, calls: profileCalls, usage: { inputTokens: 6000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 } },
  { modelId: models.closureReport, calls: 1, usage: { inputTokens: 16000, outputTokens: 2500, cacheReadTokens: 0, cacheWriteTokens: 0 } },
]
const pilotComparison = {
  snapshot: pricing20261217.snapshot,
  pilotReference: PILOT_REFERENCE,
  note: 'Projection only: real extraction count, tokenisation, cache, continuations and retries can differ. The four-extraction variant is a sensitivity study, not a change to the pilot cadence.',
  scenarios: Object.fromEntries(Object.entries(combos).map(([name, models]) => [name, {
    models,
    twentyProfileCalls: pricing20261217.estimateProjection(session(models, 20)),
    fourProfileCallsSensitivity: pricing20261217.estimateProjection(session(models, 4)),
  }])),
}

if (process.argv.length !== 2) {
  process.stderr.write('Usage: npm run ai:costs (no runtime options or online mode)\n')
  process.exitCode = 1
} else {
  process.stdout.write(JSON.stringify({
    snapshot: PRICING_SNAPSHOT,
    onlineCalls: 0,
    unit: 'synthetic session',
    assumptions: ['USD token estimates only', 'standard short-context rates selected per call', 'no cache hits or writes', 'no retries or tool continuations in base scenarios', 'output includes billed reasoning', 'regional, storage, tools, taxes and provider access excluded'],
    historicalNote: 'snapshot/scenarios keep the 2026-11-01 Gateway comparison (GPT-5.4 mini historical baseline) unchanged',
    scenarios: {
      currentCadence: scenario(20),
      hypotheticalFourProfileCalls: scenario(4),
    },
    pilotComparison,
  }, null, 2) + '\n')
}
