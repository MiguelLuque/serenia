import { z } from 'zod'

/**
 * Registros de la persona entre sesiones. Los códigos coinciden con las
 * restricciones de `20261222120000_patient_checkins.sql`. No es un instrumento
 * clínico: no puntúa, no clasifica y no sustituye a los cuestionarios.
 */
export const MOODS = [
  { value: 1, label: 'Muy bajo' },
  { value: 2, label: 'Bajo' },
  { value: 3, label: 'Regular' },
  { value: 4, label: 'Bien' },
  { value: 5, label: 'Muy bien' },
] as const

export const MOOD_FACTORS = [
  { code: 'descanso', label: 'Descanso' },
  { code: 'trabajo', label: 'Trabajo o estudios' },
  { code: 'familia', label: 'Familia' },
  { code: 'relaciones', label: 'Pareja o amistades' },
  { code: 'salud', label: 'Salud física' },
  { code: 'dinero', label: 'Dinero' },
  { code: 'soledad', label: 'Soledad' },
  { code: 'ocio', label: 'Tiempo para mí' },
] as const
export type MoodFactor = (typeof MOOD_FACTORS)[number]['code']

export const TASK_REPORT_STATUSES = [
  { code: 'hecho', label: 'Hecho' },
  { code: 'a_medias', label: 'A medias' },
  { code: 'me_cuesta', label: 'Me cuesta' },
] as const
export type TaskReportStatus = (typeof TASK_REPORT_STATUSES)[number]['code']

const factorCodes = MOOD_FACTORS.map(factor => factor.code) as [MoodFactor, ...MoodFactor[]]
const statusCodes = TASK_REPORT_STATUSES.map(status => status.code) as [TaskReportStatus, ...TaskReportStatus[]]

export const MoodCheckinInputSchema = z.strictObject({
  mood: z.number().int().min(1).max(5),
  factors: z.array(z.enum(factorCodes)).max(MOOD_FACTORS.length),
})
export const TaskReportInputSchema = z.strictObject({
  taskId: z.uuid(),
  status: z.enum(statusCodes).nullable(),
})

export type MoodCheckin = { date: string; mood: number; factors: MoodFactor[] }

export const moodLabel = (mood: number): string => MOODS.find(item => item.value === mood)?.label ?? 'Sin dato'
export const factorLabel = (code: string): string => MOOD_FACTORS.find(item => item.code === code)?.label ?? code
export const taskReportLabel = (code: string): string => TASK_REPORT_STATUSES.find(item => item.code === code)?.label ?? code

const MADRID_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' })
/** Día natural en Madrid (AAAA-MM-DD), el mismo que exige la base de datos. */
export const madridDay = (now: Date = new Date()): string => MADRID_DAY.format(now)

/** Suma días a una fecha AAAA-MM-DD sin depender de la zona horaria. */
export function addDays(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + amount)
  return date.toISOString().slice(0, 10)
}

const DAY_FORMATTER = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const SHORT_DAY_FORMATTER = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' })
export const formatDay = (day: string): string => DAY_FORMATTER.format(new Date(`${day}T00:00:00Z`))
export const formatShortDay = (day: string): string => SHORT_DAY_FORMATTER.format(new Date(`${day}T00:00:00Z`))
