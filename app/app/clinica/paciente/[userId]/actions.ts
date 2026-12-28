'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createAuthenticatedClient } from '@/lib/server/supabase/server'

const Input = z.object({
  eventId: z.uuid(),
  userId: z.uuid(),
  action: z.enum(['acknowledged', 'reopened']),
  note: z.string().trim().min(3).max(1000),
})

/** The RPC checks the clinician role, that no session is open and the transition. */
export async function reviewRiskEventAction(
  input: z.input<typeof Input>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = Input.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Escribe una nota de entre 3 y 1000 caracteres.' }
  const supabase = await createAuthenticatedClient()
  const { data, error: authError } = await supabase.auth.getUser()
  if (authError || !data?.user) return { ok: false, error: 'Tu sesión ha caducado. Vuelve a entrar.' }
  const { eventId, userId, action, note } = parsed.data
  const { error } = await supabase.rpc('review_risk_event', { p_event_id: eventId, p_action: action, p_note: note })
  if (error) {
    console.error('[reviewRiskEventAction] failed', { code: error.code })
    if (error.message.includes('already changed')) return { ok: false, error: 'La señal ya había cambiado. Recarga la página.' }
    if (error.message.includes('still open')) return { ok: false, error: 'El paciente tiene una sesión abierta. Podrás marcarla cuando se cierre; si la dejó a medias, se cierra sola en el repaso diario.' }
    return { ok: false, error: 'No se pudo guardar la revisión. Vuelve a intentarlo.' }
  }
  revalidatePath('/app')
  revalidatePath('/app/clinica/pacientes')
  revalidatePath(`/app/clinica/paciente/${userId}`)
  return { ok: true }
}
