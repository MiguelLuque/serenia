'use client'

import Link from 'next/link'
import { useState } from 'react'
import type { ClinicianPatientRow } from '@/lib/server/clinician/patients'
import { RiskStateBadge } from '@/components/clinician/risk-state-badge'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'

export type PatientListRow = ClinicianPatientRow & { daysSinceLast: number | null; skippedWeek: boolean }

const FILTERS = [
  { id: 'all', label: 'Todos', test: () => true },
  { id: 'risk', label: 'Con riesgo', test: (p: PatientListRow) => p.riskState !== 'none' },
  { id: 'pending', label: 'Por revisar', test: (p: PatientListRow) => p.pendingReviews > 0 },
  { id: 'inactive', label: 'Sin sesión reciente', test: (p: PatientListRow) => p.skippedWeek },
] as const

/** Accent- and case-insensitive, so «garcia» finds «García». */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es').trim()
}

function lastSessionText(days: number | null): string {
  if (days === null) return 'Sin fecha de última sesión'
  if (days === 0) return 'Última sesión en las últimas 24 h'
  return `Última sesión hace ${days} ${days === 1 ? 'día' : 'días'}`
}

export function PatientList({ patients }: { patients: PatientListRow[] }) {
  const [query, setQuery] = useState('')
  const [filterId, setFilterId] = useState<(typeof FILTERS)[number]['id']>('all')
  const needle = normalize(query)
  const filter = FILTERS.find(f => f.id === filterId)!
  const visible = patients.filter(p =>
    filter.test(p) && (!needle || normalize(p.displayName ?? 'Paciente sin nombre').includes(needle)))

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Filtrar pacientes" className="flex flex-wrap gap-1 rounded-3xl bg-muted p-1">
          {FILTERS.map(f => (
            <button
              key={f.id}
              type="button"
              aria-pressed={f.id === filterId}
              onClick={() => setFilterId(f.id)}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 ${
                f.id === filterId ? 'bg-white text-primary shadow-sm ring-1 ring-stone-900/5' : 'text-muted-foreground hover:text-stone-900'
              }`}
            >
              {f.label}
              <span className="text-xs tabular-nums">{patients.filter(f.test).length}</span>
            </button>
          ))}
        </div>
        <Input
          type="search"
          aria-label="Buscar paciente por nombre"
          placeholder="Buscar por nombre"
          value={query}
          onChange={event => setQuery(event.target.value)}
          className="h-11 bg-white sm:h-9 sm:max-w-56"
        />
      </div>
      <p role="status" className="sr-only">{visible.length} {visible.length === 1 ? 'paciente' : 'pacientes'}</p>

      {visible.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-stone-300 bg-white/60 px-4 py-8 text-center text-sm text-muted-foreground">
          Ningún paciente coincide con la búsqueda.
        </p>
      ) : (
        <ul className="divide-y divide-stone-200/80 overflow-hidden rounded-2xl border border-stone-200/80 bg-white">
          {visible.map(p => (
            <li key={p.userId}>
              <Link
                href={`/app/clinica/paciente/${p.userId}`}
                className="flex flex-col gap-2 px-4 py-3 text-sm outline-none transition-colors hover:bg-stone-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-stone-900">{p.displayName ?? 'Paciente sin nombre'}</div>
                  <div className="text-xs tabular-nums text-muted-foreground">
                    {p.closedSessionCount} {p.closedSessionCount === 1 ? 'sesión cerrada' : 'sesiones cerradas'}
                    {' · '}{lastSessionText(p.daysSinceLast)}
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <RiskStateBadge state={p.riskState} />
                  {p.pendingReviews > 0 && <Badge variant="outline">{p.pendingReviews} por revisar</Badge>}
                  {p.skippedWeek && <Badge variant="secondary">Semana saltada</Badge>}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
