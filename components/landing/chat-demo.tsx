'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { BrandOrb } from '@/components/brand/brand-mark'

const examples = [
  [
    'Por la noche sigo dándole vueltas al trabajo.',
    '¿Qué es lo que más te cuesta dejar para mañana?',
    'Me preocupa haber olvidado algo importante.',
    'Si te parece, podemos elegir una de esas preocupaciones y ver qué necesitas para poder dejarla por hoy.',
  ],
  [
    'Hoy prefiero hablar de mi familia.',
    'Claro. ¿Qué te gustaría contarme?',
    'Discutí con mi hermana. Ahora mismo solo quiero desahogarme.',
    'Te escucho. Puedes empezar por la parte de la discusión que más te ha afectado.',
  ],
  [
    'Llevo dos semanas con poca energía.',
    'Podemos usar un cuestionario breve para explorar cómo te has sentido estos días. ¿Te apetece?',
    'Hoy no. Prefiero seguir hablando.',
    'De acuerdo. ¿En qué momento del día notas más esa falta de energía?',
  ],
]

export function ChatDemo() {
  const [index, setIndex] = useState(0)
  return (
    <section id="ejemplo" tabIndex={-1} aria-label="Ejemplos de conversación" className="scroll-mt-6 mx-auto w-full max-w-[30rem] rounded-3xl border border-[#cfdfd9] bg-[#f2f7f4] p-4 sm:p-6">
      <div className="flex items-center gap-2 font-semibold text-teal-950">
        <BrandOrb className="size-8" /> Serenia
        <span className="ml-auto text-xs font-medium text-stone-600">Ejemplo ficticio</span>
      </div>
      <div className="mt-3 flex items-center justify-between border-b border-teal-900/15 pb-2 text-sm text-teal-950">
        <p>Ejemplo {index + 1} de {examples.length}</p>
        <div className="flex gap-2">
          {[-1, 1].map(delta => {
            const Icon = delta < 0 ? ChevronLeft : ChevronRight
            return (
              <button key={delta} type="button" className="grid size-11 place-items-center rounded-full border border-teal-900/25 bg-white hover:bg-teal-50"
                aria-label={delta < 0 ? 'Ejemplo anterior' : 'Ejemplo siguiente'}
                onClick={() => setIndex(current => (current + delta + examples.length) % examples.length)}>
                <Icon aria-hidden className="size-5" />
              </button>
            )
          })}
        </div>
      </div>
      <div aria-live="polite" aria-atomic="true" className="mt-4 space-y-3">
        {examples[index].map((text, i) => (
          <p key={text} className={`w-fit max-w-[90%] rounded-2xl px-4 py-3 text-[15px] leading-relaxed ${i % 2 === 0
            ? 'ml-auto rounded-br-sm bg-[#11655e] text-white'
            : 'rounded-bl-sm bg-white text-stone-800 shadow-xs'}`}>
            <span className="sr-only">{i % 2 === 0 ? 'Persona. ' : 'Serenia. '}</span>{text}
          </p>
        ))}
      </div>
    </section>
  )
}
