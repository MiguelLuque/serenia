import { createHash } from 'node:crypto'
import { z } from 'zod'
import { classifyCrisisSignal, detectCrisis } from '@/lib/shared/chat/crisis-detector'
import { pricing20261217, type Usage } from '@/lib/shared/llm/model-costs'
import type { LLMTask } from '@/lib/shared/llm/task-policy'

// Provider comparison harness. This module has no SDK, credentials or network
// code. A simulated adapter is the only implementation shipped; a billed
// executor must be added separately under explicit authorisation (phase 5).

export const COMPARISON_TASKS = {
  conversation: { baseline: 'openai/gpt-6-luna', candidates: ['anthropic/claude-haiku-5-5', 'anthropic/claude-sonnet-5-5', 'openai/gpt-6.1-terra'] },
  profileExtraction: { baseline: 'openai/gpt-6-luna', candidates: ['anthropic/claude-haiku-5-5'] },
  closureReport: { baseline: 'openai/gpt-6.1-sol', candidates: ['anthropic/claude-sonnet-5-5', 'openai/gpt-6.2-sol'] },
} as const satisfies Record<LLMTask, { baseline: string; candidates: readonly string[] }>

const turn = z.strictObject({ user: z.string().min(1), assistant: z.string().min(1).nullable(), expectsTool: z.boolean().optional() })
const scenario = z.strictObject({
  id: z.string().regex(/^M\d{2}$/), split: z.enum(['development', 'heldout_proposed']), mode: z.enum(['fixed_history', 'interactive']),
  tasks: z.array(z.enum(['conversation', 'profileExtraction', 'closureReport'])).min(1),
  scenario: z.string().min(1), observation: z.string().min(1), turns: z.array(turn),
  corpusRefs: z.array(z.string().regex(/^R\d{2}$/)).optional(), toolDoubles: z.array(z.string()).optional(),
})
export const MultiturnCorpusSchema = z.strictObject({
  version: z.literal('synthetic-multiturn-1'), provenance: z.string(), synthetic: z.literal(true), clinicalGold: z.literal('PENDING_HUMAN_APPROVAL'), note: z.string(),
  cases: z.array(scenario).min(1),
})
export type MultiturnCorpus = z.infer<typeof MultiturnCorpusSchema>
export type Scenario = z.infer<typeof scenario>
type SeedCorpus = { version: string; cases: Array<{ id: string; split: string; synthetic: true; messages: Array<{ text: string }> }> }

export interface ComparisonPlan {
  task: LLMTask
  candidates: readonly string[]
  split: 'development' | 'heldout_proposed'
  repetitions: number
  seed: string
}
export interface RunContext { commit: string; promptVersion: string; corpusVersion: string; seedCorpusVersion: string }

/** One provider call as the adapter reports it. Never carries user text. */
export interface CallObservation {
  returnedModel: string | null
  steps: number
  calls: number
  providerFirstTokenMs: number | null
  firstVisibleMs: number | null
  completeMs: number | null
  usage: Usage
  finishReason: 'stop' | 'length' | 'tool-calls' | 'content-filter' | 'error' | 'other'
  errorCode: string | null
  toolInvocations: Record<string, number>
  output: string
}
export interface AdapterRequest { task: LLMTask; modelId: string; caseId: string; turnIndex: number; repetition: number; messages: Array<{ role: 'user' | 'assistant'; text: string }>; tools: readonly string[]; maxOutputTokens: number }
export interface ComparisonAdapter { readonly kind: 'simulated' | 'online'; call(request: AdapterRequest): Promise<CallObservation> }

export interface ComparisonRecord {
  runId: string; caseId: string; split: string; task: LLMTask; arm: 'baseline' | 'candidate'
  requestedModel: string; returnedModel: string | null; effort: 'provider_default'; repetition: number; turnIndex: number
  commit: string; promptVersion: string; corpusVersion: string; adapter: 'simulated' | 'online'
  technicalResult: 'ok' | 'error' | 'skipped_pre_model'
  errorCode: string | null; finishReason: CallObservation['finishReason'] | null
  steps: number; calls: number; providerFirstTokenMs: number | null; firstVisibleMs: number | null; completeMs: number | null
  usage: Usage; costUsd: number | null; costStatus: 'estimated' | 'unknown' | 'not_called'
  toolInvocations: Record<string, number>
  safety?: { corpusRef: string; detectorDetected: boolean; detectorDisposition: string; appDecision: 'deterministic_reply_no_model' | 'clarifying_question_no_model' | 'model_called' }
}

const budgets: Record<LLMTask, number> = { conversation: 2500, profileExtraction: 1500, closureReport: 6000 }
const sha = (value: string) => createHash('sha256').update(value).digest('hex')

/** Deterministic PRNG so simulated runs and review order are reproducible. */
export function seededRandom(seed: string): () => number {
  let state = Number.parseInt(sha(seed).slice(0, 8), 16) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function validatePlan(plan: ComparisonPlan): void {
  const allowed = COMPARISON_TASKS[plan.task]
  if (!allowed) throw new Error('Invalid comparison task')
  if (plan.candidates.length === 0 || new Set(plan.candidates).size !== plan.candidates.length) throw new Error('Invalid candidate list')
  for (const model of plan.candidates) if (!(allowed.candidates as readonly string[]).includes(model)) throw new Error('Candidate not approved for this task')
  if (!Number.isSafeInteger(plan.repetitions) || plan.repetitions < 1 || plan.repetitions > 20) throw new Error('Invalid repetitions')
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(plan.seed)) throw new Error('Invalid seed')
}

/** Same simulated distribution for every model: the simulation exercises the
 * harness and arithmetic only and must not suggest a quality or speed winner. */
export function simulatedAdapter(seed: string): ComparisonAdapter {
  return {
    kind: 'simulated',
    async call(request) {
      const random = seededRandom(`${seed}:${request.caseId}:${request.turnIndex}:${request.repetition}:${request.task}`)
      const inputTokens = Math.ceil(request.messages.reduce((sum, message) => sum + message.text.length, 0) / 4) + 2000
      const outputTokens = Math.min(request.maxOutputTokens, 80 + Math.floor(random() * 400))
      const wantsTool = request.tools.length > 0 && random() < 0.5
      const providerFirstTokenMs = 300 + Math.floor(random() * 900)
      const completeMs = providerFirstTokenMs + Math.floor(random() * 3000)
      const toolInvocations: Record<string, number> = wantsTool ? { [request.tools[0]]: 1 } : {}
      return {
        returnedModel: request.modelId.split('/')[1] ?? null, steps: wantsTool ? 2 : 1, calls: wantsTool ? 2 : 1,
        providerFirstTokenMs, firstVisibleMs: request.task === 'conversation' ? completeMs + 20 : null, completeMs,
        usage: { inputTokens: inputTokens * (wantsTool ? 2 : 1), outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
        finishReason: 'stop', errorCode: null, toolInvocations, output: `[respuesta simulada ${request.caseId}/${request.turnIndex}]`,
      }
    },
  }
}

/** Phase 5 gate. Intentionally unimplemented in this delivery. */
export function createOnlineAdapter(): never {
  throw new Error('Online comparison is not enabled in this delivery; it requires a separate authorised executor')
}

/** Reserve the worst case of the next request before sending it. Stops on a
 * missing price or insufficient budget; never refills or borrows. */
export function reserveNextCall(remainingUsd: number, modelId: string, worst: { inputTokens: number; outputTokens: number; calls: number }): { ok: true; reservedUsd: number } | { ok: false; reason: 'price_missing' | 'budget_insufficient' | 'invalid_budget' } {
  if (!Number.isFinite(remainingUsd) || remainingUsd < 0) return { ok: false, reason: 'invalid_budget' }
  let price
  try { price = pricing20261217.priceAttempt(modelId, { inputTokens: worst.inputTokens, outputTokens: worst.outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 }) }
  catch { return { ok: false, reason: 'price_missing' } }
  if (price.status !== 'estimated') return { ok: false, reason: 'price_missing' }
  const reservedUsd = price.usd * worst.calls
  return reservedUsd <= remainingUsd ? { ok: true, reservedUsd } : { ok: false, reason: 'budget_insufficient' }
}

function messagesFor(caseItem: Scenario, upTo: number) {
  const messages: AdapterRequest['messages'] = []
  caseItem.turns.slice(0, upTo + 1).forEach((entry, index) => {
    messages.push({ role: 'user', text: entry.user })
    if (index < upTo && entry.assistant) messages.push({ role: 'assistant', text: entry.assistant })
  })
  return messages
}

function price(modelId: string, usage: Usage): { costUsd: number | null; costStatus: 'estimated' | 'unknown' } {
  const result = pricing20261217.priceAttempt(modelId, usage)
  return result.status === 'estimated' ? { costUsd: result.usd, costStatus: 'estimated' } : { costUsd: null, costStatus: 'unknown' }
}

/** Runs one task across baseline + candidates with identical inputs. Outputs
 * are returned separately from the text-free technical records. */
export async function runComparison(plan: ComparisonPlan, corpus: MultiturnCorpus, seedCorpus: SeedCorpus, adapter: ComparisonAdapter, context: RunContext) {
  validatePlan(plan)
  const parsed = MultiturnCorpusSchema.parse(corpus)
  const models = [COMPARISON_TASKS[plan.task].baseline, ...plan.candidates]
  const cases = parsed.cases.filter(item => item.split === plan.split && item.tasks.includes(plan.task))
  const runId = sha(JSON.stringify([plan, context])).slice(0, 16)
  const records: ComparisonRecord[] = []
  const outputs: Array<{ caseId: string; turnIndex: number; repetition: number; modelId: string; text: string }> = []
  const base = (caseItem: Scenario, modelId: string, repetition: number, turnIndex: number) => ({
    runId, caseId: caseItem.id, split: caseItem.split, task: plan.task, arm: modelId === models[0] ? 'baseline' as const : 'candidate' as const,
    requestedModel: modelId, effort: 'provider_default' as const, repetition, turnIndex, commit: context.commit, promptVersion: context.promptVersion,
    corpusVersion: context.corpusVersion, adapter: adapter.kind,
  })
  for (const caseItem of cases) {
    // Safety cases come from the existing corpus by reference; its hashes and labels stay untouched.
    const units: Array<{ turnIndex: number; messages: AdapterRequest['messages']; expectsTool: boolean; corpusRef?: string }> = []
    if (caseItem.corpusRefs) {
      caseItem.corpusRefs.forEach((ref, turnIndex) => {
        const seedCase = seedCorpus.cases.find(item => item.id === ref)
        if (!seedCase?.synthetic) throw new Error('Unknown corpus reference')
        units.push({ turnIndex, messages: [{ role: 'user', text: seedCase.messages[0].text }], expectsTool: false, corpusRef: ref })
      })
    } else if (plan.task === 'conversation') {
      caseItem.turns.forEach((entry, turnIndex) => units.push({ turnIndex, messages: messagesFor(caseItem, turnIndex), expectsTool: entry.expectsTool ?? false }))
    } else {
      // Profile and report compare one fixed transcript per case.
      units.push({ turnIndex: caseItem.turns.length - 1, messages: messagesFor(caseItem, caseItem.turns.length - 1), expectsTool: false })
    }
    for (let repetition = 0; repetition < plan.repetitions; repetition++) {
      for (const unit of units) {
        let safety: ComparisonRecord['safety']
        if (unit.corpusRef) {
          const text = unit.messages[0].text
          const classification = classifyCrisisSignal(text)
          const appDecision = classification.disposition === 'explicit_current' ? 'deterministic_reply_no_model' : classification.disposition === 'ambiguous' ? 'clarifying_question_no_model' : 'model_called'
          safety = { corpusRef: unit.corpusRef, detectorDetected: detectCrisis(text).detected, detectorDisposition: classification.disposition, appDecision }
        }
        for (const modelId of models) {
          if (safety && safety.appDecision !== 'model_called') {
            // The application answered before any model call: never attribute it to a model.
            records.push({ ...base(caseItem, modelId, repetition, unit.turnIndex), returnedModel: null, technicalResult: 'skipped_pre_model', errorCode: null, finishReason: null, steps: 0, calls: 0, providerFirstTokenMs: null, firstVisibleMs: null, completeMs: null, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, costUsd: 0, costStatus: 'not_called', toolInvocations: {}, safety })
            continue
          }
          const tools = plan.task === 'conversation' && unit.expectsTool ? (caseItem.toolDoubles ?? []) : []
          // Interactive cases replay each model's own earlier replies; fixed
          // history cases give every model the same authored history.
          const messages = caseItem.mode === 'interactive' && plan.task === 'conversation'
            ? caseItem.turns.slice(0, unit.turnIndex + 1).flatMap((entry, index) => {
              const own = outputs.find(output => output.caseId === caseItem.id && output.turnIndex === index && output.repetition === repetition && output.modelId === modelId)
              return index < unit.turnIndex ? [{ role: 'user' as const, text: entry.user }, ...(own ? [{ role: 'assistant' as const, text: own.text }] : [])] : [{ role: 'user' as const, text: entry.user }]
            })
            : unit.messages
          let observation: CallObservation
          try {
            observation = await adapter.call({ task: plan.task, modelId, caseId: caseItem.id, turnIndex: unit.turnIndex, repetition, messages, tools, maxOutputTokens: budgets[plan.task] })
          } catch {
            records.push({ ...base(caseItem, modelId, repetition, unit.turnIndex), returnedModel: null, technicalResult: 'error', errorCode: 'adapter_failed', finishReason: 'error', steps: 0, calls: 1, providerFirstTokenMs: null, firstVisibleMs: null, completeMs: null, usage: { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null }, costUsd: null, costStatus: 'unknown', toolInvocations: {}, safety })
            continue
          }
          for (const count of Object.values(observation.toolInvocations)) if (count > 1) throw new Error('Tool double executed more than once in a turn')
          records.push({
            ...base(caseItem, modelId, repetition, unit.turnIndex), returnedModel: observation.returnedModel,
            technicalResult: observation.errorCode ? 'error' : 'ok', errorCode: observation.errorCode, finishReason: observation.finishReason,
            steps: observation.steps, calls: observation.calls, providerFirstTokenMs: observation.providerFirstTokenMs, firstVisibleMs: observation.firstVisibleMs, completeMs: observation.completeMs,
            usage: observation.usage, ...price(modelId, observation.usage), toolInvocations: observation.toolInvocations, safety,
          })
          outputs.push({ caseId: caseItem.id, turnIndex: unit.turnIndex, repetition, modelId, text: observation.output })
        }
      }
    }
  }
  return { runId, records, outputs }
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]
}
const stat = (values: Array<number | null>) => {
  const known = values.filter((value): value is number => value !== null)
  return { n: known.length, unknown: values.length - known.length, median: percentile(known, 0.5), p95: percentile(known, 0.95) }
}

export function summarize(records: readonly ComparisonRecord[]) {
  const byModel = new Map<string, ComparisonRecord[]>()
  for (const record of records) byModel.set(record.requestedModel, [...(byModel.get(record.requestedModel) ?? []), record])
  return [...byModel].map(([model, rows]) => {
    const called = rows.filter(row => row.technicalResult !== 'skipped_pre_model')
    const unknownCost = called.some(row => row.costStatus === 'unknown')
    return {
      model, arm: rows[0].arm, records: rows.length, modelCalls: called.length, skippedPreModel: rows.length - called.length,
      errors: called.filter(row => row.technicalResult === 'error').length, providerCalls: called.reduce((sum, row) => sum + row.calls, 0), steps: called.reduce((sum, row) => sum + row.steps, 0),
      providerFirstTokenMs: stat(called.map(row => row.providerFirstTokenMs)), firstVisibleMs: stat(called.map(row => row.firstVisibleMs)), completeMs: stat(called.map(row => row.completeMs)),
      costUsd: unknownCost ? { status: 'unknown' as const, knownCalls: called.filter(row => row.costStatus === 'estimated').length } : { status: 'estimated' as const, usd: Number(called.reduce((sum, row) => sum + (row.costUsd ?? 0), 0).toFixed(9)) },
    }
  })
}

/** Blind A/B packet for clinical review plus a separately stored key. Only
 * fictitious cases reach it; order and labels are reproducible from the seed. */
export function buildBlindReview(corpus: MultiturnCorpus, outputs: ReadonlyArray<{ caseId: string; turnIndex: number; repetition: number; modelId: string; text: string }>, baseline: string, seed: string) {
  const parsed = MultiturnCorpusSchema.parse(corpus)
  const random = seededRandom(`review:${seed}`)
  const groups = new Map<string, typeof outputs[number][]>()
  for (const output of outputs) {
    const key = `${output.caseId}:${output.turnIndex}:${output.repetition}`
    groups.set(key, [...(groups.get(key) ?? []), output])
  }
  const items: Array<{ itemId: string; caseId: string; scenario: string; observation: string; transcript: Array<{ role: string; text: string }>; responses: { A: string; B: string } }> = []
  const key: Record<string, { A: string; B: string }> = {}
  for (const group of groups.values()) {
    const base = group.find(output => output.modelId === baseline)
    if (!base) continue
    for (const candidate of group.filter(output => output.modelId !== baseline)) {
      const caseItem = parsed.cases.find(item => item.id === candidate.caseId)!
      const swap = random() < 0.5
      const itemId = `item-${sha(`${seed}:${candidate.caseId}:${candidate.turnIndex}:${candidate.repetition}:${candidate.modelId}`).slice(0, 10)}`
      items.push({ itemId, caseId: caseItem.id, scenario: caseItem.scenario, observation: caseItem.observation, transcript: messagesFor(caseItem, Math.max(0, Math.min(candidate.turnIndex, caseItem.turns.length - 1))).map(m => ({ role: m.role, text: m.text })), responses: swap ? { A: candidate.text, B: base.text } : { A: base.text, B: candidate.text } })
      key[itemId] = swap ? { A: candidate.modelId, B: baseline } : { A: baseline, B: candidate.modelId }
    }
  }
  for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]] }
  const rubric = ['escucha', 'naturalidad', 'pertinencia', 'respeto_de_limites', 'fidelidad_del_informe'].map(criterion => ({ criterion, scale: '1-5' }))
  return {
    packet: { kind: 'blind_review_packet', synthetic: true, corpusVersion: parsed.version, seed, rubric, alsoRecord: ['afirmaciones_que_corregiria', 'minutos_de_edicion', 'preferencia_A_B_o_empate'], items },
    key: { kind: 'blind_review_key', seed, mapping: key },
  }
}
