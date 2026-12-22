import { Badge } from '@/components/ui/badge'

const RISK_LABEL = {
  watch: { label: 'Vigilar', variant: 'secondary' },
  active: { label: 'Riesgo activo', variant: 'destructive' },
  acute: { label: 'Riesgo agudo', variant: 'destructive' },
} as const

export function RiskStateBadge({ state }: { state: 'none' | keyof typeof RISK_LABEL }) {
  if (state === 'none') return null
  return <Badge variant={RISK_LABEL[state].variant}>{RISK_LABEL[state].label}</Badge>
}
