import type { ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { createAuthenticatedClient } from '@/lib/server/supabase/server'

/** RLS already hides other people's data; this keeps patients out of the panel itself. */
export default async function ClinicLayout({ children }: { children: ReactNode }) {
  const supabase = await createAuthenticatedClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile, error } = await supabase.from('user_profiles').select('role').eq('user_id', user.id).single()
  if (error) throw error
  if (profile.role !== 'clinician') redirect('/app')
  return children
}
