'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { registerAction } from '@/app/(auth)/actions'
import { Button } from '@/components/ui/button'
import { CredentialFields } from './credential-fields'
import { LoaderCircle } from 'lucide-react'
import { authButtonClass, authErrorClass } from '@/components/auth/field-styles'

export function RegisterForm() {
  const [state, formAction, pending] = useActionState(registerAction, undefined)

  return (
    <form action={formAction} className="space-y-5">
      {state?.error && (
        <div
          role="alert"
          tabIndex={-1}
          autoFocus
          className={authErrorClass}
        >
          {state.error}
        </div>
      )}
      <CredentialFields registration />
      <label className="flex items-start gap-3 rounded-xl border border-stone-200 bg-white/70 p-3.5 text-sm leading-relaxed text-stone-600">
        <input type="checkbox" name="consent" required className="mt-1 size-4 shrink-0 accent-teal-700" />
        <span>Entiendo que es un entorno de pruebas con <Link href="/terminos" target="_blank" rel="noopener" className="underline">borrador técnico de uso<span className="sr-only"> (se abre en otra pestaña)</span></Link> e <Link href="/privacidad" target="_blank" rel="noopener" className="underline">información provisional de privacidad<span className="sr-only"> (se abre en otra pestaña)</span></Link>. La aceptación vigente se completa en el perfil.</span>
      </label>
      <Button type="submit" disabled={pending} className={authButtonClass}>
        {pending && <LoaderCircle aria-hidden className="size-4 animate-spin" />}
        {pending ? 'Creando…' : 'Crear cuenta'}
      </Button>
    </form>
  )
}
