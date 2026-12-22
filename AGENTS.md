<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

Supabase changes follow `docs/operations/supabase.md` (official skills pinned by commit, isolated local CLI and fail-closed gates). Dependency/build acceptance follows `docs/operations/dependency-gates.md`.

## Cómo trabajar en Serenia

- App de apoyo psicológico con pacientes en piloto. Lo desplegado debe funcionar siempre.
- Las migraciones se aplican antes que el código, así que cada una tiene que ser compatible con lo que ya está en producción.
- Los cambios clínicos en `docs/agents/prompts/` los revisa Pablo y se anotan en `docs/agents/changelog.md`.
- Ejecuta las pruebas de lo que has cambiado, una vez, y la suite completa una vez al final. No repitas pruebas que ya pasan si no ha cambiado nada.
- En migraciones, permisos y detección de crisis, comprueba todo lo que haga falta.
- Haz lo que se pide. Si ves otras mejoras, apúntalas al final sin hacerlas.
- Contrasta lo que digan otros agentes antes de aplicarlo o descartarlo. Un hallazgo bloqueante de seguridad clínica o de datos solo se descarta con evidencia.
- `rtk` es una herramienta local: si no está instalada, usa el mismo comando sin ese prefijo.
- `db:test` y `chronology:test` necesitan Docker. Si no lo hay, dilo y míralo en la CI.
