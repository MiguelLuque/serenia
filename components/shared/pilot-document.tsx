import Link from 'next/link'
import type { ReactNode } from 'react'
import { BrandOrb } from '@/components/brand/brand-mark'
import { CURRENT_ACCEPTANCE_VERSION } from '@/lib/shared/onboarding/acceptance'

export function PilotDocument({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-[46rem] px-5 pb-12 text-stone-700">
      <nav className="flex items-center justify-between gap-4 py-6 text-teal-950" aria-label="Principal">
        <Link href="/" className="flex items-center gap-2 text-xl font-semibold"><BrandOrb /> Serenia</Link>
        <Link href="/login" className="py-2 text-sm font-medium underline underline-offset-4">Iniciar sesión</Link>
      </nav>
      <article className="rounded-3xl border border-stone-200 bg-white p-6 leading-relaxed sm:p-10 [&_p+p]:mt-4 [&_h2]:mt-7 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-teal-950">
        <h1 className="landing-serif text-4xl leading-tight text-teal-950 sm:text-5xl">{title}</h1>
        <p className="mt-3 mb-6 wrap-anywhere text-sm text-stone-600">Versión {CURRENT_ACCEPTANCE_VERSION}</p>
        {children}
      </article>
      <nav aria-label="Documentos del piloto" className="mt-6 flex flex-wrap justify-center gap-x-6 text-sm font-medium text-teal-900 underline underline-offset-4">
        <Link className="py-3" href="/">Inicio</Link>
        <Link className="py-3" href="/privacidad">Privacidad</Link>
        <Link className="py-3" href="/terminos">Términos de uso</Link>
      </nav>
    </main>
  )
}
