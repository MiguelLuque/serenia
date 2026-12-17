import Link from 'next/link'
import { LockKeyhole } from 'lucide-react'
import { LoginForm } from '@/components/auth/login-form'
import { isPublicRegistrationEnabled } from '@/lib/shared/auth/registration-policy'

export const metadata = { title: 'Iniciar sesión · Serenia' }

export default function Page() {
  return (
    <>
      <h1 className="landing-serif text-[2.8rem] leading-[1.06] sm:text-5xl">Hola de nuevo</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-stone-600">Inicia sesión para volver a tu espacio.</p>
      <div className="mt-7">
        <LoginForm />
      </div>
      {isPublicRegistrationEnabled() ? (
        <p className="mt-6 text-center text-sm text-stone-600">
          ¿No tienes cuenta?{' '}
          <Link href="/registro" className="font-medium text-teal-800 underline underline-offset-2">Crear cuenta</Link>
        </p>
      ) : (
        <p className="mt-6 flex items-center justify-center gap-2 text-center text-sm text-stone-600">
          <LockKeyhole aria-hidden className="size-4 shrink-0 text-teal-800" />
          Acceso solo por invitación
        </p>
      )}
    </>
  )
}
