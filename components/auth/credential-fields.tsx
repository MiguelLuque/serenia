'use client'

import { useState } from 'react'
import { Eye, EyeOff, LockKeyhole, Mail } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authInputClass } from './field-styles'

const iconClass = 'pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-[#56746e]'

export function CredentialFields({ registration = false }: { registration?: boolean }) {
  const [visible, setVisible] = useState(false)
  const [email, setEmail] = useState('')
  const ToggleIcon = visible ? EyeOff : Eye

  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="email">Correo electrónico</Label>
        <div className="relative">
          <Mail aria-hidden className={iconClass} />
          <Input id="email" name="email" type="email" required autoComplete="username"
            autoCapitalize="none" spellCheck={false} placeholder="nombre@ejemplo.com"
            value={email} onChange={event => setEmail(event.target.value)} className={authInputClass} />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="password">Contraseña</Label>
        <div className="relative">
          <LockKeyhole aria-hidden className={iconClass} />
          <Input id="password" name="password" type={visible ? 'text' : 'password'}
            autoComplete={registration ? 'new-password' : 'current-password'}
            aria-describedby={registration ? 'password-guidance' : undefined}
            autoCapitalize="none" autoCorrect="off" spellCheck={false}
            minLength={registration ? 8 : undefined} required className={authInputClass + ' pr-12'} />
          <button type="button" className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-xl text-[#48635f] hover:text-teal-900"
            aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            aria-controls="password" onClick={() => setVisible(value => !value)}>
            <ToggleIcon aria-hidden className="size-5" />
          </button>
        </div>
        {registration && <p id="password-guidance" className="text-sm text-stone-600">
          Mínimo 8 caracteres, una mayúscula y un número.
        </p>}
      </div>
    </>
  )
}
