import { describe, it, expect } from 'vitest'
import {
  renderClinicianNotesBlock,
  renderPatientContextBlock,
  renderPatientContextBlockWithMeta,
  computeRiskOpeningNotice,
  renderIntakeBlock,
  renderProtocolPhaseSection,
} from '@/lib/server/patient-context/render'
import type { PatientContext, PatientIntake } from '@/lib/server/patient-context/builder'
import { derivePatientRiskState } from '@/lib/server/risk-rules'
import { detectCrisis } from '@/lib/shared/chat/crisis-detector'

// ── Fixtures ─────────────────────────────────────────────────────────────────

function daysAgo(n: number, base = '2026-04-22T12:00:00Z'): string {
  return new Date(new Date(base).getTime() - n * 24 * 60 * 60 * 1000).toISOString()
}

const baseRisk = {
  suicidality: 'none' as const,
  self_harm: 'none' as const,
  heteroaggression: 'none' as const,
  substance_use_acute: null,
  notes: '',
}

/** Minimal valid PatientContext for tier A */
function makeTierACtx(overrides: Partial<PatientContext> = {}): PatientContext {
  return {
    tier: 'tierA',
    isFirstSession: false,
    patient: { displayName: 'Ana López', age: 30 },
    intake: null,
    validated: {
      id: 'assessment-tierA-fixture',
      reviewedAt: daysAgo(10),
      observedAt: daysAgo(10),
      summary: {
        chief_complaint: 'Ansiedad persistente con pensamientos intrusivos.',
        presenting_issues: ['insomnio', 'dificultad de concentración'],
        areas_for_exploration: ['dinámica familiar', 'relaciones laborales'],
        risk_assessment: baseRisk,
        questionnaires: [],
      },
      ageInDays: 10,
    },
    tierBDraft: null,
    recentQuestionnaires: [],
    openRiskEvents: [],
    previousSession: { closedAt: daysAgo(7), closureReason: null, daysAgo: 7 },
    pendingTasks: [],
    sessionNumber: 3,
    riskState: 'none',
    protocolPhase: 3,
    protocolCompleted: false,
    ...overrides,
  }
}

function makeTierBCtx(overrides: Partial<PatientContext> = {}): PatientContext {
  return {
    tier: 'tierB',
    isFirstSession: false,
    patient: { displayName: 'Luis Martín', age: 25 },
    intake: null,
    validated: null,
    tierBDraft: {
      closedAt: daysAgo(5),
      summary: {
        chief_complaint: 'Estrés laboral y dificultades de pareja.',
        presenting_issues: ['irritabilidad', 'cansancio'],
        questionnaires: [],
      },
    },
    recentQuestionnaires: [],
    openRiskEvents: [],
    previousSession: { closedAt: daysAgo(5), closureReason: null, daysAgo: 5 },
    pendingTasks: [],
    sessionNumber: 2,
    riskState: 'none',
    protocolPhase: 2,
    protocolCompleted: false,
    ...overrides,
  }
}

function makeHistoricCtx(overrides: Partial<PatientContext> = {}): PatientContext {
  return {
    tier: 'historic',
    isFirstSession: false,
    patient: { displayName: 'Pedro Ruiz', age: 45 },
    intake: null,
    validated: {
      id: 'assessment-historic-fixture',
      reviewedAt: daysAgo(120),
      observedAt: daysAgo(120),
      summary: {
        chief_complaint: 'Depresión recurrente.',
        presenting_issues: ['ánimo bajo', 'aislamiento social'],
        areas_for_exploration: ['relaciones familiares'],
        risk_assessment: baseRisk,
        questionnaires: [],
      },
      ageInDays: 120,
    },
    tierBDraft: null,
    recentQuestionnaires: [],
    openRiskEvents: [],
    previousSession: { closedAt: daysAgo(14), closureReason: null, daysAgo: 14 },
    pendingTasks: [],
    sessionNumber: 5,
    riskState: 'none',
    protocolPhase: 5,
    protocolCompleted: false,
    ...overrides,
  }
}

function makeNoneCtx(overrides: Partial<PatientContext> = {}): PatientContext {
  return {
    tier: 'none',
    isFirstSession: true,
    patient: { displayName: null, age: null },
    intake: null,
    validated: null,
    tierBDraft: null,
    recentQuestionnaires: [],
    openRiskEvents: [],
    previousSession: null,
    pendingTasks: [],
    sessionNumber: 1,
    riskState: 'none',
    protocolPhase: 1,
    protocolCompleted: false,
    ...overrides,
  }
}

// ── Test 1: Tier A, riskState='none' ─────────────────────────────────────────

describe('renderPatientContextBlock — Tier A', () => {
  it('includes chief_complaint, presenting_issues, patient name, and session info', () => {
    const ctx = makeTierACtx()
    const block = renderPatientContextBlock(ctx)

    expect(block).toContain('Ansiedad persistente con pensamientos intrusivos.')
    expect(block).toContain('insomnio')
    expect(block).toContain('dificultad de concentración')
    expect(block).toContain('Ana López')
    expect(block).toContain('Sesión nº 3')
    expect(block).toContain('han pasado 7 días desde la anterior')
    expect(block).toContain('material de sesión de hace 10 días')
    expect(block).toContain('Riesgo clínico registrado')
    expect(block).toContain('---')
  })

  it('includes pending tasks section when tasks present', () => {
    const ctx = makeTierACtx({
      pendingTasks: [
        { id: '1', descripcion: 'Practicar respiración', estado: 'pendiente', acordadaEn: daysAgo(3) },
      ],
    })
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('Acuerdos abiertos de sesiones anteriores')
    expect(block).toContain('Practicar respiración')
  })

  it('omits previous session days when previousSession is null', () => {
    const ctx = makeTierACtx({ previousSession: null })
    const block = renderPatientContextBlock(ctx)
    expect(block).not.toContain('han pasado')
  })

  it('omits age when age is null', () => {
    const ctx = makeTierACtx({ patient: { displayName: 'Ana López', age: null } })
    const block = renderPatientContextBlock(ctx)
    expect(block).not.toContain(' años')
    expect(block).toContain('Ana López')
  })

  it('uses "el paciente" when displayName is null', () => {
    const ctx = makeTierACtx({ patient: { displayName: null, age: 30 } })
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('Paciente: el paciente')
  })

  it('does NOT include hard-excluded fields', () => {
    const block = renderPatientContextBlock(makeTierACtx())
    expect(block).not.toContain('preliminary_impression')
    expect(block).not.toContain('recommended_actions_for_clinician')
    expect(block).not.toContain('mood_affect')
    expect(block).not.toContain('cognitive_patterns')
    expect(block).not.toContain('patient_facing_summary')
    expect(block).not.toContain('proposed_tasks')
  })

  it('computeRiskOpeningNotice returns null when riskState is none', () => {
    const ctx = makeTierACtx()
    expect(computeRiskOpeningNotice(ctx)).toBeNull()
  })

  it('includes instructions section', () => {
    const block = renderPatientContextBlock(makeTierACtx())
    expect(block).toContain('Instrucciones para esta sesión:')
    expect(block).toContain('PRIMER mensaje está prohibido')
    expect(block).toContain('revisa UNA tarea pendiente')
  })

  it('skips areas_for_exploration section when empty', () => {
    const ctx = makeTierACtx()
    ctx.validated!.summary.areas_for_exploration = []
    const block = renderPatientContextBlock(ctx)
    expect(block).not.toContain('Áreas a explorar pendientes')
  })

  it('renders areas_for_exploration when present', () => {
    const block = renderPatientContextBlock(makeTierACtx())
    expect(block).toContain('Áreas a explorar pendientes')
    expect(block).toContain('dinámica familiar')
  })
})

// ── Test 2: Tier B — no excluded fields ──────────────────────────────────────

describe('renderPatientContextBlock — Tier B', () => {
  it('renders Tier B header and session info', () => {
    const block = renderPatientContextBlock(makeTierBCtx())
    expect(block).toContain('[CONTEXTO DEL PACIENTE — sesión anterior sin revisión clínica todavía]')
    expect(block).toContain('Luis Martín')
    expect(block).toContain('Sesión nº 2')
    expect(block).toContain('Estrés laboral')
  })

  it('does NOT include hard-excluded fields even if smuggled into summary context', () => {
    // We pass a ctx where no smuggled fields are possible (they're not in the Pick),
    // but we verify the rendered block does not contain those strings at all.
    // This test catches accidental hardcoding of forbidden field NAMES in the
    // template string, but NOT a Pick<> regression — see the smuggle test below.
    const ctx = makeTierBCtx()
    const block = renderPatientContextBlock(ctx)
    expect(block).not.toContain('preliminary_impression')
    expect(block).not.toContain('recommended_actions_for_clinician')
    expect(block).not.toContain('mood_affect')
    expect(block).not.toContain('cognitive_patterns')
    expect(block).not.toContain('patient_facing_summary')
    expect(block).not.toContain('proposed_tasks')
  })

  it('Tier B: even if chief_complaint contains a forbidden field NAME as literal text, no pick-leak happens', () => {
    // The builder's Pick<> is what prevents forbidden fields from reaching
    // render. This test documents that assumption: when the forbidden field
    // NAMES appear as legitimate user content inside chief_complaint, they
    // DO surface in the rendered block (as content, not as leaked fields).
    // If a future refactor removes the Pick<> on tierBDraft.summary, forbidden
    // fields would start leaking silently and the `.not.toContain` tests
    // above would not catch it — only the Pick<> guards that. This test locks
    // the architectural invariant in place.
    const ctx = makeTierBCtx({
      tierBDraft: {
        closedAt: daysAgo(5),
        summary: {
          chief_complaint:
            'Preocupaciones generales (el paciente mencionó preliminary_impression como duda) sobre recommended_actions_for_clinician',
          presenting_issues: ['irritabilidad'],
          questionnaires: [],
        },
      },
    })
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('preliminary_impression')
    expect(block).toContain('recommended_actions_for_clinician')
  })

  it('includes Tier B instructions', () => {
    const block = renderPatientContextBlock(makeTierBCtx())
    expect(block).toContain('NO está revisado por un clínico')
    expect(block).toContain('Instrucciones para esta sesión:')
  })

  it('includes presenting issues inline when present', () => {
    const block = renderPatientContextBlock(makeTierBCtx())
    expect(block).toContain('irritabilidad')
    expect(block).toContain('cansancio')
  })

  it('omits presenting issues when empty', () => {
    const ctx = makeTierBCtx()
    ctx.tierBDraft!.summary.presenting_issues = []
    const block = renderPatientContextBlock(ctx)
    expect(block).not.toContain('Temas presentes')
  })

  it('ends with ---', () => {
    const block = renderPatientContextBlock(makeTierBCtx())
    expect(block.trimEnd()).toMatch(/---$/)
  })
})

// ── Test 3: historic tier ─────────────────────────────────────────────────────

describe('renderPatientContextBlock — historic tier', () => {
  it('header contains "CONTEXTO HISTÓRICO" and "puede estar desactualizado"', () => {
    const block = renderPatientContextBlock(makeHistoricCtx())
    expect(block).toContain('CONTEXTO HISTÓRICO')
    expect(block).toContain('puede estar desactualizado')
  })

  it('includes extra instruction "Pregunta antes de asumir"', () => {
    const block = renderPatientContextBlock(makeHistoricCtx())
    expect(block).toContain('Pregunta antes de asumir')
  })

  it('OMITS "Acuerdos abiertos" when ALL pendingTasks predate validated.reviewedAt', () => {
    const reviewedAt = daysAgo(120)
    const ctx = makeHistoricCtx({
      validated: {
        id: 'assessment-historic-all-predate',
        reviewedAt,
        observedAt: reviewedAt,
        summary: {
          chief_complaint: 'Depresión recurrente.',
          presenting_issues: ['ánimo bajo'],
          areas_for_exploration: [],
          risk_assessment: baseRisk,
          questionnaires: [],
        },
        ageInDays: 120,
      },
      pendingTasks: [
        // Both predate reviewedAt (which is daysAgo(120)), so use daysAgo(150) and daysAgo(200)
        { id: '1', descripcion: 'Tarea antigua 1', estado: 'pendiente', acordadaEn: daysAgo(150) },
        { id: '2', descripcion: 'Tarea antigua 2', estado: 'parcial', acordadaEn: daysAgo(200) },
      ],
    })
    const block = renderPatientContextBlock(ctx)
    expect(block).not.toContain('Acuerdos abiertos')
  })

  it('INCLUDES "Acuerdos abiertos" when at least one pendingTask postdates validated.reviewedAt', () => {
    const reviewedAt = daysAgo(120)
    const ctx = makeHistoricCtx({
      validated: {
        id: 'assessment-historic-mixed',
        reviewedAt,
        observedAt: reviewedAt,
        summary: {
          chief_complaint: 'Depresión recurrente.',
          presenting_issues: ['ánimo bajo'],
          areas_for_exploration: [],
          risk_assessment: baseRisk,
          questionnaires: [],
        },
        ageInDays: 120,
      },
      pendingTasks: [
        // One predates, one postdates
        { id: '1', descripcion: 'Tarea antigua', estado: 'pendiente', acordadaEn: daysAgo(150) },
        { id: '2', descripcion: 'Tarea reciente', estado: 'parcial', acordadaEn: daysAgo(30) },
      ],
    })
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('Acuerdos abiertos')
    expect(block).toContain('Tarea reciente')
  })

  it('does NOT contain "[CONTEXTO DEL PACIENTE — última" substring', () => {
    const block = renderPatientContextBlock(makeHistoricCtx())
    expect(block).not.toContain('[CONTEXTO DEL PACIENTE — última')
  })
})

// ── Test 4: first session (tier='none', tierBDraft=null) ──────────────────────

describe('renderPatientContextBlock — first session', () => {
  it('recognizes a returning patient without an assessment instead of restarting intake', () => {
    const block = renderPatientContextBlock(makeNoneCtx({
      isFirstSession: false,
      sessionNumber: 2,
      previousSession: { closedAt: daysAgo(7), closureReason: 'inactivity', daysAgo: 7 },
    }))

    expect(block).not.toContain('primera sesión')
    expect(block).not.toContain('ni sesiones anteriores registradas')
    expect(block).toContain('Sesión nº 2')
    expect(block).toContain('sin resumen clínico disponible')
    expect(block).toContain('No presupongas que se completó el trabajo anterior')
  })

  it('contains first session header and intake disclaimer', () => {
    const block = renderPatientContextBlock(makeNoneCtx())
    expect(block).toContain('[CONTEXTO DEL PACIENTE — primera sesión]')
    expect(block).toContain('postura de intake habitual')
    expect(block).toContain('No hay evaluación clínica previa')
  })

  it('does NOT contain "[CONTEXTO DEL PACIENTE — última" substring', () => {
    const block = renderPatientContextBlock(makeNoneCtx())
    expect(block).not.toContain('[CONTEXTO DEL PACIENTE — última')
  })

  it('ends with ---', () => {
    const block = renderPatientContextBlock(makeNoneCtx())
    expect(block.trimEnd()).toMatch(/---$/)
  })
})

// ── Test 5: Truncation ────────────────────────────────────────────────────────

describe('renderPatientContextBlock — truncation', () => {
  it('budgets inherited metadata and optional hints without cutting fixed correction rules', () => {
    const ctx = makeTierACtx({
      patient: { displayName: 'N'.repeat(3000), age: 30 },
      recentQuestionnaires: [{ code: 'PHQ9', score: 12, band: 'B'.repeat(3000), scoredAt: daysAgo(1), deltaVsPrevious: null }],
    })
    const { block } = renderPatientContextBlockWithMeta(ctx, { retakeHint: 'H'.repeat(3000) })

    expect(block.length).toBeLessThanOrEqual(2500)
    expect(block).toContain('Ideación suicida: none — autolesión: none')
    expect(block).toContain('- Si el paciente contradice el snapshot, valida primero ("tienes razón, gracias por aclararlo"), no justifiques la fuente, y sigue por donde él lleva.')
    expect(block).toContain('- No re-explores en profundidad lo ya mapeado en el snapshot.')
    expect(block.trimEnd()).toMatch(/---$/)
  })

  it.each(['tierA', 'historic'] as const)('preserves correction rules and recorded risk with five maximum-length agreements (%s)', (tier) => {
    const ctx = tier === 'historic' ? makeHistoricCtx() : makeTierACtx()
    ctx.pendingTasks = Array.from({ length: 5 }, (_, i) => ({
      id: `maximum-task-${i}`,
      descripcion: `Acuerdo ${i} ${'T'.repeat(490)}`,
      estado: 'pendiente',
      acordadaEn: daysAgo(1),
    }))
    ctx.validated!.summary.risk_assessment = { ...baseRisk, suicidality: 'passive', self_harm: 'historic' }

    const { block, truncatedSections } = renderPatientContextBlockWithMeta(ctx)

    expect(block.length).toBeLessThanOrEqual(2500)
    expect(block).toContain('Ideación suicida: passive — autolesión: historic')
    expect(block).toContain('- Si el paciente contradice el snapshot, valida primero ("tienes razón, gracias por aclararlo"), no justifiques la fuente, y sigue por donde él lleva.')
    expect(block).toContain('- No re-explores en profundidad lo ya mapeado en el snapshot.')
    expect(block.trimEnd()).toMatch(/---$/)
    expect(truncatedSections).toContain('pending_tasks_capped')
  })

  it('block.length <= 2500 when content is huge; cascade steps 1+2 both fire (areas + presenting dropped); chief_complaint, risk_assessment and instructions survive', () => {
    // 400-char chief_complaint (will be capped to 300, then to 150 if step 3 fires)
    const hugeCc = 'X'.repeat(400)
    // 10 large presenting_issues items (130 chars each — truncated to 120)
    const hugePresenting = Array.from({ length: 10 }, (_, i) => `Síntoma ${i}: ${'A'.repeat(120)}`)
    // 10 large areas_for_exploration items
    const hugeAreas = Array.from({ length: 10 }, (_, i) => `Área ${i}: ${'B'.repeat(120)}`)
    // Large pending-tasks section (not dropped by cascade) to force step 2 to fire.
    // Without tasks eating budget, step 1 alone already gets the block under 2500
    // and step 2 would never execute — masking a regression where step 1 is broken.
    const heavyTasks = Array.from({ length: 5 }, (_, i) => ({
      id: `t-${i}`,
      descripcion: `Tarea pesada número ${i}: ${'T'.repeat(90)}`,
      estado: 'pendiente' as const,
      acordadaEn: daysAgo(i + 1),
    }))

    const ctx = makeTierACtx({
      validated: {
        id: 'assessment-truncation',
        reviewedAt: daysAgo(10),
        observedAt: daysAgo(10),
        summary: {
          chief_complaint: hugeCc,
          presenting_issues: hugePresenting,
          areas_for_exploration: hugeAreas,
          risk_assessment: {
            suicidality: 'passive',
            self_harm: 'historic',
            heteroaggression: 'none',
            substance_use_acute: null,
            notes: '',
          },
          questionnaires: [],
        },
        ageInDays: 10,
      },
      pendingTasks: heavyTasks,
    })

    const block = renderPatientContextBlock(ctx)

    // Length constraint
    expect(block.length).toBeLessThanOrEqual(2500)

    // Cascade step 1 fired: areas_for_exploration section dropped
    expect(block).not.toContain('Áreas a explorar pendientes:')
    // Cascade step 2 fired: presenting_issues section also dropped
    expect(block).not.toContain('Síntomas presentes:')

    // chief_complaint survives (at least the first 150 chars) — never dropped
    expect(block).toContain(hugeCc.slice(0, 149))

    // risk_assessment still present
    expect(block).toContain('Riesgo clínico registrado')
    expect(block).toContain('passive')
    expect(block).toContain('historic')

    // Instructions still present
    expect(block).toContain('Instrucciones para esta sesión:')
  })
})

// ── Test 6: Pending tasks cap ─────────────────────────────────────────────────

describe('renderPatientContextBlock — pending tasks cap', () => {
  it('caps at 5 items and shows overflow count', () => {
    const tasks = Array.from({ length: 8 }, (_, i) => ({
      id: `task-${i}`,
      descripcion: `Tarea número ${i + 1}`,
      estado: 'pendiente' as const,
      acordadaEn: daysAgo(i + 1),
    }))
    const ctx = makeTierACtx({ pendingTasks: tasks })
    const block = renderPatientContextBlock(ctx)

    // First 5 tasks should appear
    expect(block).toContain('Tarea número 1')
    expect(block).toContain('Tarea número 5')
    // Task 6, 7, 8 should NOT appear by name
    expect(block).not.toContain('Tarea número 6')
    expect(block).not.toContain('Tarea número 7')
    expect(block).not.toContain('Tarea número 8')
    // Overflow indicator
    expect(block).toContain('+3 acuerdos más')
  })
})

// ── Test 7: Questionnaire delta rendering ─────────────────────────────────────

describe('renderPatientContextBlock — questionnaire delta', () => {
  it('renders +2 delta correctly', () => {
    const ctx = makeTierACtx({
      recentQuestionnaires: [
        { code: 'PHQ9', score: 12, band: 'moderate', scoredAt: daysAgo(2), deltaVsPrevious: 2 },
      ],
    })
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('PHQ-9')
    expect(block).toContain('+2')
    expect(block).toContain('antes')
  })

  it('renders -3 delta correctly', () => {
    const ctx = makeTierACtx({
      recentQuestionnaires: [
        { code: 'GAD7', score: 7, band: 'mild', scoredAt: daysAgo(3), deltaVsPrevious: -3 },
      ],
    })
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('GAD-7')
    expect(block).toContain('-3')
    expect(block).toContain('antes')
  })

  it('renders 0 delta correctly', () => {
    const ctx = makeTierACtx({
      recentQuestionnaires: [
        { code: 'CSSRS', score: 2, band: 'low_risk', scoredAt: daysAgo(1), deltaVsPrevious: 0 },
      ],
    })
    const block = renderPatientContextBlock(ctx)
    // Match the exact rendered shape of the 0-delta questionnaire line:
    //   - C-SSRS: 2 (low_risk) el <date> — antes 0
    // The bare char '0' is too loose (appears in dates, ages, session nº).
    expect(block).toContain('- C-SSRS: 2 (low_risk) el ')
    expect(block).toContain(' — antes 0')
  })

  it('omits " — antes ..." when deltaVsPrevious is null', () => {
    const ctx = makeTierACtx({
      recentQuestionnaires: [
        { code: 'PHQ9', score: 10, band: 'moderate', scoredAt: daysAgo(5), deltaVsPrevious: null },
      ],
    })
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('PHQ-9')
    // "antes" should NOT appear in the questionnaire line
    expect(block).not.toContain('— antes')
  })
})

// ── Test 8: computeRiskOpeningNotice ──────────────────────────────────────────

describe('computeRiskOpeningNotice', () => {
  it('returns null when riskState is none', () => {
    const ctx = makeTierACtx({ riskState: 'none' })
    expect(computeRiskOpeningNotice(ctx)).toBeNull()
  })

  it('returns exact acute notice string ending with block separator', () => {
    const ctx = makeTierACtx({ riskState: 'acute' })
    expect(computeRiskOpeningNotice(ctx)).toBe(
      '[AVISO DE CONTINUIDAD — RIESGO AGUDO] Protocolo de crisis inmediato: valida sin alarmismo, ofrece Línea 024 textualmente, si hay señales de riesgo inmediato insiste en el 112 y sigue disponible, sin cerrar la sesión. No inicies otras líneas de conversación hasta asegurar la continuidad de riesgo.\n\n---\n\n',
    )
  })

  it('returns exact active notice string ending with block separator', () => {
    const ctx = makeTierACtx({ riskState: 'active' })
    expect(computeRiskOpeningNotice(ctx)).toBe(
      '[AVISO DE CONTINUIDAD — RIESGO ACTIVO] Abre con un check-in cálido y específico sobre cómo está hoy respecto a la ideación reportada. Si el paciente abre con afecto positivo claro, haz el check-in en UNA frase breve y devuélvele el espacio inmediatamente. Ten la Línea 024 lista.\n\n---\n\n',
    )
  })

  it('returns exact watch notice string ending with block separator', () => {
    const ctx = makeTierACtx({ riskState: 'watch' })
    expect(computeRiskOpeningNotice(ctx)).toBe(
      '[AVISO DE CONTINUIDAD — VIGILANCIA] Hay información de seguridad registrada que puede requerir aclaración contextual. Considérala sin dar por hecho su origen, sujeto, momento ni grado de confirmación. Abre normalmente y mantén atención a señales actuales o nuevas; valora una comprobación proporcionada ante antecedentes o preocupaciones actuales pertinentes. No impongas ni descartes una comprobación de seguridad solo por el afecto expresado.\n\n---\n\n',
    )
  })

  it('does not invent an earlier session when watch comes from a current lexical signal', () => {
    const now = new Date('2026-10-27T10:00:00Z')
    const crisis = detectCrisis('Quiero cortarme el pelo')
    expect(crisis.detected).toBe(true)
    // The event is hand-constructed to represent SQL's mapping. This test does
    // not execute the detector → SQL → builder → prompt chain.
    const riskState = derivePatientRiskState({
      lastValidatedAssessment: null,
      openRiskEvents: [{ severity: 'high', createdAt: now.toISOString() }],
      previousSession: null,
      now,
    })
    const notice = computeRiskOpeningNotice(makeNoneCtx({ riskState }))!
    expect(riskState).toBe('watch')
    expect(notice).not.toMatch(/sesi[oó]n\s*\/\s*informe anterior|señales leves/i)
    expect(notice).toContain('mantén atención')
    expect(notice).toContain('mantén atención a señales actuales o nuevas')
  })

  it('allows a proportionate safety check for relevant history or current concerns without relying on affect alone', () => {
    const notice = computeRiskOpeningNotice(makeNoneCtx({ riskState: 'watch' }))!
    expect(notice).toContain('Hay información de seguridad registrada que puede requerir aclaración contextual')
    expect(notice).toContain('ante antecedentes o preocupaciones actuales pertinentes')
    expect(notice).toContain('comprobación proporcionada')
    expect(notice).toContain('sin dar por hecho su origen, sujeto, momento ni grado de confirmación')
    expect(notice).toContain('No impongas ni descartes una comprobación de seguridad solo por el afecto expresado')
    expect(notice).not.toContain('si el paciente abre con afecto positivo, no fuerces')
  })

  it('all non-none notices end with the project separator so adjacent blocks do not glue', () => {
    // Prevents regressions like riskOpeningNotice + crisisNotice rendering on the
    // same line because the risk string forgot the "\n\n---\n\n" terminator that
    // every other notice in app/api/chat/route.ts appends.
    const states = ['watch', 'active', 'acute'] as const
    for (const state of states) {
      const notice = computeRiskOpeningNotice(makeTierACtx({ riskState: state }))!
      expect(notice.endsWith('\n\n---\n\n')).toBe(true)
    }
  })
})

// ── Additional edge cases ─────────────────────────────────────────────────────

describe('renderPatientContextBlock — additional edge cases', () => {
  it('formats date as DD/MM/YYYY', () => {
    const ctx = makeTierACtx({
      pendingTasks: [
        { id: '1', descripcion: 'Tarea', estado: 'pendiente', acordadaEn: '2026-01-15T10:00:00Z' },
      ],
    })
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('15/01/2026')
  })

  it('risk_assessment renders raw enum values', () => {
    const ctx = makeTierACtx({
      validated: {
        id: 'assessment-risk-enums',
        reviewedAt: daysAgo(10),
        observedAt: daysAgo(10),
        summary: {
          chief_complaint: 'Test',
          presenting_issues: [],
          areas_for_exploration: [],
          risk_assessment: {
            suicidality: 'passive',
            self_harm: 'current',
            heteroaggression: 'none',
            substance_use_acute: null,
            notes: '',
          },
          questionnaires: [],
        },
        ageInDays: 10,
      },
    })
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('Ideación suicida: passive')
    expect(block).toContain('autolesión: current')
  })

  it('chief_complaint capped at 300 chars for tier A', () => {
    const longCc = 'A'.repeat(400)
    const ctx = makeTierACtx({
      validated: {
        id: 'assessment-cc-cap',
        reviewedAt: daysAgo(10),
        observedAt: daysAgo(10),
        summary: {
          chief_complaint: longCc,
          presenting_issues: [],
          areas_for_exploration: [],
          risk_assessment: baseRisk,
          questionnaires: [],
        },
        ageInDays: 10,
      },
    })
    const block = renderPatientContextBlock(ctx)
    // Should contain 299 A's + ellipsis, not 400 A's
    expect(block).toContain('A'.repeat(299) + '…')
    expect(block).not.toContain('A'.repeat(300))
  })

  it('presenting_issues capped at 120 chars each, max 6 items', () => {
    const items = Array.from({ length: 10 }, (_, i) => `Item ${i}: ${'X'.repeat(130)}`)
    const ctx = makeTierACtx({
      validated: {
        id: 'assessment-pi-cap',
        reviewedAt: daysAgo(10),
        observedAt: daysAgo(10),
        summary: {
          chief_complaint: 'Test',
          presenting_issues: items,
          areas_for_exploration: [],
          risk_assessment: baseRisk,
          questionnaires: [],
        },
        ageInDays: 10,
      },
    })
    const block = renderPatientContextBlock(ctx)
    // Should not include item 7 through 10
    expect(block).not.toContain('Item 6:')
    expect(block).not.toContain('Item 7:')
    // First item should be truncated
    expect(block).toContain('…')
  })
})

// ── renderPatientContextBlockWithMeta — truncatedSections reporting ──────────

describe('renderPatientContextBlockWithMeta — truncatedSections', () => {
  it('returns empty truncatedSections when block fits under 2500 chars', () => {
    const { block, truncatedSections } = renderPatientContextBlockWithMeta(makeTierACtx())
    expect(block.length).toBeLessThanOrEqual(2500)
    expect(truncatedSections).toEqual([])
  })

  it('returns empty truncatedSections for tier=none (first session)', () => {
    const { truncatedSections } = renderPatientContextBlockWithMeta(makeNoneCtx())
    expect(truncatedSections).toEqual([])
  })

  it('returns empty truncatedSections for tierB blocks (never truncate)', () => {
    const { truncatedSections } = renderPatientContextBlockWithMeta(makeTierBCtx())
    expect(truncatedSections).toEqual([])
  })

  it('returns [areas_for_exploration] when only step 1 fires', () => {
    // Just enough areas_for_exploration to push over 2500 but trimming areas alone brings it under.
    // Base tierA fixture is ~small; we inflate areas_for_exploration only.
    const hugeAreas = Array.from({ length: 6 }, (_, i) => `Área ${i}: ${'B'.repeat(120)}`)
    const ctx = makeTierACtx({
      validated: {
        id: 'trunc-step1',
        reviewedAt: daysAgo(10),
        observedAt: daysAgo(10),
        summary: {
          chief_complaint: 'Motivo breve para que solo areas inflen el bloque.',
          presenting_issues: ['uno'],
          areas_for_exploration: hugeAreas,
          // Additional padding so dropping areas alone gets us under 2500 — but
          // keeping areas overflows. We use a moderately long chief_complaint
          // and a few presenting issues but not enough to trip step 2.
          risk_assessment: baseRisk,
          questionnaires: [],
        },
        ageInDays: 10,
      },
    })

    // Extra padding in presenting_issues to reliably breach 2500 when areas stays.
    ctx.validated!.summary.presenting_issues = Array.from({ length: 6 }, (_, i) => `Síntoma ${i}: ${'A'.repeat(100)}`)

    const { block, truncatedSections } = renderPatientContextBlockWithMeta(ctx)
    expect(block.length).toBeLessThanOrEqual(2500)
    expect(truncatedSections).toEqual(['areas_for_exploration'])
    // Sanity: areas dropped but presenting_issues survived
    expect(block).not.toContain('Áreas a explorar pendientes:')
    expect(block).toContain('Síntomas presentes:')
  })

  it('returns [areas_for_exploration, presenting_issues] when steps 1+2 fire', () => {
    // Inflate both presenting_issues and areas_for_exploration, plus heavy tasks.
    // Based on the existing "huge" truncation test — we know steps 1+2 fire there.
    const hugeCc = 'X'.repeat(400)
    const hugePresenting = Array.from({ length: 10 }, (_, i) => `Síntoma ${i}: ${'A'.repeat(120)}`)
    const hugeAreas = Array.from({ length: 10 }, (_, i) => `Área ${i}: ${'B'.repeat(120)}`)
    const heavyTasks = Array.from({ length: 5 }, (_, i) => ({
      id: `t-${i}`,
      descripcion: `Tarea pesada número ${i}: ${'T'.repeat(90)}`,
      estado: 'pendiente' as const,
      acordadaEn: daysAgo(i + 1),
    }))

    const ctx = makeTierACtx({
      validated: {
        id: 'trunc-step12',
        reviewedAt: daysAgo(10),
        observedAt: daysAgo(10),
        summary: {
          chief_complaint: hugeCc,
          presenting_issues: hugePresenting,
          areas_for_exploration: hugeAreas,
          risk_assessment: {
            suicidality: 'passive',
            self_harm: 'historic',
            heteroaggression: 'none',
            substance_use_acute: null,
            notes: '',
          },
          questionnaires: [],
        },
        ageInDays: 10,
      },
      pendingTasks: heavyTasks,
    })

    const { block, truncatedSections } = renderPatientContextBlockWithMeta(ctx)
    expect(block.length).toBeLessThanOrEqual(2500)
    expect(truncatedSections).toEqual(['areas_for_exploration', 'presenting_issues'])
  })

  it('reports lower-priority task reduction after capping the complaint and preserves fixed sections', () => {
    // Tasks and questionnaires leave too little room after dropping areas +
    // presenting, so the complaint is capped and task descriptions share the
    // remaining data budget. Risk and correction instructions stay complete.
    const hugeCc = 'C'.repeat(800)
    const hugePresenting = Array.from({ length: 10 }, (_, i) => `Síntoma ${i}: ${'A'.repeat(120)}`)
    const hugeAreas = Array.from({ length: 10 }, (_, i) => `Área ${i}: ${'B'.repeat(120)}`)

    // Lots of heavy tasks — 10 tasks (5 rendered + "+5 acuerdos más") with long descriptions.
    const heavyTasks = Array.from({ length: 10 }, (_, i) => ({
      id: `t-${i}`,
      descripcion: `Tarea ${i}: ${'T'.repeat(200)}`,
      estado: 'pendiente' as const,
      acordadaEn: daysAgo(i + 1),
    }))

    // Many questionnaires (rendered inline, not truncated by cascade) to pressure step 3.
    const heavyQuestionnaires = [
      { code: 'PHQ9' as const, score: 12, band: 'moderate', scoredAt: daysAgo(1), deltaVsPrevious: 2 },
      { code: 'GAD7' as const, score: 8, band: 'mild', scoredAt: daysAgo(2), deltaVsPrevious: -1 },
      { code: 'CSSRS' as const, score: 1, band: 'low_risk', scoredAt: daysAgo(3), deltaVsPrevious: 0 },
    ]

    const ctx = makeTierACtx({
      validated: {
        id: 'trunc-step3',
        reviewedAt: daysAgo(10),
        observedAt: daysAgo(10),
        summary: {
          chief_complaint: hugeCc,
          presenting_issues: hugePresenting,
          areas_for_exploration: hugeAreas,
          risk_assessment: {
            suicidality: 'passive',
            self_harm: 'historic',
            heteroaggression: 'none',
            substance_use_acute: null,
            notes: '',
          },
          questionnaires: [],
        },
        ageInDays: 10,
      },
      pendingTasks: heavyTasks,
      recentQuestionnaires: heavyQuestionnaires,
    })

    const { block, truncatedSections } = renderPatientContextBlockWithMeta(ctx)
    expect(block.length).toBeLessThanOrEqual(2500)
    expect(truncatedSections).toEqual([
      'areas_for_exploration',
      'presenting_issues',
      'chief_complaint_capped',
      'pending_tasks_capped',
    ])
    // chief_complaint was capped to 150 (149 C's + '…')
    expect(block).toContain('C'.repeat(149) + '…')
    // Full 400 C's would mean the 300-cap ran; step 3 replaces with 150-cap.
    expect(block).not.toContain('C'.repeat(200))
    expect(block).toContain('Ideación suicida: passive — autolesión: historic')
    expect(block).toContain('- No re-explores en profundidad lo ya mapeado en el snapshot.')
  })
})

// ── renderPatientContextBlockWithMeta — retakeHint placement ────────────────

describe('renderPatientContextBlockWithMeta — retakeHint option', () => {
  it('injects the hint as a bullet INSIDE "Instrucciones para esta sesión" for tier A', () => {
    const hint = 'el PHQ-9 del paciente era severo y tiene más de una semana; considera proponerlo de nuevo.'
    const { block } = renderPatientContextBlockWithMeta(makeTierACtx(), { retakeHint: hint })

    // The hint must appear — and it must appear BEFORE the final "\n\n---" terminator,
    // meaning it lives inside the Instructions section, not below the separator.
    const hintIndex = block.indexOf(hint)
    const instructionsIndex = block.indexOf('Instrucciones para esta sesión:')
    const finalSeparatorIndex = block.lastIndexOf('\n\n---')

    expect(hintIndex).toBeGreaterThan(instructionsIndex)
    expect(hintIndex).toBeLessThan(finalSeparatorIndex)
    expect(block).toContain(`- ${hint}`)
  })

  it('injects the hint inside Instructions for historic tier', () => {
    const hint = 'combo PHQ-9+GAD-7 pendiente'
    const ctx = makeTierACtx({
      validated: {
        id: 'historic-fix',
        reviewedAt: daysAgo(120),
        observedAt: daysAgo(120),
        summary: {
          chief_complaint: 'Motivo histórico.',
          presenting_issues: ['a'],
          areas_for_exploration: ['b'],
          risk_assessment: baseRisk,
          questionnaires: [],
        },
        ageInDays: 120,
      },
      tier: 'historic',
    })
    const { block } = renderPatientContextBlockWithMeta(ctx, { retakeHint: hint })

    expect(block).toContain(`- ${hint}`)
    expect(block.indexOf(hint)).toBeLessThan(block.lastIndexOf('\n\n---'))
  })

  it('injects the hint inside Instructions for tier B', () => {
    const hint = 'GAD-7 moderado hace más de 2 semanas'
    const { block } = renderPatientContextBlockWithMeta(makeTierBCtx(), { retakeHint: hint })

    expect(block).toContain(`- ${hint}`)
    expect(block.indexOf(hint)).toBeLessThan(block.lastIndexOf('\n\n---'))
  })

  it('produces byte-identical output when retakeHint is null, undefined, or missing', () => {
    const ctx = makeTierACtx()
    const noOpts = renderPatientContextBlockWithMeta(ctx).block
    const undef = renderPatientContextBlockWithMeta(ctx, { retakeHint: undefined }).block
    const nully = renderPatientContextBlockWithMeta(ctx, { retakeHint: null }).block

    expect(undef).toBe(noOpts)
    expect(nully).toBe(noOpts)
  })

  it('silently ignores retakeHint for tier=none (no Instructions section to host it)', () => {
    const hint = 'PHQ-9 severo'
    const { block } = renderPatientContextBlockWithMeta(makeNoneCtx(), { retakeHint: hint })

    expect(block).not.toContain(hint)
    expect(block).toContain('postura de intake habitual')
  })
})

// ── Plan 8 T3.4 — renderIntakeBlock ──────────────────────────────────────────

describe('renderIntakeBlock', () => {
  const NOW = new Date('2026-04-22T12:00:00Z')

  function makeIntake(overrides: Partial<PatientIntake> = {}): PatientIntake {
    return {
      informalName: 'Lu',
      pronouns: 'ella',
      birthDate: '1995-04-22',
      reasonForConsulting: 'Ansiedad sostenida desde hace 3 meses.',
      ...overrides,
    }
  }

  it('returns "" when intake is null (paciente sin onboarding completado)', () => {
    expect(renderIntakeBlock(null, NOW)).toBe('')
  })

  it('renders the header [INTAKE INICIAL DEL PACIENTE]', () => {
    const out = renderIntakeBlock(makeIntake(), NOW)
    expect(out).toContain('[INTAKE INICIAL DEL PACIENTE]')
  })

  it('maps pronouns "el" → "él"', () => {
    const out = renderIntakeBlock(makeIntake({ pronouns: 'el' }), NOW)
    expect(out).toContain('Pronombres: él')
  })

  it('maps pronouns "ella" → "ella"', () => {
    const out = renderIntakeBlock(makeIntake({ pronouns: 'ella' }), NOW)
    expect(out).toContain('Pronombres: ella')
  })

  it('maps pronouns "elle" → "elle"', () => {
    const out = renderIntakeBlock(makeIntake({ pronouns: 'elle' }), NOW)
    expect(out).toContain('Pronombres: elle')
  })

  it('maps pronouns "prefer_not_say" → "prefiere no decirlo"', () => {
    const out = renderIntakeBlock(makeIntake({ pronouns: 'prefer_not_say' }), NOW)
    expect(out).toContain('Pronombres: prefiere no decirlo')
  })

  it('omits the pronouns line when pronouns is null', () => {
    const out = renderIntakeBlock(makeIntake({ pronouns: null }), NOW)
    expect(out).not.toContain('Pronombres')
  })

  it('renders age computed from birthDate (not the raw date)', () => {
    // Born 1995-04-22, NOW = 2026-04-22 → exactly 31
    const out = renderIntakeBlock(makeIntake({ birthDate: '1995-04-22' }), NOW)
    expect(out).toContain('Edad: 31')
    // Should NOT contain the raw ISO date
    expect(out).not.toContain('1995-04-22')
  })

  it('omits the age line when birthDate is null', () => {
    const out = renderIntakeBlock(makeIntake({ birthDate: null }), NOW)
    expect(out).not.toContain('Edad:')
  })

  it('omits the motivo line when reasonForConsulting is null', () => {
    const out = renderIntakeBlock(makeIntake({ reasonForConsulting: null }), NOW)
    expect(out).not.toContain('Motivo de consulta:')
  })

  it('renders informalName, pronouns, age, and motivo together for a complete intake', () => {
    const out = renderIntakeBlock(
      makeIntake({
        informalName: 'Marta',
        pronouns: 'ella',
        birthDate: '2000-04-22',
        reasonForConsulting: 'Estrés laboral.',
      }),
      NOW,
    )
    expect(out).toContain('Nombre informal: Marta')
    expect(out).toContain('Pronombres: ella')
    expect(out).toContain('Edad: 26')
    expect(out).toContain('Motivo de consulta: Estrés laboral.')
  })

  it('ends with the project separator so adjacent blocks do not glue', () => {
    const out = renderIntakeBlock(makeIntake(), NOW)
    expect(out.endsWith('---\n')).toBe(true)
  })
})

// ── Plan 8 T5.2-bis — renderProtocolPhaseSection ─────────────────────────────

describe('renderProtocolPhaseSection', () => {
  it('returns the phase-1 block when completed=false and phase=1', () => {
    const out = renderProtocolPhaseSection(1, false)
    expect(out).toContain('[PROTOCOLO Y FASE ACTUAL — Sesión 1')
    expect(out).toContain('Evaluación')
  })

  it('returns the phase-4 block when completed=false and phase=4', () => {
    const out = renderProtocolPhaseSection(4, false)
    expect(out).toContain('[PROTOCOLO Y FASE ACTUAL — Sesión 4')
    expect(out).toContain('autobús')
  })

  it('returns the phase-8 block when completed=false and phase=8', () => {
    const out = renderProtocolPhaseSection(8, false)
    expect(out).toContain('[PROTOCOLO Y FASE ACTUAL — Sesión 8')
    expect(out).toContain('recaídas')
  })

  it('returns the maintenance block when completed=true regardless of phase', () => {
    const out = renderProtocolPhaseSection(8, true)
    expect(out).toContain('[CONTINUIDAD TRAS OCHO SESIONES CERRADAS — MANTENIMIENTO]')
    expect(out).toContain('NO reinicies el protocolo')
    // The phase-8 block should NOT appear in the maintenance output
    expect(out).not.toContain('[PROTOCOLO Y FASE ACTUAL — Sesión 8')
  })
})


describe('reviewed risk uncertainty survives continuity', () => {
  it('preserves no-evaluation notes and the other risk domains', () => {
    const ctx = makeTierACtx()
    ctx.validated!.summary.risk_assessment = {
      suicidality: 'none', self_harm: 'none', heteroaggression: 'plan', substance_use_acute: 'confirmed',
      notes: 'Ideación y autolesión no exploradas. La amenaza referida corresponde al paciente hoy.',
    }
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('Ideación y autolesión no exploradas')
    expect(block).toContain('La amenaza referida corresponde al paciente hoy')
    expect(block).toContain('Heteroagresión: plan')
    expect(block).toContain('Sustancias: confirmed')
  })
  it('reserves reviewed risk notes even when agreements and other context exhaust the budget', () => {
    const ctx = makeTierACtx()
    ctx.validated!.summary.risk_assessment.notes = 'No se exploró ideación; none no acredita negación.'
    ctx.pendingTasks = Array.from({ length: 5 }, (_, i) => ({ id: String(i), descripcion: 'T'.repeat(500), estado: 'pendiente', acordadaEn: daysAgo(3) }))
    ctx.validated!.summary.chief_complaint = 'C'.repeat(1000)
    const block = renderPatientContextBlock(ctx)
    expect(block.length).toBeLessThanOrEqual(2500)
    expect(block).toContain('No se exploró ideación; none no acredita negación.')
  })
})


describe('observation provenance under the context budget', () => {
  it('keeps post-observation agreements when an old report is signed later', () => {
    const ctx = makeHistoricCtx()
    ctx.validated!.reviewedAt = daysAgo(0)
    ctx.pendingTasks = [{ id: 'after-observation', descripcion: 'Acuerdo posterior al material observado', estado: 'pendiente', acordadaEn: daysAgo(30) }]
    const block = renderPatientContextBlock(ctx)
    expect(block).toContain('material de sesión de hace 120 días')
    expect(block).toContain('Acuerdo posterior al material observado')
  })
  it('marks truncated source notes and preserves uncertainty and all domains within 2500 characters', () => {
    const ctx = makeTierACtx()
    ctx.patient.displayName = 'N'.repeat(100)
    ctx.validated!.summary.chief_complaint = 'C'.repeat(300)
    ctx.validated!.summary.risk_assessment = { ...baseRisk, suicidality: 'active', self_harm: 'historic', heteroaggression: 'plan', substance_use_acute: 'suspected', notes: 'No explorado. '.repeat(100) }
    ctx.pendingTasks = Array.from({ length: 5 }, (_, i) => ({ id: String(i), descripcion: 'T'.repeat(500), estado: 'pendiente', acordadaEn: daysAgo(3) }))
    const block = renderPatientContextBlock(ctx)
    expect(block.length).toBeLessThanOrEqual(2500)
    expect(block).toContain('Notas truncadas; consultar el informe')
    expect(block).toContain('none no distingue negación de falta de evaluación')
    expect(block).toContain('Heteroagresión: plan')
    expect(block).toContain('Sustancias: suspected')
  })
})

describe('returning patients — identity, rhythm and clinician notes', () => {
  const intake: PatientIntake = { informalName: 'Nico', pronouns: 'el', birthDate: null, reasonForConsulting: null }

  it.each([['tierA', makeTierACtx], ['tierB', makeTierBCtx]] as const)('keeps the informal name and pronouns in %s', (_tier, make) => {
    const block = renderPatientContextBlock(make({ intake }))
    expect(block).toContain('Paciente: Nico')
    expect(block).toContain('Pronombres: él.')
  })

  it('asks about a missed week only past ten days and never in maintenance', () => {
    const previous = (days: number) => ({ closedAt: daysAgo(days), closureReason: null, daysAgo: days })
    expect(renderPatientContextBlock(makeTierACtx({ previousSession: previous(10) }))).not.toContain('retomad la sesión')
    expect(renderPatientContextBlock(makeTierACtx({ previousSession: previous(11) }))).toContain('retomad la sesión que tocaba')
    expect(renderPatientContextBlock(makeTierACtx({ previousSession: previous(40), protocolCompleted: true }))).not.toContain('retomad la sesión')
  })

  it('passes recent reviewed notes with a confidentiality rule, and nothing from older or unreviewed reports', () => {
    const withNotes = (ctx: PatientContext): PatientContext => ({ ...ctx, validated: ctx.validated && { ...ctx.validated, clinicalNotes: `Trabajar el sueño. ${'x'.repeat(2000)}` } })
    const block = renderClinicianNotesBlock(withNotes(makeTierACtx()))
    expect(block).toContain('Trabajar el sueño.')
    expect(block).toContain('no reveles diagnósticos')
    expect(block.length).toBeLessThan(1700)
    expect(renderClinicianNotesBlock(makeTierACtx())).toBe('')
    expect(renderClinicianNotesBlock(withNotes(makeHistoricCtx()))).toBe('')
    expect(renderClinicianNotesBlock(makeTierBCtx())).toBe('')
  })
})
