import { cn } from '@/lib/shared/utils'

/** El sol y su reflejo en el lago. Siempre acompaña a texto. */
export function BrandOrb({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 40 40" className={cn('inline-block size-7 shrink-0', className)}>
      <circle cx="20" cy="20" r="20" fill="#12635e" />
      <path d="M10 20a10 10 0 0 1 20 0Z" fill="#ffe5b6" />
      <path d="M5 22q6-2 15 0t15 0M9 26q6-1.6 11 0t11 0M15 30h10" stroke="#e0f6ea" strokeWidth="1.8" strokeLinecap="round" fill="none" />
    </svg>
  )
}
