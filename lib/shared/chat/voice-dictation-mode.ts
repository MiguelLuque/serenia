/**
 * Modo del dictado por voz (NEXT_PUBLIC_VOICE_DICTATION, fijado al compilar).
 * `local`: solo reconocimiento en el dispositivo. `browser`: permite el
 * servicio de voz del navegador, que puede ser remoto. `off`: sin dictado.
 * Cualquier otro valor equivale a `local`, el modo más privado.
 */
export type VoiceDictationMode = 'local' | 'browser' | 'off'

export function resolveVoiceDictationMode(value: string | undefined): VoiceDictationMode {
  return value === 'off' || value === 'browser' ? value : 'local'
}
