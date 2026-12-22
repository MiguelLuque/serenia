import { beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ role: 'patient', user: { id: 'u' } as { id: string } | null }))
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`) } }))
vi.mock('@/lib/server/supabase/server', () => ({ createAuthenticatedClient: async () => ({
  auth: { getUser: async () => ({ data: { user: state.user } }) },
  from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { role: state.role }, error: null }) }) }) }),
}) }))
import ClinicLayout from '@/app/app/clinica/layout'

beforeEach(() => { state.user = { id: 'u' } })

it('solo deja entrar al panel clínico a profesionales', async () => {
  state.role = 'patient'
  await expect(ClinicLayout({ children: 'panel' })).rejects.toThrow('redirect:/app')
  state.role = 'clinician'
  await expect(ClinicLayout({ children: 'panel' })).resolves.toBe('panel')
  state.user = null
  await expect(ClinicLayout({ children: 'panel' })).rejects.toThrow('redirect:/login')
})
