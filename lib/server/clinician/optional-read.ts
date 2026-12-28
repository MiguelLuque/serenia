import 'server-only'

type ReadResult<T> = { data: T[] | null; error: { code?: string; message?: string } | null }

/** `missing`: the table is not migrated yet. `failed`: the person must be told. */
export type OptionalRead<T> = { state: 'ok'; rows: T[] } | { state: 'missing' | 'failed'; rows: [] }

/** PostgREST and Postgres codes for a table that has not been migrated yet. */
const MISSING_TABLE = new Set(['PGRST205', 'PGRST200', '42P01'])

/** Supplementary data must never take the patient file down. */
export async function optionalRead<T>(label: string, read: PromiseLike<ReadResult<T>>): Promise<OptionalRead<T>> {
  try {
    const { data, error } = await read
    if (!error) return { state: 'ok', rows: data ?? [] }
    if (MISSING_TABLE.has(error.code ?? '')) return { state: 'missing', rows: [] }
    console.error(`[clinician] ${label} unavailable`, { code: error.code })
  } catch {
    console.error(`[clinician] ${label} unavailable`)
  }
  return { state: 'failed', rows: [] }
}
