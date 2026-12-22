import 'server-only'

type ReadResult<T> = { data: T[] | null; error: { code?: string; message?: string } | null }

/** PostgREST and Postgres codes for a table that has not been migrated yet. */
const MISSING_TABLE = new Set(['PGRST205', 'PGRST200', '42P01'])

/**
 * Supplementary data must never take the patient file down. Returns null when
 * the read is unavailable, which callers show differently from «no data».
 */
export async function optionalRead<T>(label: string, read: PromiseLike<ReadResult<T>>): Promise<T[] | null> {
  try {
    const { data, error } = await read
    if (!error) return data ?? []
    if (!MISSING_TABLE.has(error.code ?? '')) console.error(`[clinician] ${label} unavailable`, { code: error.code })
  } catch {
    console.error(`[clinician] ${label} unavailable`)
  }
  return null
}
