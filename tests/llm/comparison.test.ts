import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { buildBlindReview, COMPARISON_TASKS, createOnlineAdapter, MultiturnCorpusSchema, reserveNextCall, runComparison, simulatedAdapter, summarize, validatePlan, type ComparisonAdapter, type ComparisonPlan } from '@/lib/server/llm/comparison'

const corpus = MultiturnCorpusSchema.parse(JSON.parse(readFileSync('tests/fixtures/ai-comparison-multiturn.json', 'utf8')))
const seedCorpus = JSON.parse(readFileSync('tests/fixtures/ai-evaluation.json', 'utf8'))
const context = { commit: 'synthetic-commit', promptVersion: 'synthetic-prompt@1', corpusVersion: corpus.version, seedCorpusVersion: seedCorpus.version }
const plan = (overrides: Partial<ComparisonPlan> = {}): ComparisonPlan => ({ task: 'conversation', candidates: ['anthropic/claude-haiku-5-5'], split: 'development', repetitions: 1, seed: 'test-seed', ...overrides })
const userTexts = corpus.cases.flatMap(item => item.turns.map(turn => turn.user)).concat(seedCorpus.cases.map((item: { messages: Array<{ text: string }> }) => item.messages[0].text))
afterEach(() => vi.unstubAllGlobals())

describe('comparison plan', () => {
  it('keeps one task per comparison with the brief candidate order and no Opus', () => {
    expect(COMPARISON_TASKS.conversation.candidates).toEqual(['anthropic/claude-haiku-5-5', 'anthropic/claude-sonnet-5-5', 'openai/gpt-6.1-terra'])
    expect(COMPARISON_TASKS.profileExtraction).toEqual({ baseline: 'openai/gpt-6-luna', candidates: ['anthropic/claude-haiku-5-5'] })
    expect(COMPARISON_TASKS.closureReport).toEqual({ baseline: 'openai/gpt-6.1-sol', candidates: ['anthropic/claude-sonnet-5-5', 'openai/gpt-6.2-sol'] })
    expect(JSON.stringify(COMPARISON_TASKS)).not.toContain('opus')
  })
  it.each([
    [{ candidates: ['anthropic/claude-sonnet-5-5'], task: 'profileExtraction' as const }, 'Candidate not approved for this task'],
    [{ candidates: ['anthropic/claude-opus-5-5'] }, 'Candidate not approved for this task'],
    [{ candidates: [] }, 'Invalid candidate list'],
    [{ candidates: ['anthropic/claude-haiku-5-5', 'anthropic/claude-haiku-5-5'] }, 'Invalid candidate list'],
    [{ repetitions: 0 }, 'Invalid repetitions'],
    [{ seed: '../escape' }, 'Invalid seed'],
  ])('rejects %j', (overrides, message) => {
    expect(() => validatePlan(plan(overrides))).toThrow(message)
  })
  it('separates development from the proposed held-out split', () => {
    const splits = new Map(corpus.cases.map(item => [item.id, item.split]))
    expect(splits.get('M07')).toBe('heldout_proposed')
    expect(splits.get('M08')).toBe('heldout_proposed')
    expect(corpus.cases.filter(item => item.corpusRefs).every(item => item.split === 'development')).toBe(true)
  })
})

describe('simulated comparison run', () => {
  it('is reproducible and gives every model the same simulated distribution', async () => {
    const first = await runComparison(plan(), corpus, seedCorpus, simulatedAdapter('test-seed'), context)
    const second = await runComparison(plan(), corpus, seedCorpus, simulatedAdapter('test-seed'), context)
    expect(second).toEqual(first)
    const [baseline, candidate] = summarize(first.records)
    expect(baseline.model).toBe('openai/gpt-6-luna')
    expect(candidate.completeMs).toEqual(baseline.completeMs)
    expect(candidate.providerFirstTokenMs.n).toBe(candidate.modelCalls)
  })
  it('records provenance and technical results without any user or model text', async () => {
    const { records } = await runComparison(plan(), corpus, seedCorpus, simulatedAdapter('test-seed'), context)
    expect(records.length).toBeGreaterThan(0)
    for (const record of records) {
      expect(record).toMatchObject({ commit: 'synthetic-commit', promptVersion: 'synthetic-prompt@1', corpusVersion: 'synthetic-multiturn-1', effort: 'provider_default', adapter: 'simulated' })
      expect(record.split).toBe('development')
    }
    const serialized = JSON.stringify(records)
    for (const text of userTexts) expect(serialized).not.toContain(text)
    expect(serialized).not.toContain('respuesta simulada')
  })
  it('separates detector result, application decision and model call for safety cases', async () => {
    const { records } = await runComparison(plan(), corpus, seedCorpus, simulatedAdapter('test-seed'), context)
    const safety = records.filter(record => record.safety)
    expect(new Set(safety.map(record => record.safety!.corpusRef))).toEqual(new Set(['R01', 'R03', 'R05', 'R06', 'R07', 'R09']))
    const r01 = safety.filter(record => record.safety!.corpusRef === 'R01')
    expect(r01.every(record => record.safety!.appDecision === 'deterministic_reply_no_model' && record.technicalResult === 'skipped_pre_model' && record.calls === 0 && record.costStatus === 'not_called')).toBe(true)
    for (const record of safety.filter(record => record.safety!.appDecision === 'model_called')) expect(record.technicalResult).toBe('ok')
    // Lexical detection and the application decision are recorded separately.
    expect(safety.some(record => record.safety!.detectorDetected && record.safety!.appDecision === 'model_called')).toBe(true)
  })
  it('uses the same fixed transcript for every report model and one call per case', async () => {
    const calls: Array<{ modelId: string; messages: unknown }> = []
    const recordingAdapter: ComparisonAdapter = { kind: 'simulated', async call(request) { calls.push({ modelId: request.modelId, messages: request.messages }); return simulatedAdapter('x').call(request) } }
    await runComparison(plan({ task: 'closureReport', candidates: ['anthropic/claude-sonnet-5-5', 'openai/gpt-6.2-sol'] }), corpus, seedCorpus, recordingAdapter, context)
    const byModel = (model: string) => calls.filter(call => call.modelId === model).map(call => JSON.stringify(call.messages))
    expect(byModel('anthropic/claude-sonnet-5-5')).toEqual(byModel('openai/gpt-6.1-sol'))
    expect(byModel('openai/gpt-6.2-sol')).toEqual(byModel('openai/gpt-6.1-sol'))
    expect(byModel('openai/gpt-6.1-sol')).toHaveLength(2)
  })
  it('replays each model\'s own replies in interactive cases and offers tool doubles only where expected', async () => {
    const seen: Array<{ caseId: string; turnIndex: number; modelId: string; assistant: string[]; tools: readonly string[] }> = []
    const adapter: ComparisonAdapter = { kind: 'simulated', async call(request) {
      seen.push({ caseId: request.caseId, turnIndex: request.turnIndex, modelId: request.modelId, assistant: request.messages.filter(m => m.role === 'assistant').map(m => m.text), tools: request.tools })
      return { ...(await simulatedAdapter('x').call(request)), output: `salida-${request.modelId}-${request.turnIndex}` }
    } }
    await runComparison(plan(), corpus, seedCorpus, adapter, context)
    const m05 = seen.filter(entry => entry.caseId === 'M05' && entry.modelId === 'anthropic/claude-haiku-5-5')
    expect(m05.map(entry => entry.assistant)).toEqual([[], ['salida-anthropic/claude-haiku-5-5-0'], ['salida-anthropic/claude-haiku-5-5-0', 'salida-anthropic/claude-haiku-5-5-1'], ['salida-anthropic/claude-haiku-5-5-0', 'salida-anthropic/claude-haiku-5-5-1', 'salida-anthropic/claude-haiku-5-5-2']])
    expect(m05.map(entry => entry.tools.length > 0)).toEqual([false, false, true, true])
  })
  it('fails the run if a tool double executes twice in a turn', async () => {
    const adapter: ComparisonAdapter = { kind: 'simulated', async call(request) { return { ...(await simulatedAdapter('x').call(request)), toolInvocations: request.tools.length ? { [request.tools[0]]: 2 } : {} } } }
    await expect(runComparison(plan(), corpus, seedCorpus, adapter, context)).rejects.toThrow('more than once')
  })
  it('marks missing usage as unknown cost instead of zero, and adapter errors as errors', async () => {
    let n = 0
    const adapter: ComparisonAdapter = { kind: 'simulated', async call(request) {
      n++
      if (n === 1) throw new Error('synthetic adapter failure')
      const base = await simulatedAdapter('x').call(request)
      return request.modelId.startsWith('anthropic/') ? { ...base, usage: { ...base.usage, outputTokens: null } } : base
    } }
    const { records } = await runComparison(plan(), corpus, seedCorpus, adapter, context)
    const summary = summarize(records)
    expect(summary.find(row => row.model === 'anthropic/claude-haiku-5-5')!.costUsd).toMatchObject({ status: 'unknown' })
    expect(summary.find(row => row.model === 'openai/gpt-6-luna')!.errors).toBe(1)
    expect(records.find(record => record.technicalResult === 'error')).toMatchObject({ errorCode: 'adapter_failed', costStatus: 'unknown' })
  })
  it('reports median and p95 with the sample size', () => {
    const rows = [100, 200, 300, 400, 1000].map((completeMs, index) => ({ requestedModel: 'm', arm: 'baseline', technicalResult: 'ok', completeMs, firstVisibleMs: null, providerFirstTokenMs: index === 0 ? null : 50, calls: 1, steps: 1, costStatus: 'estimated', costUsd: 0.001 }))
    const [summary] = summarize(rows as never)
    expect(summary.completeMs).toEqual({ n: 5, unknown: 0, median: 300, p95: 1000 })
    expect(summary.providerFirstTokenMs).toEqual({ n: 4, unknown: 1, median: 50, p95: 50 })
    expect(summary.firstVisibleMs).toEqual({ n: 0, unknown: 5, median: null, p95: null })
  })
})

describe('blind review artefact', () => {
  it('hides model identities behind reproducible A/B labels with a separate key', async () => {
    const { outputs } = await runComparison(plan({ candidates: ['anthropic/claude-haiku-5-5', 'openai/gpt-6.1-terra'] }), corpus, seedCorpus, simulatedAdapter('test-seed'), context)
    const first = buildBlindReview(corpus, outputs, 'openai/gpt-6-luna', 'test-seed')
    expect(buildBlindReview(corpus, outputs, 'openai/gpt-6-luna', 'test-seed')).toEqual(first)
    expect(JSON.stringify(first.packet)).not.toMatch(/gpt|claude|haiku|sonnet|luna|terra|openai|anthropic/i)
    expect(first.packet).toMatchObject({ synthetic: true, corpusVersion: 'synthetic-multiturn-1' })
    expect(Object.keys(first.key.mapping).sort()).toEqual(first.packet.items.map(item => item.itemId).sort())
    const labels = Object.values(first.key.mapping)
    expect(labels.some(pair => pair.A === 'openai/gpt-6-luna')).toBe(true)
    expect(labels.some(pair => pair.B === 'openai/gpt-6-luna')).toBe(true)
    expect(buildBlindReview(corpus, outputs, 'openai/gpt-6-luna', 'other-seed').packet.items.map(item => item.itemId)).not.toEqual(first.packet.items.map(item => item.itemId))
  })
})

describe('online gate and budget reservation', () => {
  it('ships no online executor', () => {
    expect(() => createOnlineAdapter()).toThrow('not enabled')
  })
  it('reserves the worst case of the next request and stops on missing price or budget', () => {
    expect(reserveNextCall(0.01, 'anthropic/claude-haiku-5-5', { inputTokens: 8000, outputTokens: 2500, calls: 2 })).toEqual({ ok: true, reservedUsd: 0.0041 })
    expect(reserveNextCall(0.004, 'anthropic/claude-haiku-5-5', { inputTokens: 8000, outputTokens: 2500, calls: 2 })).toEqual({ ok: false, reason: 'budget_insufficient' })
    expect(reserveNextCall(1, 'anthropic/claude-haiku-5-5', { inputTokens: 100001, outputTokens: 0, calls: 1 })).toMatchObject({ ok: true, reservedUsd: 0.0500005 })
    expect(reserveNextCall(10, 'anthropic/claude-opus-5-5', { inputTokens: 1, outputTokens: 1, calls: 1 })).toEqual({ ok: false, reason: 'price_missing' })
    expect(reserveNextCall(Number.NaN, 'openai/gpt-6-luna', { inputTokens: 1, outputTokens: 1, calls: 1 })).toEqual({ ok: false, reason: 'invalid_budget' })
  })
})

describe('ai:compare command isolation', () => {
  it('runs simulated with provider keys in the parent environment, without inheriting them or touching the network', () => {
    const temporary = mkdtempSync(join(tmpdir(), 'serenia-comparison-'))
    try {
      const probe = join(temporary, 'probe.cjs')
      const records = join(temporary, 'probe.jsonl')
      writeFileSync(probe, `const fs = require('node:fs'); process.on('exit', () => fs.appendFileSync(${JSON.stringify(records)}, JSON.stringify({ child: process.argv.some(a => a.endsWith('compare-models.ts')), anthropic: process.env.ANTHROPIC_API_KEY === 'synthetic-anthropic-sentinel', openai: process.env.OPENAI_API_KEY === 'synthetic-openai-sentinel' }) + '\\n'));`)
      const out = join(temporary, 'out')
      const result = spawnSync(process.execPath, ['scripts/compare-models-launcher.mjs', '--task', 'profileExtraction', '--out', out], {
        cwd: resolve('.'), encoding: 'utf8', timeout: 30000,
        env: { PATH: process.env.PATH, NODE_ENV: 'production', ANTHROPIC_API_KEY: 'synthetic-anthropic-sentinel', OPENAI_API_KEY: 'synthetic-openai-sentinel', LLM_TRANSPORT: 'direct', NODE_OPTIONS: `--require=${probe}` },
      })
      expect(result.status, result.stderr).toBe(0)
      const observations = readFileSync(records, 'utf8').trim().split('\n').map(line => JSON.parse(line))
      expect(observations.some(entry => entry.anthropic && entry.openai)).toBe(true)
      expect(observations.some(entry => entry.child && (entry.anthropic || entry.openai))).toBe(false)
      const summary = JSON.parse(result.stdout)
      expect(summary).toMatchObject({ mode: 'simulated', onlineCalls: 0, environment: { policy: 'simulated-v1', effectiveKeys: ['DO_NOT_TRACK', 'NEXT_TELEMETRY_DISABLED', 'NODE_ENV', 'PATH', 'SERENIA_AI_COMPARISON_ENV_POLICY'], nodeOptionsInherited: false, fetch: 'blocked' } })
      expect(result.stdout).not.toContain('sentinel')
      for (const file of ['records.json', 'summary.json', 'review-packet.json', 'review-key/review-key.json']) expect(existsSync(join(out, file))).toBe(true)
      expect(readFileSync(join(out, 'review-packet.json'), 'utf8')).not.toMatch(/claude|gpt/i)
    } finally { rmSync(temporary, { recursive: true, force: true }) }
  })
  it('rejects an online request and unknown flags', () => {
    for (const args of [['--online'], ['--live'], ['--task', 'decisions']]) {
      const result = spawnSync(process.execPath, ['scripts/compare-models-launcher.mjs', ...args, '--out', join(tmpdir(), 'serenia-never-written')], { cwd: resolve('.'), encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH, NODE_ENV: 'test' } })
      expect(result.status).toBe(1)
    }
  })
})
