'use client'

import { Printer } from 'lucide-react'
import { brandPrimaryButtonClass } from '@/components/brand/styles'
import { Button } from '@/components/ui/button'

export function PrintButton() {
  return (
    <Button className={brandPrimaryButtonClass} onClick={() => window.print()}>
      <Printer aria-hidden />
      Imprimir o guardar en PDF
    </Button>
  )
}
