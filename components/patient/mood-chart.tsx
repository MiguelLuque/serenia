'use client'

import { useEffect, useRef, useState } from 'react'
import { MOODS, addDays, factorLabel, formatDay, formatShortDay, moodLabel, type MoodCheckin } from '@/lib/shared/patient-checkins'

const H = 220
const PAD = { top: 14, right: 14, bottom: 28, left: 64 }
const y = (mood: number) => PAD.top + ((5 - mood) / 4) * (H - PAD.top - PAD.bottom)

/**
 * Ánimo registrado en los últimos `days` días. Los días sin registro quedan
 * vacíos: la línea solo une días consecutivos, para no inventar datos.
 */
export function MoodChart({ checkins, today, days }: { checkins: MoodCheckin[]; today: string; days: number }) {
  const [active, setActive] = useState<string | null>(null)
  // El dibujo se ajusta al ancho real para que el texto no encoja en el móvil.
  const [W, setWidth] = useState(640)
  const figureRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const figure = figureRef.current
    if (!figure || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width)) })
    observer.observe(figure)
    return () => observer.disconnect()
  }, [])
  const range = Array.from({ length: days }, (_, index) => addDays(today, index - days + 1))
  const step = (W - PAD.left - PAD.right) / (days - 1)
  const x = (day: string) => PAD.left + range.indexOf(day) * step
  const points = checkins.filter(item => range.includes(item.date))
  const ticks = [range[0], range[Math.floor((days - 1) / 2)], range[days - 1]]
  const current = points.find(item => item.date === active) ?? points.at(-1)

  return (
    <figure ref={figureRef}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Tu ánimo en los últimos ${days} días. Los valores están en la lista de abajo.`} onPointerLeave={() => setActive(null)}>
        {MOODS.map(item => (
          <g key={item.value}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(item.value)} y2={y(item.value)} className="stroke-stone-200" strokeWidth={1} />
            <text x={PAD.left - 10} y={y(item.value) + 4} textAnchor="end" className="fill-stone-600 text-[12px]">{item.label}</text>
          </g>
        ))}
        {points.slice(1).map((item, index) => addDays(points[index].date, 1) === item.date && (
          <line key={item.date} x1={x(points[index].date)} y1={y(points[index].mood)} x2={x(item.date)} y2={y(item.mood)} stroke="#0f766e" strokeWidth={2} strokeLinecap="round" />
        ))}
        {points.map(item => (
          <g key={item.date} onPointerEnter={() => setActive(item.date)} onPointerDown={() => setActive(item.date)}>
            <rect x={x(item.date) - step / 2} y={0} width={step} height={H} fill="transparent" />
            <circle cx={x(item.date)} cy={y(item.mood)} r={active === item.date ? 6 : 4.5} fill="#0f766e" className="stroke-white" strokeWidth={2} />
          </g>
        ))}
        {ticks.map((day, index) => (
          <text key={day} x={x(day)} y={H - 6} textAnchor={index === 0 ? 'start' : index === 1 ? 'middle' : 'end'} className="fill-stone-600 text-[12px]">
            {day === today ? 'Hoy' : formatShortDay(day)}
          </text>
        ))}
      </svg>
      {current && (
        <figcaption className="mt-2 text-sm text-stone-700">
          <span className="inline-block first-letter:uppercase">{formatDay(current.date)}</span>: <strong className="font-semibold">{moodLabel(current.mood)}</strong>
          {current.factors.length > 0 && ` · ${current.factors.map(factorLabel).join(', ')}`}
        </figcaption>
      )}
    </figure>
  )
}
