import 'server-only'
import { patientDisplayName } from '@/lib/shared/clinician/display-name'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/shared/supabase/types'
import type { AssessmentStatus } from '@/lib/shared/clinician/assessment-labels'
import { LONGITUDINAL_CODES } from '@/lib/shared/questionnaires/registry'
import { protocolProgress, type ProtocolProgress } from '@/lib/shared/clinician/protocol-progress'
import { optionalRead } from './optional-read'
import { getPatientReported, type MoodCheckin, type TaskReport } from './patient-reported'

type RiskSeverity = Database['public']['Enums']['risk_severity']
type RiskType = Database['public']['Enums']['risk_type']
type PatientTaskStatus = Database['public']['Enums']['patient_task_status']

export type PatientProfile = {
  userId: string
  displayName: string | null
  birthDate: string | null
}

export type PatientQuestionnaireResult = {
  code: string
  scoredAt: string | null
  totalScore: number
  severityBand: string
}

export type PatientRiskEvent = {
  id: string
  riskType: RiskType
  severity: RiskSeverity
  sessionId: string | null
  createdAt: string
  provenance: 'automatic_lexical' | 'questionnaire' | 'manual_review' | 'unknown'
  acknowledged: boolean
  /** False while its session is still open: the signal must stay live. */
  sessionClosed: boolean
  /** Private clinician decisions, newest first. */
  reviews: RiskReview[]
}

export type RiskReview = { action: 'acknowledged' | 'reopened'; note: string; createdAt: string }

export type PatientSession = {
  id: string
  openedAt: string
  closedAt: string | null
  closureReason: string | null
  assessmentStatus: AssessmentStatus | null
}

export type OpenTask = {
  id: string
  descripcion: string
  nota: string | null
  estado: Extract<PatientTaskStatus, 'pendiente' | 'parcial'>
  acordadaEnSessionId: string
  updatedAt: string
  patientReport: TaskReport | null
}

export type PatientDetail = {
  profile: PatientProfile
  questionnaireResults: PatientQuestionnaireResult[]
  riskEvents: PatientRiskEvent[]
  sessions: PatientSession[]
  openTasks: OpenTask[]
  protocol: ProtocolProgress
  /** Null when the check-ins cannot be read, which is not the same as none. */
  mood: MoodCheckin[] | null
  /** False until the review migration is applied; hides the review control. */
  riskReviewAvailable: boolean
}

/**
 * Fetch the full detail of a patient for the clinician panel: profile
 * header, historical PHQ-9 / GAD-7 scores, risk events and sessions with
 * the latest non-superseded assessment status. Returns an empty shell
 * (with null displayName) if the user profile is not visible to the
 * caller — RLS already scopes this, we just avoid throwing on a missing
 * profile row.
 */
export async function getPatientDetail(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<PatientDetail> {
  const [profileRes, instancesRes, riskRes, sessionsRes, tasksRes, reported, reviewRows] =
    await Promise.all([
      supabase
        .from('user_profiles')
        .select('user_id, display_name, informal_name, birth_date')
        .eq('user_id', userId)
        .maybeSingle(),
      // Scored instances of the trend questionnaires, joined with their result.
      supabase
        .from('questionnaire_instances')
        .select(
          'id, scored_at, questionnaire_definitions!inner(code), questionnaire_results!inner(total_score, severity_band)'
        )
        .eq('user_id', userId)
        .eq('status', 'scored')
        .in(
          'questionnaire_definitions.code',
          LONGITUDINAL_CODES as unknown as string[]
        )
        .order('scored_at', { ascending: false }),
      supabase
        .from('risk_events')
        .select('id, risk_type, severity, session_id, created_at, status, source_type, signal:payload_json->>signal')
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
      supabase
        .from('clinical_sessions')
        .select('id, status, opened_at, closed_at, closure_reason')
        .eq('user_id', userId)
        .order('opened_at', { ascending: false }),
      supabase
        .from('patient_tasks')
        .select(
          'id, descripcion, nota, estado, acordada_en_session_id, updated_at'
        )
        .eq('user_id', userId)
        .in('estado', ['pendiente', 'parcial'])
        .order('updated_at', { ascending: false }),
      getPatientReported(supabase, userId),
      optionalRead('risk event reviews', supabase
        .from('risk_event_reviews')
        .select('risk_event_id, action, note, created_at, risk_events!inner(user_id)')
        .eq('risk_events.user_id', userId)
        .order('created_at', { ascending: false })),
    ])

  if (profileRes.error) throw profileRes.error
  if (instancesRes.error) throw instancesRes.error
  if (riskRes.error) throw riskRes.error
  if (sessionsRes.error) throw sessionsRes.error
  if (tasksRes.error) throw tasksRes.error

  const profile: PatientProfile = {
    userId,
    displayName: patientDisplayName(profileRes.data),
    birthDate: profileRes.data?.birth_date ?? null,
  }

  const questionnaireResults: PatientQuestionnaireResult[] = (
    instancesRes.data ?? []
  ).flatMap((row) => {
    // With `!inner` joins these come back as arrays of size 1; handle both
    // shapes to stay robust to PostgREST quirks.
    const def = Array.isArray(row.questionnaire_definitions)
      ? row.questionnaire_definitions[0]
      : row.questionnaire_definitions
    const result = Array.isArray(row.questionnaire_results)
      ? row.questionnaire_results[0]
      : row.questionnaire_results
    if (!def || !result) return []
    return [
      {
        code: def.code,
        scoredAt: row.scored_at,
        totalScore: result.total_score,
        severityBand: result.severity_band,
      },
    ]
  })

  const sessionRows = sessionsRes.data ?? []
  const openSessionIds = new Set(sessionRows.filter(s => s.status !== 'closed').map(s => s.id))
  const reviewsByEvent = new Map<string, RiskReview[]>()
  for (const review of reviewRows ?? []) {
    if (review.action !== 'acknowledged' && review.action !== 'reopened') continue
    const list = reviewsByEvent.get(review.risk_event_id) ?? []
    list.push({ action: review.action, note: review.note, createdAt: review.created_at })
    reviewsByEvent.set(review.risk_event_id, list)
  }

  const riskEvents: PatientRiskEvent[] = (riskRes.data ?? []).map((r) => ({
    id: r.id,
    riskType: r.risk_type,
    severity: r.severity,
    sessionId: r.session_id,
    createdAt: r.created_at,
    provenance: r.source_type === 'conversation' && r.signal === 'textual_crisis'
      ? 'automatic_lexical'
      : r.source_type === 'questionnaire'
        ? 'questionnaire'
        : r.source_type === 'manual_review'
          ? 'manual_review'
          : 'unknown',
    acknowledged: r.status === 'acknowledged',
    sessionClosed: !r.session_id || !openSessionIds.has(r.session_id),
    reviews: reviewsByEvent.get(r.id) ?? [],
  }))

  const sessionIds = sessionRows.map((s) => s.id)

  let assessmentBySession = new Map<string, AssessmentStatus>()
  if (sessionIds.length > 0) {
    // Plan 6 T2 (L134): summary_json is NOT selected here — this query only
    // needs session_id/status/created_at to derive the per-session badge.
    // The load-boundary parse via AssessmentSchema.parse applies only to
    // call sites that actually consume summary_json (see
    // lib/clinician/session-detail.ts:184). No parse is required here.
    const { data: assessments, error: assessmentsError } = await supabase
      .from('assessments')
      .select('session_id, status, created_at')
      .eq('assessment_type', 'closure')
      .neq('status', 'superseded')
      .in('session_id', sessionIds)
      .order('created_at', { ascending: false })
    if (assessmentsError) throw assessmentsError
    // Query is sorted by created_at desc, so the first row we see per
    // session is the latest non-superseded assessment.
    assessmentBySession = new Map()
    for (const a of assessments ?? []) {
      if (!a.session_id) continue
      if (!assessmentBySession.has(a.session_id)) {
        assessmentBySession.set(a.session_id, a.status)
      }
    }
  }

  const sessions: PatientSession[] = sessionRows.map((s) => ({
    id: s.id,
    openedAt: s.opened_at,
    closedAt: s.closed_at,
    closureReason: s.closure_reason,
    assessmentStatus: assessmentBySession.get(s.id) ?? null,
  }))

  const openTasks: OpenTask[] = (tasksRes.data ?? [])
    .filter(
      (t): t is typeof t & { estado: 'pendiente' | 'parcial' } =>
        t.estado === 'pendiente' || t.estado === 'parcial'
    )
    .map((t) => ({
      id: t.id,
      descripcion: t.descripcion,
      nota: t.nota,
      estado: t.estado,
      acordadaEnSessionId: t.acordada_en_session_id,
      updatedAt: t.updated_at,
      patientReport: reported.taskReports.get(t.id) ?? null,
    }))

  const closedDates = sessionRows
    .flatMap(s => (s.status === 'closed' && s.closed_at ? [s.closed_at] : []))
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())

  return {
    profile,
    questionnaireResults,
    riskEvents,
    sessions,
    openTasks,
    protocol: protocolProgress({
      closedCount: closedDates.length,
      lastClosedAt: closedDates.at(-1) ?? null,
      hasOpenSession: openSessionIds.size > 0,
    }),
    mood: reported.mood,
    riskReviewAvailable: reviewRows !== null,
  }
}
