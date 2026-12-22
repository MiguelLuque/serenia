/** Clinician-facing dates, always in Madrid time: Vercel renders in UTC. */
const DATE = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' })
const DATE_TIME = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' })
const SHORT = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'Europe/Madrid' })

export const formatDate = (iso: string | null) => (iso ? DATE.format(new Date(iso)) : '—')
export const formatDateTime = (iso: string | null) => (iso ? DATE_TIME.format(new Date(iso)) : '—')
export const formatShortDate = (iso: string) => SHORT.format(new Date(iso))

export function calculateAge(birthDate: string, now: Date = new Date()): number {
  const birth = new Date(birthDate)
  let age = now.getFullYear() - birth.getFullYear()
  const months = now.getMonth() - birth.getMonth()
  if (months < 0 || (months === 0 && now.getDate() < birth.getDate())) age--
  return age
}
