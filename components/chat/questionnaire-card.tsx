'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { getQuestionnaireCardHeader } from '@/lib/shared/questionnaires/card-metadata'
import { clearQuestionnaireDrafts, readQuestionnaireDraft, writeQuestionnaireDraft } from '@/lib/shared/questionnaires/draft'

interface Option {
  value: number
  label: string
}

interface Item {
  id: string
  order_index: number
  prompt: string
  options_json: unknown
}

interface Definition {
  code: string
  name: string
}

interface QuestionnaireCardProps {
  instanceId: string
  definition: Definition
  items: Item[]
  /**
   * Called once after the answers POST succeeds. Used by the parent to push a
   * synthetic user turn into the chat so the assistant acknowledges the
   * result (see `buildQuestionnaireResultNotice` in app/api/chat/route.ts).
   *
   * Without this, the stream stays idle and the ASQ acute-risk protocol
   * (Línea 024 + close_session_crisis) is unreachable.
   */
  onSubmitted?: () => void
}

function parseOptions(raw: unknown): Option[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(
    (o): o is Option =>
      typeof o === 'object' &&
      o !== null &&
      typeof (o as { value?: unknown }).value === 'number' &&
      typeof (o as { label?: unknown }).label === 'string',
  )
}

export function QuestionnaireCard(props: QuestionnaireCardProps) {
  return <QuestionnaireInstance key={props.instanceId} {...props} />
}

function QuestionnaireInstance({
  instanceId,
  definition,
  items,
  onSubmitted,
}: QuestionnaireCardProps) {
  const router = useRouter()
  const header = getQuestionnaireCardHeader(definition.code, definition.name)
  const [answers, setAnswers] = useState<Record<number, Option>>({})
  const [currentIdx, setCurrentIdx] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [restored, setRestored] = useState(false)
  const touchedRef = useRef(false)
  const promptRef = useRef<HTMLParagraphElement>(null)
  const advancedRef = useRef(false)

  const sorted = [...items].sort((a, b) => a.order_index - b.order_index)
  const isCssrs = definition.code === 'CSSRS'
  const isAsq = definition.code === 'ASQ'
  function isVisible(order: number, values: Record<number, Option>) {
    if (isAsq && order >= 5) return [1, 2, 3, 4].some(i => values[i]?.value === 1)
    if (isCssrs && [3, 4, 5].includes(order)) return values[2]?.value !== 0
    if (isCssrs && order === 7) return values[6]?.value !== 0
    return true
  }
  const visibleItems = sorted.filter(item => isVisible(item.order_index, answers))

  const current = visibleItems[currentIdx]
  const isLast = currentIdx === visibleItems.length - 1

  function selectOption(option: Option) {
    if (!current || submitting || error) return
    touchedRef.current = true
    const next = { ...answers, [current.order_index]: option }
    // Editing a gate can hide later items. Ask afresh if they reappear.
    for (const item of sorted) {
      if (!isVisible(item.order_index, next)) delete next[item.order_index]
    }
    setAnswers(next)
    writeQuestionnaireDraft(instanceId, next)
  }

  // Tras recargar, recupera lo respondido en esta pestaña. Se lee después de
  // montar porque el servidor no tiene acceso a este almacenamiento.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (touchedRef.current) return
      const draft = readQuestionnaireDraft(instanceId)
      const next: Record<number, Option> = {}
      // Solo respuestas consecutivas y que sigan siendo opciones válidas.
      for (const item of sorted) {
        if (!isVisible(item.order_index, next)) continue
        const saved = draft[item.order_index]
        const option = saved && parseOptions(item.options_json).find(o => o.value === saved.value && o.label === saved.label)
        if (!option) break
        next[item.order_index] = option
      }
      const count = Object.keys(next).length
      if (!count) return
      const visible = sorted.filter(item => isVisible(item.order_index, next))
      setAnswers(next)
      setCurrentIdx(Math.min(count, visible.length - 1))
      setRestored(true)
    }, 0)
    return () => clearTimeout(timer)
    // Una sola vez por cuestionario: el componente se monta de nuevo con cada instancia.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId])

  async function handleNext() {
    if (!current || submitting || !answers[current.order_index]) return
    if (!isLast) {
      advancedRef.current = true
      setCurrentIdx((i) => i + 1)
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const payload = visibleItems.map((item) => {
        const a = answers[item.order_index]
        return {
          itemOrder: item.order_index,
          valueNumeric: a.value,
          valueRaw: a.label,
        }
      })
      const res = await fetch(
        `/api/questionnaires/${instanceId}/answers`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ answers: payload }),
        },
      )
      if (!res.ok) throw new Error('questionnaire_submission_failed')
      clearQuestionnaireDrafts(instanceId)
      setSubmitted(true)
      // Notify the parent after durable scoring. It sends immediately only
      // when no turn is outstanding; otherwise the next admitted turn sees it.
      onSubmitted?.()
      router.refresh()
    } catch {
      setError('No se pudo confirmar el envío. Puedes reintentar con las mismas respuestas.')
      setSubmitting(false)
    }
  }

  // Al pasar de pregunta, el foco va al nuevo enunciado (no en la primera).
  useEffect(() => {
    if (!advancedRef.current) return
    advancedRef.current = false
    promptRef.current?.focus({ preventScroll: true })
    promptRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [currentIdx])

  if (submitted) {
    return (
      <Card className="rounded-2xl border border-teal-200 bg-teal-50 ring-0">
        <CardContent role="status" className="py-1 text-sm text-teal-900">
          Enviado. Serenia tiene tu resultado.
        </CardContent>
      </Card>
    )
  }

  if (!current) return null

  const options = parseOptions(current.options_json)
  const selected = answers[current.order_index]

  const promptId = `question-prompt-${instanceId}-${current.order_index}`
  const progress = Math.round(((currentIdx + 1) / visibleItems.length) * 100)

  return (
    <Card className="rounded-2xl border border-stone-200/80 shadow-[0_8px_30px_-12px_rgba(15,80,75,0.25)] ring-0" size="sm">
      <CardHeader className="gap-1.5">
        <CardTitle className="text-[15px]">{header.title}</CardTitle>
        <p className="text-xs text-muted-foreground">{header.duration}</p>
        <div className="mt-1 flex items-center gap-3">
          <div aria-hidden className="h-1 flex-1 overflow-hidden rounded-full bg-stone-100">
            <div className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${progress}%` }} />
          </div>
          <p className="shrink-0 text-xs tabular-nums text-muted-foreground">
            Pregunta {currentIdx + 1} de {visibleItems.length}
          </p>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {restored && <p role="status" className="text-sm text-muted-foreground">Hemos recuperado tus respuestas. Puedes repasarlas con «Anterior».</p>}
        <p id={promptId} ref={promptRef} tabIndex={-1} className="text-[15px] font-medium text-stone-900 outline-none">{current.prompt}</p>
        <div role="radiogroup" aria-labelledby={promptId} className="flex flex-col gap-2">
          {options.map((opt) => {
            const isSelected = selected?.value === opt.value && selected.label === opt.label
            return (
              <label
                key={JSON.stringify([opt.value, opt.label])}
                className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2 text-left text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-600 ${
                  isSelected
                    ? 'border-teal-700 bg-teal-50 text-teal-950'
                    : 'border-stone-200 bg-white text-stone-800 hover:border-stone-300 hover:bg-stone-50'
                }`}
              >
                <input type="radio" name={`question-${instanceId}-${current.order_index}`} value={opt.value} checked={isSelected} disabled={submitting || !!error} onChange={() => selectOption(opt)} className="size-4 shrink-0 accent-teal-700" />
                {opt.label}
              </label>
            )
          })}
        </div>
        {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {currentIdx > 0 && (
            <Button
              type="button"
              variant="ghost"
              disabled={submitting || !!error}
              onClick={() => {
                advancedRef.current = true
                setCurrentIdx(i => Math.max(0, i - 1))
              }}
              className="mr-auto h-11 rounded-full px-4"
            >
              Anterior
            </Button>
          )}
          <Button
            type="button"
            onClick={handleNext}
            disabled={!selected || submitting}
            className="h-11 rounded-full px-5"
          >
            {isLast ? (submitting ? 'Enviando…' : 'Enviar') : 'Siguiente'}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
