import { PilotDocument } from '@/components/shared/pilot-document'
import { resolveVoiceDictationMode } from '@/lib/shared/chat/voice-dictation-mode'

export const metadata = { title: 'Privacidad · Serenia' }

export default function Page() {
  const voiceMode = resolveVoiceDictationMode(process.env.NEXT_PUBLIC_VOICE_DICTATION)
  return (
    <PilotDocument title="Información provisional de privacidad">
      <p>Este borrador técnico para pruebas está pendiente de revisión jurídica y de acuerdos de tratamiento. No constituye una política legal aprobada.</p>
      <h2>Qué datos se utilizan</h2>
      <p>Se procesan datos de cuenta, perfil, mensajes, cuestionarios y evaluaciones, que pueden incluir información sensible de salud. El paciente recibe solo el resumen autorizado. Los informes internos y notas se reservan al contexto clínico autorizado.</p>
      <h2>Dónde se procesan</h2>
      <p>Serenia utiliza Supabase para la autenticación y el almacenamiento. Según la configuración, las solicitudes de IA se envían directamente a OpenAI o a través de Vercel AI Gateway al proveedor configurado. El proveedor efectivo debe verificarse antes del uso.</p>
      <p>El alojamiento y los procesos en segundo plano pueden ejecutarse en Vercel. Los datos enviados a estos servicios salen del dispositivo.</p>
      {voiceMode === 'local' && <p>Si usas el dictado por voz del chat, tu voz se convierte en texto en tu propio dispositivo. Serenia no recibe ni guarda audio: solo el texto que decidas enviar.</p>}
      {voiceMode === 'browser' && <p>Si usas el dictado por voz del chat, tu navegador puede enviar el audio a su propio servicio de voz (por ejemplo, Google o Apple) para convertirlo en texto. Serenia no recibe ni guarda audio: solo el texto que decidas enviar.</p>}
      <h2>Qué queda por confirmar</h2>
      <p>Las ubicaciones, conservación, transferencias, subencargados, base jurídica y derechos deben confirmarse con la configuración y contratos reales. Este borrador no afirma residencia de datos, retención cero ni exclusión de entrenamiento sin verificar esas condiciones.</p>
      <p>Usa solo identidades y contenido ficticios en las pruebas. El responsable, contacto y procedimientos efectivos de derechos deben definirse antes del uso con pacientes reales.</p>
    </PilotDocument>
  )
}
