import { beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ user: { id: 'patient' } as { id: string } | null, ready: true, error: null as unknown, calls: [] as unknown[][], deleted: [{ id: 'x' }] as unknown[] }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/server/supabase/server', () => ({ createAuthenticatedClient: async () => ({
  auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  rpc: async () => ({ data: state.ready, error: null }),
  from: (table: string) => {
    const chain = {
      upsert: (row: unknown, options: unknown) => { state.calls.push([table, 'upsert', row, options]); return Promise.resolve({ error: state.error }) },
      delete: () => { state.calls.push([table, 'delete']); return chain },
      eq: (column: string, value: unknown) => { state.calls.push(['eq', column, value]); return chain },
      select: () => chain,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: state.deleted, error: state.error }).then(resolve),
    }
    return chain
  },
}) }))
import { deleteMoodCheckinAction, saveMoodCheckinAction, setTaskReportAction } from '@/app/app/checkin-actions'
import { madridDay } from '@/lib/shared/patient-checkins'

const TASK = '95000000-0000-4000-8000-000000000001'
beforeEach(() => { state.user = { id: 'patient' }; state.ready = true; state.error = null; state.calls = []; state.deleted = [{ id: 'x' }] })

it('saves one check-in for the signed-in person and the current Madrid day', async () => {
  expect(await saveMoodCheckinAction({ mood: 2, factors: ['descanso', 'descanso'] })).toEqual({ ok: true, date: madridDay() })
  expect(state.calls).toEqual([['patient_mood_checkins', 'upsert', { user_id: 'patient', checkin_date: madridDay(), mood: 2, factors: ['descanso'] }, { onConflict: 'user_id,checkin_date' }]])
})
it.each([{ mood: 0, factors: [] }, { mood: 6, factors: [] }, { mood: 3, factors: ['texto libre'] }, { mood: 3, factors: [], user_id: 'other' }, { mood: 3, factors: [], note: 'x' }])('rejects invalid or extra input %j without writing', async input => {
  expect((await saveMoodCheckinAction(input)).ok).toBe(false)
  expect(state.calls).toEqual([])
})
it('does not write without a user or before onboarding is complete', async () => {
  state.user = null
  expect((await saveMoodCheckinAction({ mood: 3, factors: [] })).ok).toBe(false)
  state.user = { id: 'patient' }; state.ready = false
  expect((await setTaskReportAction({ taskId: TASK, status: 'hecho' })).ok).toBe(false)
  expect(state.calls).toEqual([])
})
it('reports a database failure instead of claiming success', async () => {
  state.error = new Error('offline')
  expect((await saveMoodCheckinAction({ mood: 3, factors: [] })).ok).toBe(false)
  expect((await deleteMoodCheckinAction('2026-12-21')).ok).toBe(false)
})
it('sets and withdraws the report of an agreement without touching the clinician state', async () => {
  await setTaskReportAction({ taskId: TASK, status: 'me_cuesta' })
  await setTaskReportAction({ taskId: TASK, status: null })
  expect(state.calls).toEqual([
    ['patient_task_reports', 'upsert', { task_id: TASK, user_id: 'patient', status: 'me_cuesta' }, { onConflict: 'task_id' }],
    ['patient_task_reports', 'delete'], ['eq', 'task_id', TASK], ['eq', 'user_id', 'patient'],
  ])
})
it('does not claim a deletion that removed nothing, nor accept a malformed date', async () => {
  expect((await deleteMoodCheckinAction('2026-12-21')).ok).toBe(true)
  state.deleted = []
  expect((await deleteMoodCheckinAction('2026-12-21')).ok).toBe(false)
  expect((await deleteMoodCheckinAction('ayer')).ok).toBe(false)
})
