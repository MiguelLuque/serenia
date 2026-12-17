import type { ReactNode } from 'react'

// Los modelos a veces resaltan con Markdown en línea (**negrita**, *cursiva*).
// Solo se interpretan esas dos marcas, sin HTML, para que el texto del chat
// nunca se pinte con los asteriscos literales. La cursiva puede ir dentro de
// la negrita (**muy *bien*** o ***fuerte***). Una marca sin cerrar (por
// ejemplo, mientras llega el mensaje) se deja tal cual.
const INLINE_MARK = /\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)|(?<![\w*])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![\w*])/g

export function renderInlineFormat(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let last = 0
  let key = 0
  for (const match of text.matchAll(INLINE_MARK)) {
    const start = match.index ?? 0
    if (start > last) nodes.push(text.slice(last, start))
    if (match[1] !== undefined) {
      nodes.push(<strong key={key++} className="font-semibold">{renderInlineFormat(match[1])}</strong>)
    } else {
      nodes.push(<em key={key++}>{match[2]}</em>)
    }
    last = start + match[0].length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}
