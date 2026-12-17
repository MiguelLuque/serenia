import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { BrandOrb } from '@/components/brand/brand-mark'
import { UrgentHelpText } from '@/components/shared/urgent-help'
import './access.css'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="access-scene flex min-h-svh flex-1 flex-col text-[#173f3c]">
      <header className="flex items-center justify-between gap-2 px-5 py-4 sm:px-10 sm:py-6 lg:px-14">
        <Link href="/" className="flex items-center gap-2.5 text-[1.4rem] font-semibold tracking-tight">
          <BrandOrb className="size-9" />
          Serenia
        </Link>
        <Link href="/" className="inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-sm font-medium hover:underline hover:underline-offset-4">
          <ArrowLeft aria-hidden className="size-4" />
          <span className="max-[360px]:hidden">Volver al inicio</span>
          <span className="min-[360px]:hidden">Inicio</span>
        </Link>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-4 sm:py-8">
        <div className="w-full max-w-[28.5rem] rounded-[1.75rem] border border-white bg-[#fffefa] px-6 py-8 shadow-[0_16px_64px_-18px_#0c3b3838,0_2px_8px_#0c3b3808] sm:px-11 sm:py-11">
          {children}
        </div>
      </main>

      <footer className="access-footer px-5 pb-5 pt-9 text-center text-[13px] leading-relaxed text-white sm:pb-6">
        <p className="mx-auto max-w-[38rem] text-pretty">
          <UrgentHelpText linkClassName="font-semibold underline underline-offset-2" />
        </p>
        <nav aria-label="Legal" className="mt-2 flex items-center justify-center gap-4 text-sm">
          <Link className="py-2 hover:underline" href="/privacidad">Privacidad</Link>
          <span aria-hidden className="size-1 rounded-full bg-white/60" />
          <Link className="py-2 hover:underline" href="/terminos">Términos de uso</Link>
        </nav>
      </footer>
    </div>
  )
}
