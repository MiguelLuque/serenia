'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'

const STEPS = [
  'Busca cinco cosas que puedas ver a tu alrededor. Míralas una a una, sin prisa.',
  'Nota cuatro cosas que puedas tocar: la ropa, la silla, el suelo bajo los pies.',
  'Escucha tres sonidos, aunque sean muy leves.',
  'Reconoce dos olores. Si no notas ninguno, piensa en dos que te gusten.',
  'Fíjate en un sabor, o en cómo entra y sale el aire una vez.',
] as const

/** Ejercicio de atención a los sentidos (5-4-3-2-1). Solo empieza si se pide y se puede parar siempre. */
export function GroundingExercise() {
  const [step, setStep] = useState<number | null>(null)
  const textRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (step !== null) textRef.current?.focus({ preventScroll: true }) }, [step])

  if (step === null) {
    return (
      <Button type="button" variant="outline" className="h-11 rounded-full border-stone-300 bg-white px-5" onClick={() => setStep(0)}>
        Volver al presente
      </Button>
    )
  }
  const done = step >= STEPS.length
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      {!done && <p className="text-xs tabular-nums text-muted-foreground">Paso {step + 1} de {STEPS.length}</p>}
      <p ref={textRef} tabIndex={-1} className="max-w-sm text-[15px] leading-relaxed text-stone-800 outline-none">
        {done ? 'Ya está. Quédate un momento así, y sigue cuando quieras.' : STEPS[step]}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {!done && <Button type="button" className="h-11 rounded-full px-5" onClick={() => setStep(step + 1)}>Siguiente</Button>}
        <Button type="button" variant="ghost" className="h-11 rounded-full px-5" onClick={() => setStep(null)}>{done ? 'Cerrar' : 'Parar'}</Button>
      </div>
    </div>
  )
}
