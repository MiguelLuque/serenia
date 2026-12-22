import 'server-only'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { createAuthenticatedClient } from '@/lib/server/supabase/server'

/**
 * Every page of the panel calls this, not only the layout: Next does not run a
 * layout again on navigation, and it does not stop the page from rendering.
 * `cache` makes the layout and the page share one check per request.
 */
export const requireClinician = cache(async () => {
  const supabase = await createAuthenticatedClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const { data: profile, error } = await supabase.from('user_profiles').select('role').eq('user_id', user.id).single()
  if (error) throw error
  if (profile.role !== 'clinician') redirect('/app')
  return supabase
})
