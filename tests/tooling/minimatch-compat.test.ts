import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const temporary: string[] = []
const files = [
  ['dist/commonjs/index.js', '\n// Restore the callable CommonJS API expected by pinned ESLint plugins.\nmodule.exports = Object.assign(exports.minimatch, exports);\n'],
  ['dist/esm/index.js', '\n// Restore the default ESM export expected by ESLint legacy consumers.\nexport default minimatch;\n'],
] as const
const originalCall = "return _minimatch2['default'].makeRe(p);"
const adaptedCall = "return { test: function (value) { return (0, _minimatch2['default'])(value, p); } };"
const child = (code: string) => spawnSync(process.execPath, ['--max-old-space-size=128', '--input-type=module', '-e', code], { cwd: root, encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH, NODE_ENV: 'test' } })
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'serenia-minimatch-compat-'))
  temporary.push(directory)
  const target = join(directory, 'node_modules/minimatch')
  mkdirSync(join(directory, 'scripts'), { recursive: true })
  mkdirSync(target, { recursive: true })
  copyFileSync(join(root, 'scripts/restore-minimatch-legacy-api.mjs'), join(directory, 'scripts/restore-minimatch-legacy-api.mjs'))
  copyFileSync(join(root, 'node_modules/minimatch/package.json'), join(target, 'package.json'))
  const plugin = join(directory, 'node_modules/eslint-plugin-import')
  mkdirSync(join(plugin, 'lib/rules'), { recursive: true })
  copyFileSync(join(root, 'node_modules/eslint-plugin-import/package.json'), join(plugin, 'package.json'))
  const rule = join(plugin, 'lib/rules/no-internal-modules.js')
  const ruleSource = readFileSync(join(root, 'node_modules/eslint-plugin-import/lib/rules/no-internal-modules.js'), 'utf8').replaceAll(adaptedCall, originalCall)
  writeFileSync(rule, ruleSource)
  const pristine = new Map<string, string>()
  for (const [file, addition] of files) {
    const source = readFileSync(join(root, 'node_modules/minimatch', file), 'utf8')
    const original = source.endsWith(addition) ? source.slice(0, -addition.length) : source
    pristine.set(file, original)
    mkdirSync(dirname(join(target, file)), { recursive: true })
    writeFileSync(join(target, file), original)
  }
  const run = () => spawnSync(process.execPath, [join(directory, 'scripts/restore-minimatch-legacy-api.mjs')], { cwd: tmpdir(), encoding: 'utf8', timeout: 5000, env: { PATH: process.env.PATH, NODE_ENV: 'test' } })
  return { directory, target, pristine, run, rule, ruleSource }
}
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }) })

describe('fixed minimatch with legacy consumer exports', () => {
  it('keeps the real React ignore glob without disabling the rule for unmatched components', () => {
    const result = child(`import {createRequire} from 'node:module';const r=createRequire(import.meta.url);const{Linter}=r('eslint');const rule=r('eslint-plugin-react/lib/rules/jsx-pascal-case');const l=new Linter();const config=[{languageOptions:{ecmaVersion:2022,parserOptions:{ecmaFeatures:{jsx:true}}},plugins:{react:{rules:{'jsx-pascal-case':rule}}},rules:{'react/jsx-pascal-case':['error',{ignore:['App*']}]}}];console.log(JSON.stringify({ignored:l.verify('const el=<App_x />',config),enforced:l.verify('const el=<Other_x />',config).map(x=>x.ruleId)}));`)
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({ ignored: [], enforced: ['react/jsx-pascal-case'] })
  })
  it('preserves the accessibility helper glob matching for custom child components', () => {
    const result = child(`import {createRequire} from 'node:module';const r=createRequire(import.meta.url);const f=r('eslint-plugin-jsx-a11y/lib/util/mayContainChildComponent');const tree={children:[{type:'JSXElement',openingElement:{name:{type:'JSXIdentifier',name:'CustomInput'},attributes:[]},children:[]}]};console.log(JSON.stringify([f(tree,'Custom*'),f(tree,'Other*')]));`)
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual([true, false])
  })
  it('allows the real import rule to use allow and forbid glob patterns', () => {
    const result = child(`import {createRequire} from 'node:module';const r=createRequire(import.meta.url);const{Linter}=r('eslint');const rule=r('eslint-plugin-import/lib/rules/no-internal-modules');const l=new Linter();const config=options=>[{languageOptions:{ecmaVersion:2022,sourceType:'module'},plugins:{import:{rules:{'no-internal-modules':rule}}},rules:{'import/no-internal-modules':['error',options]}}];console.log(JSON.stringify({allowed:l.verify("import x from 'pkg/allowed/a'",config({forbid:['pkg/private/*']})).map(x=>x.ruleId),blocked:l.verify("import x from 'pkg/private/a'",config({forbid:['pkg/private/*']})).map(x=>x.ruleId),allowedFile:l.verify("import x from './scripts/restore-minimatch-legacy-api.mjs'",config({allow:['scripts/restore-*']})).map(x=>x.ruleId),blockedFile:l.verify("import x from './scripts/verify.mjs'",config({allow:['scripts/restore-*']})).map(x=>x.ruleId)}));`)
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({ allowed: [], blocked: ['import/no-internal-modules'], allowedFile: [], blockedFile: ['import/no-internal-modules'] })
  })
  it('supports callable CommonJS and default ESM while retaining modern named exports', () => {
    const result = child(`import mm,{minimatch,Minimatch} from 'minimatch';import{createRequire}from'node:module';const c=createRequire(import.meta.url)('minimatch');console.log(JSON.stringify([c('src/a.ts','src/*.ts'),mm('src/a.js','src/*.ts'),minimatch('src/a.ts','src/*.ts'),new Minimatch('src/*.ts').match('src/a.ts'),c.defaults({nocase:true})('FOO','foo')]));`)
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual([true, false, true, true, true])
  })
  it('retains the upstream expansion cap on the bounded amplification regression', () => {
    const result = child(`
      import { Minimatch } from 'minimatch'
      import assert from 'node:assert/strict'
      const expand = n => new Minimatch(Array(n).fill('**/../a/b').join('/'), {
        optimizationLevel: 2, braceExpandMax: 64
      })
      // The patched version rejects excess expansion instead of truncating it.
      for (const n of [7, 12]) {
        assert.throws(() => expand(n), { name: 'RangeError', message: /too many patterns/ })
      }
      console.log(JSON.stringify({ sets: expand(6).set.length }))
    `)
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({ sets: 64 })
  })
  it('adapts only the approved files and is idempotent from an unrelated cwd', () => {
    const f = fixture()
    expect(f.run().status).toBe(0)
    for (const [file, addition] of files) expect(readFileSync(join(f.target, file), 'utf8')).toBe(f.pristine.get(file) + addition)
    expect(readFileSync(f.rule, 'utf8')).toBe(f.ruleSource.replaceAll(originalCall, adaptedCall))
    expect(f.run().status).toBe(0)
    for (const [file, addition] of files) expect(readFileSync(join(f.target, file), 'utf8')).toBe(f.pristine.get(file) + addition)
    expect(readFileSync(f.rule, 'utf8')).toBe(f.ruleSource.replaceAll(originalCall, adaptedCall))
  })
  it('validates the second file before changing the first when content is unexpected', () => {
    const f = fixture()
    writeFileSync(join(f.target, files[1][0]), f.pristine.get(files[1][0]) + '\n// tampered\n')
    const result = f.run()
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('content mismatch')
    expect(readFileSync(join(f.target, files[0][0]), 'utf8')).toBe(f.pristine.get(files[0][0]))
  })
  it('validates the plugin rule before changing the minimatch files', () => {
    const f = fixture()
    writeFileSync(f.rule, f.ruleSource + '\n// tampered\n')
    expect(f.run().status).not.toBe(0)
    for (const [file] of files) expect(readFileSync(join(f.target, file), 'utf8')).toBe(f.pristine.get(file))
  })
  it('supports production-only installs without the development plugin', () => {
    const f = fixture()
    rmSync(join(f.directory, 'node_modules/eslint-plugin-import'), { recursive: true })
    expect(f.run().status).toBe(0)
    for (const [file, addition] of files) expect(readFileSync(join(f.target, file), 'utf8')).toBe(f.pristine.get(file) + addition)
    expect(f.run().status).toBe(0)
  })
  it('rejects a symlinked plugin when one is present', () => {
    const f = fixture()
    const plugin = join(f.directory, 'node_modules/eslint-plugin-import')
    rmSync(plugin, { recursive: true })
    symlinkSync(join(f.directory, 'missing-plugin'), plugin)
    expect(f.run().status).not.toBe(0)
    for (const [file] of files) expect(readFileSync(join(f.target, file), 'utf8')).toBe(f.pristine.get(file))
  })
  it('rejects an unexpected package version before changing its files', () => {
    const f = fixture()
    writeFileSync(join(f.target, 'package.json'), '{"version":"99.0.0"}')
    expect(f.run().status).not.toBe(0)
    for (const [file] of files) expect(readFileSync(join(f.target, file), 'utf8')).toBe(f.pristine.get(file))
  })
  it('rejects a symlink target even when its content matches the pristine file', () => {
    const f = fixture()
    const outside = join(f.directory, 'outside.js')
    writeFileSync(outside, f.pristine.get(files[0][0])!)
    rmSync(join(f.target, files[0][0]))
    symlinkSync(outside, join(f.target, files[0][0]))
    expect(f.run().status).not.toBe(0)
    expect(readFileSync(outside, 'utf8')).toBe(f.pristine.get(files[0][0]))
  })
})
