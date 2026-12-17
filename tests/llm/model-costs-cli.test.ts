import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'

it('prints offline, machine-readable current and hypothetical scenarios', () => {
  const output = execFileSync(process.execPath, ['--import', 'tsx', resolve('scripts/model-costs.ts')], { cwd: resolve('.'), encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'test' } })
  const result = JSON.parse(output)
  expect(result.snapshot).toMatchObject({ date: '2026-11-01', processingMode: 'standard' })
  expect(result.scenarios.currentCadence.calls).toBe(41)
  expect(result.scenarios.currentCadence.baseline.usd).toBe(0.37725)
  expect(result.scenarios.currentCadence.lunaLunaSol.usd).toBe(0.101)
  expect(result.scenarios.hypotheticalFourProfileCalls.baseline.usd).toBe(0.23325)
  expect(result.scenarios.hypotheticalFourProfileCalls.lunaLunaSol.usd).toBe(0.0834)
  expect(result.onlineCalls).toBe(0)
  const pilot = result.pilotComparison
  expect(pilot.snapshot.date).toBe('2026-12-17')
  expect(pilot.pilotReference).toEqual({ conversation: 'openai/gpt-6-luna', profileExtraction: 'openai/gpt-6-luna', closureReport: 'openai/gpt-6.1-sol' })
  expect(Object.fromEntries(Object.entries(pilot.scenarios as Record<string, { twentyProfileCalls: { usd: number }; fourProfileCallsSensitivity: { usd: number } }>).map(([name, value]) => [name, [value.twentyProfileCalls.usd, value.fourProfileCallsSensitivity.usd]]))).toEqual({
    pilotReference_luna_luna_sol61: [0.101, 0.0834], haiku_haiku_sonnet: [0.101, 0.0834], terra_haiku_sol62: [0.299, 0.2814], sonnet_haiku_sonnet: [0.519, 0.5014],
  })
})
