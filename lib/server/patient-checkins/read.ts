import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/shared/supabase/types'
import { MOOD_FACTORS, TASK_REPORT_STATUSES, addDays, madridDay, type MoodCheckin, type MoodFactor, type TaskReportStatus } from '@/lib/shared/patient-checkins'

export const MOOD_WINDOW_DAYS = 30

/**
 * Registros de ánimo de los últimos 30 días, del más antiguo al más reciente.
 * Devuelve null si no se pueden leer: es un complemento y nunca debe impedir
 * que la persona llegue a su sesión.
 */
export async function getMoodCheckins(client: SupabaseClient<Database>, userId: string): Promise<MoodCheckin[] | null> {
  try {
    const { data, error } = await client
      .from('patient_mood_checkins')
      .select('checkin_date, mood, factors')
      .eq('user_id', userId)
      .gte('checkin_date', addDays(madridDay(), 1 - MOOD_WINDOW_DAYS))
      .order('checkin_date', { ascending: true })
      .limit(MOOD_WINDOW_DAYS)
    if (error || !data) throw new Error('mood_read_failed')
    return data.map(row => ({
      date: row.checkin_date,
      mood: row.mood,
      factors: row.factors.filter((code): code is MoodFactor => MOOD_FACTORS.some(factor => factor.code === code)),
    }))
  } catch {
    console.error('[patient-checkins] mood history unavailable')
    return null
  }
}

/** Lo que la persona ha dicho de sus acuerdos abiertos; null si no se puede leer. */
export async function getTaskReports(client: SupabaseClient<Database>, userId: string, taskIds: string[]): Promise<Record<string, TaskReportStatus> | null> {
  if (!taskIds.length) return {}
  try {
    const { data, error } = await client
      .from('patient_task_reports')
      .select('task_id, status')
      .eq('user_id', userId)
      .in('task_id', taskIds)
    if (error || !data) throw new Error('task_reports_read_failed')
    const reports: Record<string, TaskReportStatus> = {}
    for (const row of data) {
      const status = TASK_REPORT_STATUSES.find(item => item.code === row.status)
      if (status) reports[row.task_id] = status.code
    }
    return reports
  } catch {
    console.error('[patient-checkins] task reports unavailable')
    return null
  }
}
