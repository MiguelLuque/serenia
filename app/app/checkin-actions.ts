'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createAuthenticatedClient } from '@/lib/server/supabase/server'
import { MoodCheckinInputSchema, TaskReportInputSchema, madridDay } from '@/lib/shared/patient-checkins'

export type CheckinResult = { ok: true; date?: string } | { ok: false; error: string }
const unavailable: CheckinResult = { ok: false, error: 'No se ha podido guardar. Inténtalo de nuevo.' }

async function readyPatient() {
  const client = await createAuthenticatedClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) return null
  const { data: ready, error: readinessError } = await client.rpc('get_onboarding_ready')
  return !readinessError && ready === true ? { client, userId: user.id } : null
}

function refresh() {
  revalidatePath('/app')
  revalidatePath('/app/animo')
}

/** Un registro por día: repetirlo el mismo día lo sustituye. RLS exige que sea el día en curso. */
export async function saveMoodCheckinAction(input: unknown): Promise<CheckinResult> {
  const parsed = MoodCheckinInputSchema.safeParse(input)
  if (!parsed.success) return unavailable
  try {
    const patient = await readyPatient()
    if (!patient) return unavailable
    const date = madridDay()
    const { error } = await patient.client.from('patient_mood_checkins').upsert({
      user_id: patient.userId,
      checkin_date: date,
      mood: parsed.data.mood,
      factors: [...new Set(parsed.data.factors)],
    }, { onConflict: 'user_id,checkin_date' })
    if (error) return unavailable
    refresh()
    return { ok: true, date }
  } catch { return unavailable }
}

/** Borra el día que la persona está viendo, aunque ya haya pasado la medianoche. */
export async function deleteMoodCheckinAction(date: unknown): Promise<CheckinResult> {
  const parsed = z.iso.date().safeParse(date)
  if (!parsed.success) return unavailable
  try {
    const patient = await readyPatient()
    if (!patient) return unavailable
    const { data, error } = await patient.client.from('patient_mood_checkins').delete()
      .eq('user_id', patient.userId).eq('checkin_date', parsed.data).select('id')
    if (error || !data?.length) return unavailable
    refresh()
    return { ok: true }
  } catch { return unavailable }
}

/** `status: null` retira lo que la persona había marcado. */
export async function setTaskReportAction(input: unknown): Promise<CheckinResult> {
  const parsed = TaskReportInputSchema.safeParse(input)
  if (!parsed.success) return unavailable
  const { taskId, status } = parsed.data
  try {
    const patient = await readyPatient()
    if (!patient) return unavailable
    const reports = patient.client.from('patient_task_reports')
    const { error } = status === null
      ? await reports.delete().eq('task_id', taskId).eq('user_id', patient.userId)
      : await reports.upsert({ task_id: taskId, user_id: patient.userId, status }, { onConflict: 'task_id' })
    if (error) return unavailable
    refresh()
    return { ok: true }
  } catch { return unavailable }
}
