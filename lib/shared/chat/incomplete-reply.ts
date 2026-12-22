import { SAFETY_RESOURCES } from '@/lib/shared/safety-resources'

// Neutral on purpose: wording that matches textContainsSafetyCheck (such as the
// helpline's full name) would count as a safety screening that never happened.
export const URGENT_HELP_TEXT = `Si necesitas ayuda inmediata, llama al ${SAFETY_RESOURCES.suicide.phone} (gratuito, 24 horas) o al ${SAFETY_RESOURCES.emergency.phone} en caso de emergencia.`
export const INCOMPLETE_REPLY_TEXT = `No he podido completar una respuesta a tu mensaje. Puedes contármelo con otras palabras o hablar de otra cosa. ${URGENT_HELP_TEXT}`

/** True when an assistant message is the fixed text, so it answered nothing. */
export function isIncompleteReply(parts: unknown): boolean {
  return Array.isArray(parts) && parts.some(part => part?.type === 'text' && part.text === INCOMPLETE_REPLY_TEXT)
}
