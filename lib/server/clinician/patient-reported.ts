import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/shared/supabase/types'
import { z } from 'zod'
import { addDays, madridDay, TASK_REPORT_STATUSES } from '@/lib/shared/patient-checkins'
import { optionalRead, type OptionalRead } from './optional-read'

export const MOOD_WINDOW_DAYS = 90

const MoodRow = z.object({ checkin_date: z.string(), mood: z.number().int().min(1).max(5), factors: z.array(z.string()).nullable() })
const TaskReportRow = z.object({ task_id: z.string(), status: z.enum(TASK_REPORT_STATUSES.map(s => s.code)), updated_at: z.string() })

export type MoodCheckin = { date: string; mood: number; factors: string[] }
export type MoodHistory = { state: OptionalRead<unknown>['state']; checkins: MoodCheckin[] }
export type TaskReport = { status: z.infer<typeof TaskReportRow>['status']; updatedAt: string }

const valid = <T>(schema: z.ZodType<T>, rows: unknown[]): T[] =>
  rows.flatMap(row => { const parsed = schema.safeParse(row); return parsed.success ? [parsed.data] : [] })

/** What the patient reports between sessions. */
export async function getPatientReported(supabase: SupabaseClient<Database>, userId: string, now: Date = new Date()) {
  // Tables owned by the patient features; read untyped so either can ship first.
  const client = supabase as unknown as SupabaseClient
  const since = addDays(madridDay(now), -MOOD_WINDOW_DAYS)
  const [moodRows, reportRows] = await Promise.all([
    optionalRead<unknown>('mood check-ins', client.from('patient_mood_checkins')
      .select('checkin_date, mood, factors').eq('user_id', userId).gte('checkin_date', since)
      .order('checkin_date', { ascending: true })),
    optionalRead<unknown>('task reports', client.from('patient_task_reports')
      .select('task_id, status, updated_at').eq('user_id', userId)),
  ])
  return {
    mood: {
      state: moodRows.state,
      checkins: valid(MoodRow, moodRows.rows).map((row): MoodCheckin => ({ date: row.checkin_date, mood: row.mood, factors: row.factors ?? [] })),
    },
    taskReportsFailed: reportRows.state === 'failed',
    taskReports: new Map(valid(TaskReportRow, reportRows.rows)
      .map(row => [row.task_id, { status: row.status, updatedAt: row.updated_at } satisfies TaskReport])),
  }
}
