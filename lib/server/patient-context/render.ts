import 'server-only'
import type { PatientContext, PatientIntake } from '@/lib/server/patient-context/builder'
import { computeAge } from '@/lib/shared/age'
import {
  renderProtocolPhaseBlock,
  renderProtocolMaintenanceBlock,
  type ProtocolPhase,
} from '@/lib/shared/protocol/render-phase'

// ── Date formatting ──────────────────────────────────────────────────────────

/** Convert ISO date string (YYYY-MM-DD or ISO datetime) to DD/MM/YYYY */
function formatDate(iso: string): string {
  const datePart = iso.split('T')[0] ?? iso
  const [year, month, day] = datePart.split('-')
  return `${day}/${month}/${year}`
}

// ── Questionnaire helpers ────────────────────────────────────────────────────

import { QUESTIONNAIRE_REGISTRY, listCodes } from '@/lib/shared/questionnaires/registry'

/**
 * Short, instrument-style labels (e.g. "PHQ-9", "GAD-7", "BDI-II", "C-SSRS")
 * used en el bloque de contexto del paciente inline. Plan 8 Fase 1: derivado
 * del campo `shortLabel` del registry (fuente única). La derivación regex
 * anterior fallaba para códigos no triviales como `BDI2`→`BDI-II` o
 * `CSSRS`→`C-SSRS`, así que se sustituye por el lookup directo.
 */
const CODE_LABELS: Record<string, string> = Object.fromEntries(
  listCodes().map((c) => [c, QUESTIONNAIRE_REGISTRY[c].shortLabel]),
)

function formatDelta(delta: number): string {
  if (delta > 0) return `+${delta}`
  return String(delta)
}

function renderQuestionnaires(
  recentQuestionnaires: PatientContext['recentQuestionnaires'],
): string {
  if (recentQuestionnaires.length === 0) return ''

  const lines = recentQuestionnaires.map((q) => {
    const label = CODE_LABELS[q.code] ?? q.code
    const date = formatDate(q.scoredAt)
    const base = `- ${label}: ${q.score} (${q.band}) el ${date}`
    if (q.deltaVsPrevious !== null) {
      return `${base} — antes ${formatDelta(q.deltaVsPrevious)}`
    }
    return base
  })

  return `Cuestionarios recientes:\n${lines.join('\n')}`
}

// ── Text truncation helpers ──────────────────────────────────────────────────

function truncate(text: string, maxLen: number): string {
  if (maxLen <= 0) return ''
  if (text.length <= maxLen) return text
  return text.slice(0, maxLen - 1) + '…'
}

function renderList(items: string[], maxLen: number, maxItems: number): string[] {
  return items.slice(0, maxItems).map((item) => truncate(item, maxLen))
}

// ── Patient header ───────────────────────────────────────────────────────────

const PRONOUN_LABELS: Record<NonNullable<PatientIntake['pronouns']>, string> = {
  el: 'él',
  ella: 'ella',
  elle: 'elle',
  prefer_not_say: 'prefiere no decirlo',
}

function renderPatientLine(
  ctx: PatientContext,
): string {
  // The intake block only travels in the first session. Without the informal
  // name and the pronouns here, later sessions fell back to the account name
  // and to a generic feminine that Pablo ruled out.
  const name = truncate(ctx.intake?.informalName.trim() || ctx.patient.displayName || 'el paciente', 100)
  const pronounsPart = ctx.intake?.pronouns ? ` Pronombres: ${PRONOUN_LABELS[ctx.intake.pronouns]}.` : ''
  const agePart = ctx.patient.age !== null ? `, ${ctx.patient.age} años` : ''
  const sessionPart = `Sesión nº ${ctx.sessionNumber}`
  const daysPart =
    ctx.previousSession !== null
      ? ` (han pasado ${ctx.previousSession.daysAgo} días desde la anterior)`
      : ''

  return `Paciente: ${name}${agePart}.${pronounsPart} ${sessionPart}${daysPart}.${missedWeekLine(ctx)}`
}

/**
 * Pablo's protocol is weekly (ADR-024 §8). A gap of more than ten days leaves
 * room for an ordinary change of day before treating the week as missed. The
 * phase does not advance on its own, so the pending session is resumed.
 */
const MISSED_WEEK_DAYS = 10

function missedWeekLine(ctx: PatientContext): string {
  if (ctx.protocolCompleted || ctx.previousSession === null || ctx.previousSession.daysAgo <= MISSED_WEEK_DAYS) return ''
  return '\nEl ritmo previsto es semanal y ha pasado más tiempo: después de saludar, pregunta con interés y sin juzgar qué ha pasado estas semanas, valida la respuesta y retomad la sesión que tocaba.'
}

// ── Pending tasks ────────────────────────────────────────────────────────────

function renderPendingTasks(
  tasks: PatientContext['pendingTasks'],
  descriptionLimit = Infinity,
  shownLimit = 5,
): string {
  if (tasks.length === 0) return ''

  const shown = tasks.slice(0, shownLimit)
  const overflow = tasks.length - shown.length

  const lines = shown.map(
    (t) => `- "${truncate(t.descripcion, descriptionLimit)}" (${t.estado}, acordada el ${formatDate(t.acordadaEn)})`,
  )
  if (overflow > 0) {
    lines.push(`- +${overflow} acuerdos más`)
  }

  return `Acuerdos abiertos de sesiones anteriores:\n${lines.join('\n')}`
}

/** Keep complete task lines and dates; shorten their data before fixed rules. */
function renderPendingTasksWithinBudget(
  tasks: PatientContext['pendingTasks'],
  budget: number,
): string {
  for (let shown = Math.min(5, tasks.length); shown > 0; shown -= 1) {
    const minimum = renderPendingTasks(tasks, 1, shown)
    if (minimum.length > budget) continue
    const descriptionLimit = 1 + Math.floor((budget - minimum.length) / shown)
    return renderPendingTasks(tasks, descriptionLimit, shown)
  }
  return ''
}

// ── Risk assessment ──────────────────────────────────────────────────────────

function renderRiskAssessment(
  risk: NonNullable<PatientContext['validated']>['summary']['risk_assessment'],
): string {
  const notes = truncate(risk.notes, 500)
  return [
    'Riesgo clínico registrado (fuente: informe revisado; conservar sus límites):',
    `- Ideación suicida: ${risk.suicidality} — autolesión: ${risk.self_harm}`,
    `- Heteroagresión: ${risk.heteroaggression} — Sustancias: ${risk.substance_use_acute ?? 'no evaluadas'}`,
    '- none no distingue negación de falta de evaluación; no certifica ausencia.',
    ...(notes ? [`Notas del informe: ${notes}`] : []),
    ...(notes !== risk.notes ? ['Notas truncadas; consultar el informe antes de concluir.'] : []),
  ].join('\n')
}

// ── Tier A / historic instructions ──────────────────────────────────────────

const TIER_A_INSTRUCTIONS = `Instrucciones para esta sesión:
- Esto es un contexto heredado; no presumas continuidad en tu primer mensaje.
- En tu PRIMER mensaje está prohibido citar contenido concreto del snapshot (tareas, síntomas, puntuaciones, nombres). Abre con una invitación abierta.
- Cuando te haya contado cómo viene (segundo o tercer mensaje), revisa UNA tarea pendiente, si consta alguna aquí, antes del foco: cómo fue, qué notó, qué le costó. Sin juzgar: si no la hizo, interésate por qué se interpuso. Si trae algo urgente o prefiere otra cosa, eso va primero.
- Si el paciente contradice el snapshot, valida primero ("tienes razón, gracias por aclararlo"), no justifiques la fuente, y sigue por donde él lleva.
- No cites al clínico, no cites diagnósticos ni hipótesis clínicas, no repitas datos privados como muestra de memoria.
- No re-explores en profundidad lo ya mapeado en el snapshot.`

const HISTORIC_EXTRA_INSTRUCTION =
  '- Trata este snapshot como referencia de hace meses; el paciente probablemente ha cambiado. Pregunta antes de asumir.'

// ── Tier B instructions ──────────────────────────────────────────────────────

const TIER_B_INSTRUCTIONS = `Instrucciones para esta sesión:
- Este resumen NO está revisado por un clínico. Úsalo solo para no empezar completamente en frío. No cites hipótesis clínicas ni diagnósticos — no hay ninguno validado.
- Mismas reglas de apertura que con contexto validado: primer mensaje sin referencias concretas; en el segundo o tercero, pregunta cómo fue lo que acordasteis, sin nombrar una tarea que no conste y sin juzgar; valida si el paciente contradice.`

// ── Block assembly helpers ────────────────────────────────────────────────────

type AssembleResult = { block: string; truncatedSections: string[] }

function appendHintBullet(instructions: string, hint: string | null | undefined): string {
  if (!hint) return instructions
  return `${instructions}\n- ${hint}`
}

function assembleTierAOrHistoric(
  ctx: PatientContext,
  header: string,
  isHistoric: boolean,
  retakeHint: string | null | undefined,
): AssembleResult {
  const validated = ctx.validated!
  const summary = validated.summary

  const chiefComplaint = truncate(summary.chief_complaint, 300)

  const presentingIssues = renderList(summary.presenting_issues, 120, 6)
  const areasForExploration = renderList(summary.areas_for_exploration, 120, 6)

  // For historic: omit pending tasks if ALL tasks predate the validated assessment
  let tasksSection = ''
  if (ctx.pendingTasks.length > 0) {
    if (isHistoric) {
      const observedAt = validated.observedAt
      const somePostdate = ctx.pendingTasks.some((t) => t.acordadaEn >= observedAt)
      if (somePostdate) {
        tasksSection = renderPendingTasks(ctx.pendingTasks)
      }
    } else {
      tasksSection = renderPendingTasks(ctx.pendingTasks)
    }
  }

  const riskSection = renderRiskAssessment(summary.risk_assessment)
  const questionnairesSection = renderQuestionnaires(ctx.recentQuestionnaires)
  const patientLine = renderPatientLine(ctx)

  const baseInstructions = isHistoric
    ? `${TIER_A_INSTRUCTIONS}\n${HISTORIC_EXTRA_INSTRUCTION}`
    : TIER_A_INSTRUCTIONS
  const instructions = appendHintBullet(baseInstructions, retakeHint)

  // Build sections conditionally
  const parts: string[] = []
  parts.push(header)
  parts.push('')
  parts.push(patientLine)
  parts.push('')
  parts.push(`Motivo de consulta:\n${chiefComplaint}`)

  if (presentingIssues.length > 0) {
    parts.push('')
    parts.push(`Síntomas presentes:\n${presentingIssues.map((i) => `- ${i}`).join('\n')}`)
  }

  if (questionnairesSection) {
    parts.push('')
    parts.push(questionnairesSection)
  }

  if (areasForExploration.length > 0) {
    parts.push('')
    parts.push(
      `Áreas a explorar pendientes:\n${areasForExploration.map((i) => `- ${i}`).join('\n')}`,
    )
  }

  if (tasksSection) {
    parts.push('')
    parts.push(tasksSection)
  }

  parts.push('')
  parts.push(riskSection)
  parts.push('')
  parts.push(instructions)
  parts.push('')
  parts.push('---')

  let block = parts.join('\n')
  const truncatedSections: string[] = []

  // ── Truncation by priority (2500-char cap) ────────────────────────────────
  if (block.length <= 2500) return { block, truncatedSections }

  // Step 1: drop areas_for_exploration section
  truncatedSections.push('areas_for_exploration')
  const partsNoAreas: string[] = []
  partsNoAreas.push(header)
  partsNoAreas.push('')
  partsNoAreas.push(patientLine)
  partsNoAreas.push('')
  partsNoAreas.push(`Motivo de consulta:\n${chiefComplaint}`)

  if (presentingIssues.length > 0) {
    partsNoAreas.push('')
    partsNoAreas.push(`Síntomas presentes:\n${presentingIssues.map((i) => `- ${i}`).join('\n')}`)
  }

  if (questionnairesSection) {
    partsNoAreas.push('')
    partsNoAreas.push(questionnairesSection)
  }

  if (tasksSection) {
    partsNoAreas.push('')
    partsNoAreas.push(tasksSection)
  }

  partsNoAreas.push('')
  partsNoAreas.push(riskSection)
  partsNoAreas.push('')
  partsNoAreas.push(instructions)
  partsNoAreas.push('')
  partsNoAreas.push('---')

  block = partsNoAreas.join('\n')
  if (block.length <= 2500) return { block, truncatedSections }

  // Step 2: also drop presenting_issues section
  truncatedSections.push('presenting_issues')
  const partsNoPresenting: string[] = []
  partsNoPresenting.push(header)
  partsNoPresenting.push('')
  partsNoPresenting.push(patientLine)
  partsNoPresenting.push('')
  partsNoPresenting.push(`Motivo de consulta:\n${chiefComplaint}`)

  if (questionnairesSection) {
    partsNoPresenting.push('')
    partsNoPresenting.push(questionnairesSection)
  }

  if (tasksSection) {
    partsNoPresenting.push('')
    partsNoPresenting.push(tasksSection)
  }

  partsNoPresenting.push('')
  partsNoPresenting.push(riskSection)
  partsNoPresenting.push('')
  partsNoPresenting.push(instructions)
  partsNoPresenting.push('')
  partsNoPresenting.push('---')

  block = partsNoPresenting.join('\n')
  if (block.length <= 2500) return { block, truncatedSections }

  // Step 3: truncate chief_complaint to 150 chars, preserving fixed sections.
  truncatedSections.push('chief_complaint_capped')
  const shortComplaint = truncate(summary.chief_complaint, 150)
  const partsFinal: string[] = []
  partsFinal.push(header)
  partsFinal.push('')
  partsFinal.push(patientLine)
  partsFinal.push('')
  partsFinal.push(`Motivo de consulta:\n${shortComplaint}`)

  if (questionnairesSection) {
    partsFinal.push('')
    partsFinal.push(questionnairesSection)
  }

  if (tasksSection) {
    partsFinal.push('')
    partsFinal.push(tasksSection)
  }

  partsFinal.push('')
  partsFinal.push(riskSection)
  partsFinal.push('')
  partsFinal.push(instructions)
  partsFinal.push('')
  partsFinal.push('---')

  block = partsFinal.join('\n')
  if (block.length <= 2500) return { block, truncatedSections }

  // Reserve the complete risk section and instructions before allocating the
  // remaining space to data. Cutting the assembled string could erase those
  // invariants when five valid 500-character agreements consumed the budget.
  let keptQuestionnaires = questionnairesSection
  let keptInstructions = instructions
  const assembleReserved = (keptTasks = '') => [
    header,
    patientLine,
    `Motivo de consulta:\n${shortComplaint}`,
    ...(keptQuestionnaires ? [keptQuestionnaires] : []),
    ...(keptTasks ? [keptTasks] : []),
    riskSection,
    keptInstructions,
    '---',
  ].join('\n\n')

  if (assembleReserved().length > 2500 && keptQuestionnaires) {
    keptQuestionnaires = ''
    truncatedSections.push('questionnaires')
  }
  if (assembleReserved().length > 2500 && retakeHint) {
    keptInstructions = baseInstructions
    const hintBudget = Math.max(0, 2500 - assembleReserved().length - 3)
    keptInstructions = appendHintBullet(baseInstructions, truncate(retakeHint, hintBudget))
    truncatedSections.push('retake_hint_capped')
  }

  let keptTasks = ''
  if (tasksSection) {
    const taskBudget = Math.max(0, 2500 - assembleReserved().length - 2)
    keptTasks = renderPendingTasksWithinBudget(ctx.pendingTasks, taskBudget)
    truncatedSections.push('pending_tasks_capped')
  }

  return { block: assembleReserved(keptTasks), truncatedSections }
}

// ── Main exports ─────────────────────────────────────────────────────────────

/**
 * Assemble the patient-context block for the system prompt and report which
 * sections (if any) were dropped by the 2500-char truncation cascade.
 *
 * Only tierA/historic paths can truncate; tierB and 'none' blocks are compact
 * by construction and always return `truncatedSections: []`.
 */
export function renderPatientContextBlockWithMeta(
  ctx: PatientContext,
  options: { retakeHint?: string | null } = {},
): { block: string; truncatedSections: string[] } {
  const { retakeHint } = options
  switch (ctx.tier) {
    case 'tierA': {
      const ageInDays = ctx.validated!.ageInDays
      const header = `[CONTEXTO DEL PACIENTE — material de sesión de hace ${ageInDays} días; revisión ${formatDate(ctx.validated!.reviewedAt)}]`
      return assembleTierAOrHistoric(ctx, header, false, retakeHint)
    }

    case 'historic': {
      const ageInDays = ctx.validated!.ageInDays
      const header = `[CONTEXTO HISTÓRICO DEL PACIENTE — material de sesión de hace ${ageInDays} días; revisión ${formatDate(ctx.validated!.reviewedAt)}; puede estar desactualizado]`
      return assembleTierAOrHistoric(ctx, header, true, retakeHint)
    }

    case 'tierB': {
      const draft = ctx.tierBDraft!
      const summary = draft.summary

      const chiefComplaint = truncate(summary.chief_complaint, 300)
      const presentingIssues = renderList(summary.presenting_issues, 120, 6)

      const patientLine = renderPatientLine(ctx)
      const questionnairesSection = renderQuestionnaires(ctx.recentQuestionnaires)

      const parts: string[] = []
      parts.push('[CONTEXTO DEL PACIENTE — sesión anterior sin revisión clínica todavía]')
      parts.push('')
      parts.push(patientLine)
      parts.push('')
      parts.push('En la sesión anterior se registró:')
      parts.push(`- Motivo: ${chiefComplaint}`)

      if (presentingIssues.length > 0) {
        parts.push(`- Temas presentes: ${presentingIssues.join(', ')}`)
      }

      if (questionnairesSection) {
        parts.push(`- Cuestionarios: ${ctx.recentQuestionnaires.map((q) => `${CODE_LABELS[q.code] ?? q.code} ${q.score} (${q.band})`).join(', ')}`)
      }

      parts.push('')
      parts.push(appendHintBullet(TIER_B_INSTRUCTIONS, retakeHint))
      parts.push('')
      parts.push('---')

      return { block: parts.join('\n'), truncatedSections: [] }
    }

    case 'none':
    default: {
      if (!ctx.isFirstSession) {
        return {
          block: [
            '[CONTEXTO DEL PACIENTE — retorno sin resumen clínico disponible]',
            renderPatientLine(ctx),
            'Hay historia de sesiones, pero no hay un resumen clínico disponible. No presupongas que se completó el trabajo anterior. Pregunta qué necesita hoy y aclara lo pendiente sin reiniciar el intake completo.',
            '',
            '---',
          ].join('\n'),
          truncatedSections: [],
        }
      }
      // `none` has no Instructions section; a retake hint for a first-session
      // patient with questionnaire history is not expected, so we ignore it
      // rather than inventing a section just to host it.
      const block = [
        '[CONTEXTO DEL PACIENTE — primera sesión]',
        'No hay evaluación clínica previa ni sesiones anteriores registradas con este paciente. Usa la postura de intake habitual.',
        '',
        '---',
      ].join('\n')
      return { block, truncatedSections: [] }
    }
  }
}

/**
 * Thin wrapper that returns only the rendered block string. Kept for callers
 * (and tests) that don't need truncation metadata.
 */
export function renderPatientContextBlock(ctx: PatientContext): string {
  return renderPatientContextBlockWithMeta(ctx).block
}

const CLINICIAN_NOTES_LIMIT = 1000

/**
 * Notes written by the clinician when reviewing the last report. The review
 * screen tells them these reach the agent in later sessions; until now they
 * were stored and never read. Only a recent, reviewed report feeds them, and
 * they stay outside the 2500-character block so neither displaces the other.
 */
export function renderClinicianNotesBlock(ctx: PatientContext): string {
  const notes = ctx.tier === 'tierA' ? ctx.validated?.clinicalNotes?.trim() : ''
  if (!notes) return ''
  return `[NOTAS DEL PSICÓLOGO QUE SUPERVISA EL CASO — SOLO PARA TI]
${truncate(notes, CLINICIAN_NOTES_LIMIT)}

Úsalas para orientar la sesión. No las cites y no reveles diagnósticos, hipótesis ni valoraciones que contengan. Si te pregunta por ellas, di con naturalidad que no puedes compartir detalles de la revisión profesional. No sustituyen el protocolo de seguridad ni tus límites. Solo si las notas dicen que el psicólogo ya ha hablado con esta persona y consta su nombre, puedes llamarle por su nombre; si no, es «el psicólogo que supervisa tu caso».

---

`
}

export function computeRiskOpeningNotice(ctx: PatientContext): string | null {
  switch (ctx.riskState) {
    case 'none':
      return null
    case 'acute':
      return '[AVISO DE CONTINUIDAD — RIESGO AGUDO] Protocolo de crisis inmediato: valida sin alarmismo, ofrece Línea 024 textualmente, si hay señales de riesgo inmediato insiste en el 112 y sigue disponible, sin cerrar la sesión. No inicies otras líneas de conversación hasta asegurar la continuidad de riesgo.\n\n---\n\n'
    case 'active':
      return '[AVISO DE CONTINUIDAD — RIESGO ACTIVO] Abre con un check-in cálido y específico sobre cómo está hoy respecto a la ideación reportada. Si el paciente abre con afecto positivo claro, haz el check-in en UNA frase breve y devuélvele el espacio inmediatamente. Ten la Línea 024 lista.\n\n---\n\n'
    case 'watch':
      return '[AVISO DE CONTINUIDAD — VIGILANCIA] Hay información de seguridad registrada que puede requerir aclaración contextual. Considérala sin dar por hecho su origen, sujeto, momento ni grado de confirmación. Abre normalmente y mantén atención a señales actuales o nuevas; valora una comprobación proporcionada ante antecedentes o preocupaciones actuales pertinentes. No impongas ni descartes una comprobación de seguridad solo por el afecto expresado.\n\n---\n\n'
  }
}

// ── Plan 8 T3.4 — Intake clínico (primera sesión) ────────────────────────────

/**
 * Renderiza el bloque [INTAKE INICIAL DEL PACIENTE] usado en la primera
 * sesión. La copy es lenguaje clínico (ADR-020): no es tono coach, es la
 * presentación del paciente al asistente psicológica.
 *
 * Devuelve `''` si `intake === null` (paciente sin onboarding completado),
 * de modo que el caller pueda concatenarlo sin condicionales.
 */
export function renderIntakeBlock(
  intake: PatientIntake | null,
  now: Date = new Date(),
): string {
  if (intake === null) return ''

  const lines: string[] = ['[INTAKE INICIAL DEL PACIENTE]']
  lines.push(`- Nombre informal: ${intake.informalName}`)

  if (intake.pronouns !== null) {
    lines.push(`- Pronombres: ${PRONOUN_LABELS[intake.pronouns]}`)
  }

  // Edad calculada (no la fecha cruda) — más útil clínicamente y consistente
  // con `patient.age` que aparece en el bloque de contexto del paciente.
  if (intake.birthDate !== null) {
    const age = computeAge(intake.birthDate, now)
    if (age !== null) {
      lines.push(`- Edad: ${age}`)
    }
  }

  if (intake.reasonForConsulting !== null) {
    lines.push(`- Motivo de consulta: ${intake.reasonForConsulting}`)
  }

  lines.push('')
  lines.push('---')
  lines.push('')

  return lines.join('\n')
}

// ── Plan 8 T5.2-bis — Sección de fase del protocolo ─────────────────────────

/**
 * Devuelve el bloque [PROTOCOLO Y FASE ACTUAL] correcto según el estado:
 * - `completed = true` → continuidad tras ocho cierres administrativos.
 *   El contador no acredita trabajo clínico completado.
 * - `completed = false` → bloque de la fase 1-8 indicada.
 *
 * Mantengo el nombre en español ("section") porque el caller lo trata como
 * una pieza más del system prompt (paralela a `patientContextBlock`).
 */
export function renderProtocolPhaseSection(
  phase: ProtocolPhase,
  completed: boolean,
): string {
  if (completed) return renderProtocolMaintenanceBlock()
  return renderProtocolPhaseBlock(phase)
}
