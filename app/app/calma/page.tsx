import { PageHeader } from '@/components/brand/page-header'
import { brandCardClass } from '@/components/brand/styles'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { BreathingExercise } from '@/components/chat/breathing-exercise'
import { GroundingExercise } from '@/components/patient/grounding-exercise'
import { UrgentHelpText } from '@/components/shared/urgent-help'

export const metadata = { title: 'Un momento de calma · Serenia' }

export default function CalmaPage() {
  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Entre sesiones"
        title="Un momento de calma"
        description="Dos ejercicios breves para cuando quieras bajar el ritmo. No se guarda nada. Si alguno te incomoda, para cuando quieras."
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Card className={brandCardClass}>
          <CardHeader>
            <CardTitle>Respirar despacio</CardTitle>
            <CardDescription>Un minuto, siguiendo el ritmo de un círculo.</CardDescription>
          </CardHeader>
          <CardContent className="flex min-h-40 items-center justify-center text-center"><BreathingExercise /></CardContent>
        </Card>
        <Card className={brandCardClass}>
          <CardHeader>
            <CardTitle>Atención a los sentidos</CardTitle>
            <CardDescription>Cinco pasos para llevar la atención a lo que tienes alrededor.</CardDescription>
          </CardHeader>
          <CardContent className="flex min-h-40 items-center justify-center text-center"><GroundingExercise /></CardContent>
        </Card>
      </div>
      <p className="px-1 text-sm leading-relaxed text-muted-foreground">
        <UrgentHelpText linkClassName="font-semibold underline underline-offset-2" />
      </p>
    </div>
  )
}
