'use client'

import { useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { Annoyed, Frown, Laugh, Meh, Smile } from 'lucide-react'
import { deleteTodayMoodCheckinAction, saveMoodCheckinAction, type CheckinResult } from '@/app/app/checkin-actions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { brandCardClass, brandPrimaryButtonClass } from '@/components/brand/styles'
import { UrgentHelpText } from '@/components/shared/urgent-help'
import { MOODS, MOOD_FACTORS, moodLabel, type MoodCheckin, type MoodFactor } from '@/lib/shared/patient-checkins'

const ICONS = [Frown, Annoyed, Meh, Smile, Laugh] as const

/**
 * Registro diario opcional. Sin rachas, recordatorios ni texto libre: no debe
 * presionar a nadie ni parecer un canal para pedir ayuda.
 */
export function MoodCheckinCard({ today, historyLink = true }: { today: MoodCheckin | null; historyLink?: boolean }) {
  const [saved, setSaved] = useState(today)
  const [editing, setEditing] = useState(today === null)
  const [mood, setMood] = useState<number | null>(today?.mood ?? null)
  const [factors, setFactors] = useState<MoodFactor[]>(today?.factors ?? [])
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const headingRef = useRef<HTMLDivElement>(null)

  function run(action: () => Promise<CheckinResult>, onOk: () => void) {
    setError(null)
    startTransition(async () => {
      const result = await action().catch((): CheckinResult => ({ ok: false, error: 'No se ha podido guardar. Inténtalo de nuevo.' }))
      if (!result.ok) { setError(result.error); return }
      onOk()
      // El botón pulsado desaparece: el foco vuelve al título de la tarjeta.
      headingRef.current?.focus()
    })
  }

  return (
    <section aria-labelledby="animo-titulo">
      <Card className={brandCardClass}>
        <CardHeader>
          <CardTitle id="animo-titulo" ref={headingRef} tabIndex={-1} className="outline-none">¿Cómo estás hoy?</CardTitle>
          <CardDescription>
            Es opcional. Tu profesional puede verlo en tu ficha, pero no lo revisa en el momento.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {editing ? (
            <form
              className="space-y-4"
              onSubmit={event => {
                event.preventDefault()
                if (mood === null || pending) return
                run(() => saveMoodCheckinAction({ mood, factors }), () => { setSaved({ date: '', mood, factors }); setEditing(false) })
              }}
            >
              <fieldset disabled={pending}>
                <legend className="sr-only">Tu ánimo de hoy</legend>
                <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                  {MOODS.map((item, index) => {
                    const Icon = ICONS[index]
                    const selected = mood === item.value
                    return (
                      <label
                        key={item.value}
                        className={`flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-center text-xs transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-600 sm:text-sm ${
                          selected ? 'border-teal-700 bg-teal-50 font-medium text-teal-950' : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50'
                        }`}
                      >
                        <input type="radio" name="mood" value={item.value} checked={selected} onChange={() => setMood(item.value)} className="sr-only" />
                        <Icon aria-hidden className="size-6" strokeWidth={1.75} />
                        {item.label}
                      </label>
                    )
                  })}
                </div>
              </fieldset>
              {mood !== null && (
                <fieldset disabled={pending}>
                  <legend className="text-sm text-stone-700">¿Qué ha influido? Marca lo que quieras, o nada.</legend>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {MOOD_FACTORS.map(factor => {
                      const selected = factors.includes(factor.code)
                      return (
                        <label
                          key={factor.code}
                          className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-600 sm:min-h-9 ${
                            selected ? 'border-teal-700 bg-teal-50 font-medium text-teal-950' : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => setFactors(current => selected ? current.filter(code => code !== factor.code) : [...current, factor.code])}
                            className="sr-only"
                          />
                          {factor.label}
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={mood === null || pending} className={brandPrimaryButtonClass}>
                  {pending ? 'Guardando…' : 'Guardar'}
                </Button>
                {saved && (
                  <Button type="button" variant="ghost" disabled={pending} className="h-11 rounded-full px-4" onClick={() => { setMood(saved.mood); setFactors(saved.factors); setError(null); setEditing(false) }}>
                    Cancelar
                  </Button>
                )}
              </div>
            </form>
          ) : saved ? (
            <>
              <p role="status" className="text-[15px] text-stone-800">
                Hoy has anotado: <strong className="font-semibold">{moodLabel(saved.mood)}</strong>.
              </p>
              <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
                <Button type="button" variant="ghost" disabled={pending} className="h-11 rounded-full px-4" onClick={() => setEditing(true)}>Cambiar</Button>
                <Button type="button" variant="ghost" disabled={pending} className="h-11 rounded-full px-4" onClick={() => run(deleteTodayMoodCheckinAction, () => { setSaved(null); setMood(null); setFactors([]); setEditing(true) })}>Borrar</Button>
                {historyLink && <Link href="/app/animo" className="inline-flex min-h-11 items-center px-4 text-sm font-medium text-primary underline underline-offset-4">Ver cómo has estado</Link>}
              </div>
            </>
          ) : null}
          {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
          {mood !== null && mood <= 2 && (
            <p className="rounded-xl bg-muted p-3 text-sm leading-relaxed text-stone-800">
              Si te apetece hablar de ello, puedes hacerlo en una sesión.{' '}
              <UrgentHelpText lead={false} linkClassName="font-semibold underline underline-offset-2" />
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  )
}
