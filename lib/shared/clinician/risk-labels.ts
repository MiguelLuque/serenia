import type { Database } from '@/lib/shared/supabase/types'

type Enums = Database['public']['Enums']

export const SEVERITY_LABEL: Record<Enums['risk_severity'], string> = {
  low: 'Baja', moderate: 'Moderada', high: 'Alta', critical: 'Crítica',
}

const RISK_TYPE_LABEL: Record<Enums['risk_type'], string> = {
  suicidal_ideation: 'Ideación suicida', self_harm: 'Autolesión', severe_distress: 'Malestar severo', crisis_other: 'Otra crisis',
}

/** An automatic text match never reads as a confirmed clinical finding. */
export function riskEventLabel(event: { riskType: Enums['risk_type']; provenance: string }): string {
  const recorded = RISK_TYPE_LABEL[event.riskType] ?? event.riskType
  if (event.provenance === 'automatic_lexical') return 'Señal automática de seguridad'
  return event.provenance === 'unknown' ? `Tipo registrado: ${recorded}` : recorded
}
