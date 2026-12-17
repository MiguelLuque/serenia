import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { buildBlindReview, COMPARISON_TASKS, MultiturnCorpusSchema, runComparison, simulatedAdapter, summarize, type ComparisonPlan } from '../lib/server/llm/comparison'
import { getPromptArtifact } from '../lib/server/llm/prompts/loader'
import type { LLMTask } from '../lib/shared/llm/task-policy'

const allowedKeys = ['DO_NOT_TRACK', 'NEXT_TELEMETRY_DISABLED', 'NODE_ENV', 'PATH', 'SERENIA_AI_COMPARISON_ENV_POLICY']
const usage = 'Usage: npm run ai:compare -- [--task conversation|profileExtraction|closureReport] [--candidate provider/model ...] [--split development|heldout_proposed] [--repetitions N] [--seed S] [--out DIR]. Simulation only; no online mode.'

async function main() {
  const effectiveKeys = Object.keys(process.env).filter(key => key !== '__CF_USER_TEXT_ENCODING').sort()
  if (process.env.SERENIA_AI_COMPARISON_ENV_POLICY !== 'simulated-v1' || JSON.stringify(effectiveKeys) !== JSON.stringify(allowedKeys)) throw Error('Invalid comparison environment policy')
  // Any network attempt fails loudly; the simulated adapter never needs one.
  globalThis.fetch = (() => { throw Error('Network is disabled in simulated comparison') }) as typeof fetch
  const { values } = parseArgs({ options: {
    task: { type: 'string', default: 'conversation' }, candidate: { type: 'string', multiple: true }, split: { type: 'string', default: 'development' },
    repetitions: { type: 'string', default: '1' }, seed: { type: 'string', default: 'serenia-20261217' }, out: { type: 'string' }, online: { type: 'boolean' },
  }, strict: true })
  if (values.online) throw Error('Online comparison is not enabled in this delivery')
  const task = values.task as LLMTask
  if (!(task in COMPARISON_TASKS)) throw Error('Invalid task')
  if (values.split !== 'development' && values.split !== 'heldout_proposed') throw Error('Invalid split')
  const plan: ComparisonPlan = { task, candidates: values.candidate ?? [...COMPARISON_TASKS[task].candidates], split: values.split, repetitions: Number(values.repetitions), seed: values.seed! }
  const corpusText = readFileSync('tests/fixtures/ai-comparison-multiturn.json', 'utf8')
  const corpus = MultiturnCorpusSchema.parse(JSON.parse(corpusText))
  const seedCorpus = JSON.parse(readFileSync('tests/fixtures/ai-evaluation.json', 'utf8'))
  const gitOptions = { env: { PATH: process.env.PATH, NODE_ENV: 'test' as const }, encoding: 'utf8' as const }
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], gitOptions).trim()
  // Profile extraction keeps its prompt in code; the file hash identifies it.
  const promptVersion = task === 'profileExtraction'
    ? `lib/server/profile/extractor.ts#${createHash('sha256').update(readFileSync('lib/server/profile/extractor.ts')).digest('hex').slice(0, 12)}`
    : (prompt => `${prompt.path}@${prompt.version}#${prompt.bodySha256.slice(0, 12)}`)(getPromptArtifact(task === 'closureReport' ? 'docs/agents/prompts/clinical-report.pilot.md' : 'docs/agents/prompts/session-therapist.pilot.md'))
  const context = { commit, promptVersion, corpusVersion: corpus.version, seedCorpusVersion: seedCorpus.version }
  const { runId, records, outputs } = await runComparison(plan, corpus, seedCorpus, simulatedAdapter(plan.seed), context)
  const review = buildBlindReview(corpus, outputs, COMPARISON_TASKS[task].baseline, plan.seed)
  const out = resolve(values.out ?? `.cache/ai-comparison/${task}-${plan.split}-${plan.seed}`)
  mkdirSync(resolve(out, 'review-key'), { recursive: true })
  writeFileSync(resolve(out, 'records.json'), JSON.stringify(records, null, 2) + '\n')
  writeFileSync(resolve(out, 'review-packet.json'), JSON.stringify(review.packet, null, 2) + '\n')
  writeFileSync(resolve(out, 'review-key', 'review-key.json'), JSON.stringify(review.key, null, 2) + '\n')
  const summary = {
    mode: 'simulated', onlineCalls: 0, runId, environment: { policy: 'simulated-v1', effectiveKeys, nodeOptionsInherited: 'NODE_OPTIONS' in process.env, fetch: 'blocked' }, plan, context, corpusFileSha256: createHash('sha256').update(corpusText).digest('hex'),
    caveat: 'Simulated adapter: identical synthetic latency/token distribution for every model. Exercises the harness and cost arithmetic only; not a quality, latency or clinical result.',
    models: summarize(records), files: { records: 'records.json', reviewPacket: 'review-packet.json', reviewKey: 'review-key/review-key.json' }, out,
  }
  writeFileSync(resolve(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  console.log(JSON.stringify(summary, null, 2))
}
main().catch((error: Error) => { console.error(`${usage}\nComparison failed: ${error.message}`); process.exitCode = 1 })
