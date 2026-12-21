import { describe, it, expect, beforeEach } from 'vitest'
import { loadPromptFromMarkdown, getPromptArtifact, __clearPromptCache } from '@/lib/server/llm/prompts/loader'
import { getSessionTherapistPrompt } from '@/lib/server/llm/prompts/index'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

beforeEach(() => {
  __clearPromptCache()
})

describe('loadPromptFromMarkdown', () => {
  it('strips YAML frontmatter and returns non-empty body', () => {
    const body = loadPromptFromMarkdown('docs/agents/prompts/session-therapist.md')
    expect(body).not.toMatch(/^---/)
    expect(body.length).toBeGreaterThan(0)
    expect(body).toContain('Serenia')
  })

  it('caches the result — second call returns referentially equal string', () => {
    const first = loadPromptFromMarkdown('docs/agents/prompts/session-therapist.md')
    const second = loadPromptFromMarkdown('docs/agents/prompts/session-therapist.md')
    expect(first).toBe(second)
  })

  it('returns a fresh value after clearing the cache', () => {
    const first = loadPromptFromMarkdown('docs/agents/prompts/session-therapist.md')
    __clearPromptCache()
    const second = loadPromptFromMarkdown('docs/agents/prompts/session-therapist.md')
    // Same content, but the cache was cleared so it re-read the file
    expect(first).toEqual(second)
  })

  it('rejects unsupported files before reading them, including a clinical draft', () => {
    for (const path of ['tests/llm/fixtures/sample-prompt.md', '../outside.md', 'docs/agents/prompts/clinical-report.draft-v2.md']) {
      expect(() => loadPromptFromMarkdown(path)).toThrow('Unsupported prompt path')
    }
  })

  it.each(['session-therapist', 'clinical-report'])('preserves the loaded %s clinical body', (name) => {
    const path = `docs/agents/prompts/${name}.md`
    const raw = readFileSync(path, 'utf8')
    const expected = raw.replace(/^---\n[\s\S]*?\n---\n/, '').trim()
    expect(createHash('sha256').update(loadPromptFromMarkdown(path)).digest('hex'))
      .toBe(createHash('sha256').update(expected).digest('hex'))
    expect(getPromptArtifact(path)).toMatchObject({ version: '1.3.0', path, sourceSha256: createHash('sha256').update(raw).digest('hex'), bodySha256: createHash('sha256').update(expected).digest('hex') })
    expect(Object.isFrozen(getPromptArtifact(path))).toBe(true)
  })
})

describe('getSessionTherapistPrompt', () => {
  it('returns a string containing "Serenia"', () => {
    const prompt = getSessionTherapistPrompt()
    expect(prompt).toContain('Serenia')
  })

  it('does not start with --- (frontmatter removed)', () => {
    const prompt = getSessionTherapistPrompt()
    expect(prompt).not.toMatch(/^---/)
  })

  it('returns a non-empty string', () => {
    const prompt = getSessionTherapistPrompt()
    expect(typeof prompt).toBe('string')
    expect(prompt.length).toBeGreaterThan(0)
  })
})

describe('prompt and tool alignment', () => {
  it.each([
    'docs/agents/prompts/session-therapist.md',
    'docs/agents/prompts/session-therapist.pilot.md',
  ])('%s never instructs a tool the chat route does not register', path => {
    const body = loadPromptFromMarkdown(path)
    const mentioned = new Set([...body.matchAll(/`([a-z]+(?:_[a-z]+)+)\(?/g)].map(match => match[1]).filter(name => /^(?:propose|confirm|close)_/.test(name)))
    expect([...mentioned].sort()).toEqual(['confirm_close_session', 'propose_close_session', 'propose_questionnaire'])
  })
})

describe("Pablo's signed instructions (ADR-024) reach the prompts in use", () => {
  it.each([
    'docs/agents/prompts/session-therapist.md',
    'docs/agents/prompts/session-therapist.pilot.md',
  ])('%s carries the frame, the limits and the rejection wording', path => {
    const body = loadPromptFromMarkdown(path)
    for (const text of ['sentido de agencia', 'Lo que queda fuera de tu competencia', 'síntomas psicóticos', 'volveremos aquí con el tiempo', 'el psicólogo que supervisa', '**016**', 'femenino por defecto', 'te entiendo perfectamente']) expect(body).toContain(text)
    // Wording Pablo rejected, and files the model cannot open.
    expect(body).not.toContain('está bien que ahora no veas opciones')
    expect(body).not.toMatch(/protocols\/[a-z-]+\.md/)
    // No promised contact or alert.
    expect(body).not.toMatch(/te contactará|revise hoy mismo/)
  })

  it.each([
    'docs/agents/prompts/clinical-report.md',
    'docs/agents/prompts/clinical-report.pilot.md',
  ])('%s keeps the diagnostic orientation away from the patient and recalls the agreed task', path => {
    const body = loadPromptFromMarkdown(path)
    for (const text of ['`diagnostic_impression`', '`protocol_coverage`', '`techniques_applied`', 'no los ve nunca el paciente', 'fuera de la competencia de Serenia']) expect(body).toContain(text)
    expect(body).toMatch(/Rec(?:uerda|ordar) la tarea/)
  })
})
