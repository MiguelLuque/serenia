import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Builtins only. The comparison CHILD receives a positive environment list, so
// provider keys, proxies, NODE_OPTIONS or tracing settings of the parent shell
// never reach it. Simulation is the only mode in this delivery.
/** @returns {NodeJS.ProcessEnv} */
export function comparisonEnvironment(source) {
  return {
    PATH: source.PATH,
    NODE_ENV: 'test',
    NEXT_TELEMETRY_DISABLED: '1',
    DO_NOT_TRACK: '1',
    SERENIA_AI_COMPARISON_ENV_POLICY: 'simulated-v1',
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const result = spawnSync(process.execPath, ['--conditions=react-server', '--import', 'tsx', resolve(root, 'scripts/compare-models.ts'), ...process.argv.slice(2)], {
    cwd: root, env: comparisonEnvironment(process.env), stdio: 'inherit',
  })
  if (result.error || result.signal) console.error('Comparison child failed to complete')
  process.exitCode = result.status ?? 1
}
