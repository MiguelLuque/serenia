'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Dictado por voz para el chat.
 *
 * Modos (NEXT_PUBLIC_VOICE_DICTATION, se fija al compilar):
 * - `local` (por defecto): solo reconocimiento en el dispositivo. El audio no
 *   sale del navegador. Si el navegador no lo ofrece para español, el botón
 *   no aparece.
 * - `browser`: usa el reconocimiento del navegador aunque sea remoto (Chrome y
 *   Safari pueden enviar el audio a Google o Apple). Requiere reflejarlo antes
 *   en la política de privacidad.
 * - `off`: sin dictado.
 *
 * El texto dictado solo se añade al borrador: nunca se envía solo, así que pasa
 * por las mismas comprobaciones de seguridad que un mensaje escrito.
 */
export type VoiceDictationMode = 'local' | 'browser' | 'off'
export type VoiceDictationState = 'unsupported' | 'idle' | 'preparing' | 'listening'

const LANG = 'es-ES'

type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable'
interface RecognitionResultEvent { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  processLocally?: boolean
  onresult: ((event: RecognitionResultEvent) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
interface RecognitionConstructor {
  new (): Recognition
  prototype: Recognition
  available?: (options: { langs: string[]; processLocally?: boolean }) => Promise<Availability>
  install?: (options: { langs: string[]; processLocally?: boolean }) => Promise<boolean>
}

export function resolveVoiceDictationMode(value: string | undefined): VoiceDictationMode {
  return value === 'off' || value === 'browser' ? value : 'local'
}

function getConstructor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  const scope = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

async function localAvailability(ctor: RecognitionConstructor): Promise<Availability> {
  if (typeof ctor.available !== 'function' || !('processLocally' in ctor.prototype)) return 'unavailable'
  try { return await ctor.available({ langs: [LANG], processLocally: true }) }
  catch { return 'unavailable' }
}

/** Joins dictated speech to the existing draft without touching what was typed. */
export function appendDictation(current: string, spoken: string): string {
  const addition = spoken.trim()
  if (!addition) return current
  if (!current.trim()) return addition.charAt(0).toUpperCase() + addition.slice(1)
  return `${current.replace(/\s+$/, '')} ${addition}`
}

export function useVoiceDictation({ onText, mode = resolveVoiceDictationMode(process.env.NEXT_PUBLIC_VOICE_DICTATION) }: { onText: (spoken: string) => void; mode?: VoiceDictationMode }) {
  const [state, setState] = useState<VoiceDictationState>('unsupported')
  const [message, setMessage] = useState<string | null>(null)
  const [local, setLocal] = useState(mode === 'local')
  const recognitionRef = useRef<Recognition | null>(null)
  const onTextRef = useRef(onText)
  useEffect(() => { onTextRef.current = onText }, [onText])

  useEffect(() => {
    let cancelled = false
    const ctor = mode === 'off' ? null : getConstructor()
    if (!ctor) return
    void localAvailability(ctor).then(availability => {
      if (cancelled) return
      const onDevice = availability !== 'unavailable'
      if (mode === 'local' && !onDevice) return
      setLocal(onDevice)
      setState('idle')
    })
    return () => { cancelled = true; recognitionRef.current?.abort(); recognitionRef.current = null }
  }, [mode])

  const stop = useCallback(() => {
    recognitionRef.current?.stop()
  }, [])

  const start = useCallback(async () => {
    const ctor = getConstructor()
    if (!ctor || recognitionRef.current) return
    setMessage(null)
    let onDevice = false
    const availability = await localAvailability(ctor)
    if (availability === 'downloadable' || availability === 'downloading') {
      setState('preparing')
      setMessage('Preparando el dictado en español en tu dispositivo. Puede tardar un poco la primera vez.')
      let installed = false
      try { installed = await ctor.install?.({ langs: [LANG], processLocally: true }) ?? false } catch { installed = false }
      if (!installed && mode === 'local') {
        setState('idle')
        setMessage('No se pudo preparar el dictado en este dispositivo. Puedes escribir el mensaje.')
        return
      }
      onDevice = installed
    } else onDevice = availability === 'available'
    if (!onDevice && mode === 'local') {
      setState('idle')
      setMessage('El dictado no está disponible en este dispositivo. Puedes escribir el mensaje.')
      return
    }
    const recognition = new ctor()
    recognition.lang = LANG
    recognition.continuous = true
    recognition.interimResults = false
    // In local mode the browser must refuse rather than fall back to a remote service.
    if (onDevice) recognition.processLocally = true
    recognition.onresult = event => {
      let spoken = ''
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const result = event.results[index]
        if (result.isFinal) spoken += result[0]?.transcript ?? ''
      }
      if (spoken.trim()) onTextRef.current(spoken)
    }
    recognition.onerror = event => {
      if (event.error === 'no-speech' || event.error === 'aborted') return
      setMessage(event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? 'El navegador no tiene permiso para usar el micrófono. Puedes activarlo en los ajustes del sitio o escribir el mensaje.'
        : 'El dictado se ha interrumpido. Tu texto sigue aquí; puedes volver a intentarlo o escribir.')
    }
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null
      setState('idle')
    }
    recognitionRef.current = recognition
    setLocal(onDevice)
    try {
      recognition.start()
      setState('listening')
      setMessage(null)
    } catch {
      recognitionRef.current = null
      setState('idle')
      setMessage('No se pudo iniciar el dictado. Puedes escribir el mensaje.')
    }
  }, [mode])

  const toggle = useCallback(() => {
    if (recognitionRef.current) stop()
    else void start()
  }, [start, stop])

  return { state, message, local, toggle, stop }
}
