import { redirect } from 'next/navigation'
import Link from 'next/link'
import { createAuthenticatedClient } from '@/lib/server/supabase/server'
import { MOOD_WINDOW_DAYS, getMoodCheckins } from '@/lib/server/patient-checkins/read'
import { factorLabel, formatDay, madridDay, moodLabel } from '@/lib/shared/patient-checkins'
import { PageHeader } from '@/components/brand/page-header'
import { brandCardClass } from '@/components/brand/styles'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MoodCheckinCard } from '@/components/patient/mood-checkin'
import { MoodChart } from '@/components/patient/mood-chart'
import { UrgentHelpText } from '@/components/shared/urgent-help'

export const metadata = { title: 'Tu ánimo · Serenia' }

export default async function AnimoPage() {
  const client = await createAuthenticatedClient()
  const { data: { user }, error: authError } = await client.auth.getUser()
  if (authError || !user) redirect('/login')
  const { data: profile, error: profileError } = await client.from('user_profiles').select('role').eq('user_id', user.id).single()
  if (profileError) throw profileError
  if (profile?.role === 'clinician') redirect('/app')

  const checkins = await getMoodCheckins(client, user.id)
  const today = madridDay()

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Entre sesiones"
        title="Tu ánimo"
        description={`Lo que has anotado en los últimos ${MOOD_WINDOW_DAYS} días. No es una prueba ni un diagnóstico: sirve para que tú y tu profesional veáis cómo van los días.`}
      />
      {checkins === null ? (
        <p role="alert" className="text-sm text-stone-800">No se ha podido cargar tu registro. Recarga la página para volver a intentarlo.</p>
      ) : (
        <>
          <MoodCheckinCard today={checkins.find(item => item.date === today) ?? null} historyLink={false} />
          <Card className={brandCardClass}>
            <CardHeader><CardTitle>Últimos {MOOD_WINDOW_DAYS} días</CardTitle></CardHeader>
            <CardContent className="space-y-5">
              {checkins.length === 0 ? (
                <p className="text-[15px] text-stone-700">Aún no has anotado nada. Hazlo solo los días que te apetezca.</p>
              ) : (
                <>
                  <MoodChart checkins={checkins} today={today} days={MOOD_WINDOW_DAYS} />
                  <ul aria-label="Días anotados" className="divide-y divide-stone-100 border-t border-stone-100">
                    {[...checkins].reverse().map(item => (
                      <li key={item.date} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5 text-sm">
                        <span className="text-stone-600 first-letter:uppercase">{item.date === today ? 'Hoy' : formatDay(item.date)}</span>
                        <span className="text-stone-900">
                          <span className="font-medium">{moodLabel(item.mood)}</span>
                          {item.factors.length > 0 && <span className="text-stone-600"> · {item.factors.map(factorLabel).join(', ')}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}
      <p className="px-1 text-sm leading-relaxed text-muted-foreground">
        <UrgentHelpText linkClassName="font-semibold underline underline-offset-2" />{' '}
        <Link href="/privacidad" className="underline underline-offset-2">Cómo se tratan tus datos</Link>
      </p>
    </div>
  )
}
