import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import AppLoading from '@/app/app/loading'
import SessionLoading from '@/app/app/sesion/[id]/loading'

describe('pantallas de carga de la app', () => {
  it('anuncia la carga de página a lectores de pantalla', () => {
    const html = renderToStaticMarkup(<AppLoading />)
    expect(html).toContain('role="status"')
    expect(html).toContain('Cargando…')
  })

  it('anuncia la carga de la conversación', () => {
    const html = renderToStaticMarkup(<SessionLoading />)
    expect(html).toContain('role="status"')
    expect(html).toContain('Cargando la conversación…')
  })

  it('mantiene visible la ayuda inmediata mientras carga la conversación', () => {
    const html = renderToStaticMarkup(<SessionLoading />)
    expect(html).toContain('href="tel:024"')
    expect(html).toContain('href="tel:112"')
  })

  it('desactiva la animación con prefers-reduced-motion en cada bloque', () => {
    for (const html of [renderToStaticMarkup(<AppLoading />), renderToStaticMarkup(<SessionLoading />)]) {
      const blocks = html.match(/<div data-slot="skeleton"[^>]*>/g) ?? []
      expect(blocks.length).toBeGreaterThan(0)
      for (const block of blocks) expect(block).toContain('motion-reduce:animate-none')
    }
  })
})

describe('región de las funciones', () => {
  it('se ejecutan en Dublín, junto a la base de datos (eu-west-1)', () => {
    const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'))
    expect(config.regions).toEqual(['dub1'])
  })
})
