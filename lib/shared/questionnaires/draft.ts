/**
 * Respuestas de un cuestionario a medias, solo en esta pestaña del navegador
 * (sessionStorage). Evita perderlas al recargar; no sustituye al envío, que es
 * lo único que se guarda y se puntúa.
 */
const PREFIX = 'serenia:cuestionario:'

export type QuestionnaireDraft = Record<number, { value: number; label: string }>

export function readQuestionnaireDraft(instanceId: string): QuestionnaireDraft {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(PREFIX + instanceId) ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) return {}
    const draft: QuestionnaireDraft = {}
    for (const [order, option] of Object.entries(parsed)) {
      if (/^\d+$/.test(order) && typeof option?.value === 'number' && typeof option?.label === 'string') {
        draft[Number(order)] = { value: option.value, label: option.label }
      }
    }
    return draft
  } catch { return {} }
}

export function writeQuestionnaireDraft(instanceId: string, draft: QuestionnaireDraft): void {
  try { window.sessionStorage.setItem(PREFIX + instanceId, JSON.stringify(draft)) } catch { /* Sin almacenamiento se comporta como antes. */ }
}

/** Sin `instanceId` borra todos: se usa al cerrar la sesión de la cuenta. */
export function clearQuestionnaireDrafts(instanceId?: string): void {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (instanceId ? key === PREFIX + instanceId : key.startsWith(PREFIX)) window.sessionStorage.removeItem(key)
    }
  } catch { /* Nada que borrar. */ }
}
