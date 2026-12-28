import type { ReactNode } from 'react'
import { requireClinician } from '@/lib/server/clinician/require-clinician'

/** RLS already hides other people's data; this keeps patients out of the panel itself. */
export default async function ClinicLayout({ children }: { children: ReactNode }) {
  await requireClinician()
  return children
}
