// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatInput } from '@/components/chat/chat-input'
import { appendDictation, DICTATION_IDLE_MS } from '@/components/chat/use-voice-dictation'
import { resolveVoiceDictationMode } from '@/lib/shared/chat/voice-dictation-mode'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

type Availability = 'available' | 'downloadable' | 'unavailable'
function stubRecognition(options: { availability?: Availability; onDeviceApi?: boolean; install?: boolean | Promise<boolean> } = {}) {
  const instances: FakeRecognition[] = []
  class FakeRecognition {
    static available = options.onDeviceApi === false ? undefined : vi.fn(async () => options.availability ?? 'available')
    static install = vi.fn(async () => await (options.install ?? true))
    lang = ''; continuous = false; interimResults = true; processLocally = false
    onresult: ((event: unknown) => void) | null = null
    onerror: ((event: { error: string }) => void) | null = null
    onend: (() => void) | null = null
    start = vi.fn()
    stop = vi.fn(() => this.onend?.())
    abort = vi.fn(() => this.onend?.())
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
    await waitFor(() => expect(instances[0].abort).toHaveBeenCalled())
  })

  it('un resultado tardío tras enviar no sustituye al mensaje si el envío no se admite', async () => {
    const { instances } = stubRecognition()
    render(<ChatInput status="ready" onSend={async () => false} />)
    const input = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.click(await screen.findByRole('button', { name: 'Dictar con la voz' }))
    await screen.findByRole('button', { name: 'Detener el dictado' })
    act(() => instances[0].say('necesito ayuda inmediata'))
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }))
    act(() => instances[0].say('fragmento tardío'))
    await waitFor(() => expect(input.value).toBe('Necesito ayuda inmediata'))
  })

  it('no abre el micrófono si la pantalla se cierra o se deshabilita mientras se prepara el idioma', async () => {
    for (const ending of ['unmount', 'disable'] as const) {
      let finishInstall: (ok: boolean) => void = () => {}
      const { instances } = stubRecognition({ availability: 'downloadable', install: new Promise<boolean>(resolve => { finishInstall = resolve }) })
      const view = render(<ChatInput status="ready" onSend={vi.fn()} />)
      fireEvent.click(await screen.findByRole('button', { name: 'Dictar con la voz' }))
      await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Preparando el dictado'))
      if (ending === 'unmount') view.unmount()
      else view.rerender(<ChatInput status="ready" disabled onSend={vi.fn()} />)
      await act(async () => { finishInstall(true); await Promise.resolve() })
      expect(instances).toHaveLength(0)
      cleanup(); vi.unstubAllGlobals()
    }
  })

  it('un doble toque no crea dos reconocedores', async () => {
    const { instances } = stubRecognition()
    render(<ChatInput status="ready" onSend={vi.fn()} />)
    const mic = await screen.findByRole('button', { name: 'Dictar con la voz' })
    fireEvent.click(mic); fireEvent.click(mic)
    await screen.findByRole('button', { name: 'Detener el dictado' })
    expect(instances).toHaveLength(1)
  })

  it('se detiene solo tras un rato sin oír nada y al ocultar la pestaña', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { instances } = stubRecognition()
      render(<ChatInput status="ready" onSend={vi.fn()} />)
      fireEvent.click(await screen.findByRole('button', { name: 'Dictar con la voz' }))
      await screen.findByRole('button', { name: 'Detener el dictado' })
      act(() => { vi.advanceTimersByTime(DICTATION_IDLE_MS + 1) })
      expect(instances[0].abort).toHaveBeenCalled()
      expect(screen.getByRole('status').textContent).toContain('sin oír nada')
      fireEvent.click(screen.getByRole('button', { name: 'Dictar con la voz' }))
      await screen.findByRole('button', { name: 'Detener el dictado' })
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(instances[1].abort).toHaveBeenCalled()
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
      vi.useRealTimers()
    }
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

describe('dictado por voz en /privacidad', () => {
  it.each([
    ['local', 'en tu propio dispositivo', true],
    ['browser', 'puede enviar el audio a su propio servicio de voz', true],
    ['off', 'dictado por voz', false],
  ])('modo %s', async (mode, text, present) => {
    vi.stubEnv('NEXT_PUBLIC_VOICE_DICTATION', mode)
    const { default: Page } = await import('@/app/privacidad/page')
    const { container } = render(<Page />)
    expect(container.textContent?.includes(text)).toBe(present)
    if (mode !== 'local') expect(container.textContent).not.toContain('en tu propio dispositivo')
  })
})
