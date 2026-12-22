'use client'

import { useState, useTransition } from 'react'
import { setTaskReportAction } from '@/app/app/checkin-actions'
import { TASK_REPORT_STATUSES, type TaskReportStatus } from '@/lib/shared/patient-checkins'

/** La persona cuenta cómo lleva un acuerdo. No lo cierra: eso lo decide su profesional. */
export function TaskReport({ taskId, description, initial }: { taskId: string; description: string; initial: TaskReportStatus | null }) {
  const [status, setStatus] = useState(initial)
  const [failed, setFailed] = useState(false)
  const [pending, startTransition] = useTransition()

  function choose(next: TaskReportStatus) {
    if (pending) return
    const previous = status
    const value = previous === next ? null : next
    setStatus(value)
    setFailed(false)
    startTransition(async () => {
      const result = await setTaskReportAction({ taskId, status: value }).catch(() => ({ ok: false as const }))
      if (!result.ok) { setStatus(previous); setFailed(true) }
    })
  }

  return (
    <div className="mt-2">
      <div role="group" aria-label={`Cómo llevas: ${description}`} className="flex flex-wrap gap-2">
        {TASK_REPORT_STATUSES.map(item => (
          <button
            key={item.code}
            type="button"
            aria-pressed={status === item.code}
            aria-disabled={pending}
            onClick={() => choose(item.code)}
            className={`inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:min-h-9 ${
              status === item.code ? 'border-teal-700 bg-teal-50 font-medium text-teal-950' : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {failed && <p role="alert" className="mt-1.5 text-sm text-red-800">No se ha podido guardar. Inténtalo de nuevo.</p>}
    </div>
  )
}
