'use client'

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import type { ChatStatus } from 'ai'
import { ArrowUp, Mic, Square } from 'lucide-react'
import { appendDictation, useVoiceDictation } from './use-voice-dictation'

interface ChatInputProps {
  onSend: (text: string) => void | boolean | Promise<void | boolean>
  status: ChatStatus
  disabled?: boolean
  draft?: { value: string; onChange: Dispatch<SetStateAction<string>> }
}

export function ChatInput({ onSend, status, disabled = false, draft }: ChatInputProps) {
  const [localText, setLocalText] = useState('')
  const text = draft?.value ?? localText
  const setText = draft?.onChange ?? setLocalText
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(false)

  const isDisabled = disabled
  const dictation = useVoiceDictation({ onText: spoken => setText(current => appendDictation(current, spoken)) })
  const listening = dictation.state === 'listening'
  const stopDictation = dictation.stop
  useEffect(() => { if (isDisabled) stopDictation() }, [isDisabled, stopDictation])
  const sendDisabled = isDisabled || sending || (status !== 'ready' && status !== 'error')

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submit()
    }
  }

  async function submit() {
    const value = text.trim()
    if (!value || sendDisabled) return
    setSending(true); setError(false)
    dictation.stop()
    // The active send owns this text; typing now creates a separate draft.
    setText('')
    try {
      const sent = await onSend(value)
      if (sent === false) setText(current => current || value)
    } catch { setText(current => current || value); setError(true) }
    finally { setSending(false) }
  }

  return (
    <div>
      <div className="flex items-end gap-2 rounded-2xl border border-stone-300 bg-white p-2 shadow-[0_1px_3px_rgba(28,25,23,0.06)] transition-colors focus-within:border-teal-600 focus-within:ring-3 focus-within:ring-teal-600/35">
        <Textarea
          aria-label="Mensaje para Serenia"
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder="Escribe un mensaje…"
          onKeyDown={handleKeyDown}
          disabled={isDisabled}
          className="max-h-40 min-h-11 resize-none border-0 bg-transparent px-2 py-2.5 text-base shadow-none focus-visible:ring-0 md:text-[15px] dark:bg-transparent"
        />
        {dictation.state !== 'unsupported' && (
          <button
            type="button"
            onClick={dictation.toggle}
            disabled={isDisabled || dictation.state === 'preparing'}
            aria-pressed={listening}
            aria-label={listening ? 'Detener el dictado' : 'Dictar con la voz'}
            title={listening ? 'Detener el dictado' : 'Dictar con la voz'}
            className={`inline-flex size-11 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:ring-3 focus-visible:ring-teal-600/35 focus-visible:outline-none disabled:opacity-50 ${listening ? 'border-teal-700 bg-teal-700 text-white' : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-100'}`}
          >
            {listening ? <Square aria-hidden className="size-4 fill-current" /> : <Mic aria-hidden className="size-5" />}
          </button>
        )}
        <Button
          type="button"
          onClick={() => void submit()}
          disabled={sendDisabled || !text.trim()}
          className="size-11 shrink-0 rounded-full p-0 shadow-md shadow-teal-900/15 sm:w-auto sm:px-4"
        >
          <ArrowUp aria-hidden className="size-5 sm:size-4" />
          <span className="sr-only sm:not-sr-only">Enviar</span>
        </Button>
      </div>
      {(listening || dictation.message) && (
        <p role="status" className="mt-2 px-2 text-sm text-stone-700">
          {listening
            ? dictation.local
              ? 'Escuchando. Tu voz se convierte en texto en este dispositivo; revisa el texto antes de enviarlo.'
              : 'Escuchando. Tu navegador puede enviar el audio a su servicio de voz para convertirlo en texto; revísalo antes de enviarlo.'
            : dictation.message}
        </p>
      )}
      {error && <p role="alert" className="mt-2 px-2 text-sm text-red-800">No se pudo enviar. Tu texto sigue aquí.</p>}
    </div>
  )
}
