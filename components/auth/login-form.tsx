'use client'

import { useActionState } from 'react'
import { loginAction } from '@/app/(auth)/actions'
import { Button } from '@/components/ui/button'
import { CredentialFields } from './credential-fields'
import { LoaderCircle } from 'lucide-react'
import { authButtonClass, authErrorClass } from '@/components/auth/field-styles'

export function LoginForm() {
  const [state, formAction, pending] = useActionState(loginAction, undefined)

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
      <CredentialFields />
      <Button type="submit" disabled={pending} className={authButtonClass}>
        {pending && <LoaderCircle aria-hidden className="size-4 animate-spin" />}
        {pending ? 'Entrando…' : 'Iniciar sesión'}
      </Button>
    </form>
  )
}
