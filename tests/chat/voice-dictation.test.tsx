// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatInput } from '@/components/chat/chat-input'
import { appendDictation, resolveVoiceDictationMode } from '@/components/chat/use-voice-dictation'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

type Availability = 'available' | 'downloadable' | 'unavailable'
function stubRecognition(options: { availability?: Availability; onDeviceApi?: boolean; install?: boolean } = {}) {
  const instances: FakeRecognition[] = []
  class FakeRecognition {
    static available = options.onDeviceApi === false ? undefined : vi.fn(async () => options.availability ?? 'available')
    static install = vi.fn(async () => options.install ?? true)
    lang = ''; continuous = false; interimResults = true; processLocally = false
    onresult: ((event: unknown) => void) | null = null
    onerror: ((event: { error: string }) => void) | null = null
    onend: (() => void) | null = null
    start = vi.fn()
    stop = vi.fn(() => this.onend?.())
    abort = vi.fn()
    constructor() { instances.push(this) }
    say(transcript: string, isFinal = true) {
      this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] })
    }
  }
  if (options.onDeviceApi === false) delete (FakeRecognition.prototype as { processLocally?: boolean }).processLocally
  else Object.defineProperty(FakeRecognition.prototype, 'processLocally', { value: false, writable: true })
  vi.stubGlobal('SpeechRecognition', FakeRecognition)
  return { instances, FakeRecognition }
}

describe('dictado por voz', () => {
  it('no muestra el micrófono si el navegador no tiene reconocimiento de voz', async () => {
    render(<ChatInput status="ready" onSend={vi.fn()} />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Dictar con la voz' })).toBeNull()
  })

  it('en modo local oculta el micrófono cuando el reconocimiento solo es remoto', async () => {
    stubRecognition({ onDeviceApi: false })
    render(<ChatInput status="ready" onSend={vi.fn()} />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Dictar con la voz' })).toBeNull()
  })

  it('dicta en el dispositivo, añade el texto al borrador y no lo envía solo', async () => {
    const { instances } = stubRecognition()
    const onSend = vi.fn()
    render(<ChatInput status="ready" onSend={onSend} />)
    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'Hoy' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Dictar con la voz' }))
    await screen.findByRole('button', { name: 'Detener el dictado' })
    expect(instances[0]).toMatchObject({ lang: 'es-ES', processLocally: true, continuous: true })
    expect(screen.getByRole('status').textContent).toContain('en este dispositivo')
    act(() => instances[0].say('borrador intermedio', false))
    expect(input.value).toBe('Hoy')
    act(() => instances[0].say(' he dormido mal '))
    expect(input.value).toBe('Hoy he dormido mal')
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Detener el dictado' }))
    await screen.findByRole('button', { name: 'Dictar con la voz' })
    expect(input.value).toBe('Hoy he dormido mal')
  })

  it('detiene el dictado al enviar el mensaje', async () => {
    const { instances } = stubRecognition()
    render(<ChatInput status="ready" onSend={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Dictar con la voz' }))
    await screen.findByRole('button', { name: 'Detener el dictado' })
    act(() => instances[0].say('necesito hablar'))
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    await waitFor(() => expect(instances[0].stop).toHaveBeenCalled())
  })

  it('instala el idioma en el dispositivo la primera vez y avisa si no se puede', async () => {
    const { instances, FakeRecognition } = stubRecognition({ availability: 'downloadable', install: false })
    render(<ChatInput status="ready" onSend={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Dictar con la voz' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('No se pudo preparar el dictado'))
    expect(FakeRecognition.install).toHaveBeenCalledWith({ langs: ['es-ES'], processLocally: true })
    expect(instances).toHaveLength(0)
  })

  it('explica el permiso de micrófono denegado sin perder el texto', async () => {
    const { instances } = stubRecognition()
    render(<ChatInput status="ready" onSend={vi.fn()} />)
    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'Texto escrito' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Dictar con la voz' }))
    await screen.findByRole('button', { name: 'Detener el dictado' })
    act(() => { instances[0].onerror?.({ error: 'not-allowed' }); instances[0].onend?.() })
    expect(screen.getByRole('status').textContent).toContain('permiso para usar el micrófono')
    expect(input.value).toBe('Texto escrito')
  })

  it('el modo browser permite el servicio remoto y lo avisa', async () => {
    vi.stubEnv('NEXT_PUBLIC_VOICE_DICTATION', 'browser')
    const { instances } = stubRecognition({ onDeviceApi: false })
    render(<ChatInput status="ready" onSend={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Dictar con la voz' }))
    await screen.findByRole('button', { name: 'Detener el dictado' })
    expect(instances[0].processLocally).toBe(false)
    expect(screen.getByRole('status').textContent).toContain('puede enviar el audio')
  })

  it('el modo off desactiva el dictado', async () => {
    vi.stubEnv('NEXT_PUBLIC_VOICE_DICTATION', 'off')
    stubRecognition()
    render(<ChatInput status="ready" onSend={vi.fn()} />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Dictar con la voz' })).toBeNull()
  })

  it('resuelve el modo y une el texto dictado', () => {
    expect(resolveVoiceDictationMode(undefined)).toBe('local')
    expect(resolveVoiceDictationMode('cualquier-cosa')).toBe('local')
    expect(resolveVoiceDictationMode('browser')).toBe('browser')
    expect(appendDictation('', 'hola qué tal')).toBe('Hola qué tal')
    expect(appendDictation('Hola. ', 'sigo aquí')).toBe('Hola. sigo aquí')
    expect(appendDictation('Hola', '   ')).toBe('Hola')
  })
})
