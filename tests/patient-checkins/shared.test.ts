import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { MOOD_FACTORS, TASK_REPORT_STATUSES, addDays, madridDay } from '@/lib/shared/patient-checkins'

it('uses the Madrid calendar day around midnight and across daylight saving', () => {
  expect(madridDay(new Date('2026-12-22T22:59:00Z'))).toBe('2026-12-22')
  expect(madridDay(new Date('2026-12-22T23:01:00Z'))).toBe('2026-12-23')
  expect(madridDay(new Date('2026-07-01T22:01:00Z'))).toBe('2026-07-02')
  expect(addDays('2026-03-30', -2)).toBe('2026-03-28')
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
})
it('keeps the codes in step with the database constraints', () => {
  const sql = readFileSync('supabase/migrations/20261222120000_patient_checkins.sql', 'utf8')
  expect(sql).toContain(`array[${MOOD_FACTORS.map(item => `'${item.code}'`).join(',')}]`)
  expect(sql).toContain(`status in (${TASK_REPORT_STATUSES.map(item => `'${item.code}'`).join(',')})`)
})
