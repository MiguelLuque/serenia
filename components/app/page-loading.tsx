import { Skeleton } from '@/components/ui/skeleton'
import { brandCardClass } from '@/components/brand/styles'
import { CrisisBanner } from '@/components/chat/crisis-banner'

const blockClass = 'motion-reduce:animate-none'

/**
 * Esqueleto de carga de las páginas de la app. Se muestra al instante al
 * navegar, mientras el servidor prepara los datos, para que el cambio de
 * página se note desde el primer momento.
 */
export function PageLoading() {
  return (
    <div className="space-y-8">
      <p role="status" className="sr-only">Cargando…</p>
      <div aria-hidden className="space-y-3">
        <Skeleton className={`h-3 w-28 ${blockClass}`} />
        <Skeleton className={`h-9 w-64 max-w-full ${blockClass}`} />
        <Skeleton className={`h-4 w-80 max-w-full ${blockClass}`} />
      </div>
      <div aria-hidden className={`${brandCardClass} space-y-4 bg-card p-6`}>
        <Skeleton className={`h-5 w-56 max-w-full ${blockClass}`} />
        <Skeleton className={`h-4 w-full ${blockClass}`} />
        <Skeleton className={`h-4 w-2/3 ${blockClass}`} />
      </div>
      <div aria-hidden className={`${brandCardClass} space-y-4 bg-card p-6`}>
        <Skeleton className={`h-5 w-44 max-w-full ${blockClass}`} />
        <Skeleton className={`h-4 w-5/6 ${blockClass}`} />
      </div>
    </div>
  )
}

/** Esqueleto de la pantalla de conversación: misma caja que el chat real. */
export function ChatLoading() {
  return (
    <div
      className="mx-auto flex h-[calc(100dvh-4.5rem)] min-h-[26rem] w-full max-w-2xl flex-col gap-2 max-md:-my-6 md:h-[calc(100dvh-5rem)] md:gap-3"
    >
      <p role="status" className="sr-only">Cargando la conversación…</p>
      <Skeleton aria-hidden className={`h-14 w-full rounded-2xl ${blockClass}`} />
      <div aria-hidden className="flex-1 space-y-3 px-1 py-2">
        <Skeleton className={`h-16 w-3/4 rounded-2xl ${blockClass}`} />
        <Skeleton className={`ml-auto h-12 w-2/3 rounded-2xl ${blockClass}`} />
        <Skeleton className={`h-20 w-4/5 rounded-2xl ${blockClass}`} />
      </div>
      <Skeleton aria-hidden className={`h-14 w-full rounded-2xl ${blockClass}`} />
      {/* La ayuda inmediata se ve también mientras carga la conversación. */}
      <CrisisBanner />
    </div>
  )
}
