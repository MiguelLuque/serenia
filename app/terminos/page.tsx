import { PilotDocument } from '@/components/shared/pilot-document'
import { UrgentHelpText } from '@/components/shared/urgent-help'

export const metadata = { title: 'Términos de uso · Serenia' }

export default function Page() {
  return (
    <PilotDocument title="Borrador técnico de uso">
      <p>Documento provisional para pruebas. Los términos legales y el lanzamiento están pendientes de aprobación.</p>
      <h2>Alcance del piloto</h2>
      <p>Serenia ofrece conversaciones con IA que puede cometer errores. No sustituye una evaluación ni atención sanitaria. No hay revisión humana inmediata o continua garantizada.</p>
      <p>Acceso de prueba para personas de 18 años o más.</p>
      <h2>Ayuda inmediata</h2>
      <p><UrgentHelpText linkClassName="font-semibold text-teal-800 underline underline-offset-2" /></p>
      <h2>Aceptación</h2>
      <p>La aceptación registrada incluye fecha y versión. El uso real requiere aprobar términos, responsabilidades, disponibilidad clínica y condiciones de tratamiento antes del lanzamiento.</p>
    </PilotDocument>
  )
}
