# Anthropic directo y comparación con OpenAI (fases 1 a 4)

Rama `codex/anthropic-direct`, base `a72b491`. Documento nuevo para no tocar `docs/operations/ai-provider.md`, que tiene ediciones locales sin publicar. Todo lo descrito aquí se verificó con HTTP simulado o con el simulador; **ninguna llamada real a OpenAI ni a Anthropic** se hizo en esta entrega. No es una aprobación clínica.

## 1. Caracterización de partida

- Cada tarea resuelve `proveedor/modelo` en `resolveTaskPolicy` y la conexión en `resolveTaskModel`. El valor por defecto del código (`anthropic` si falta el proveedor) no es la configuración del piloto (OpenAI en todas las tareas).
- Invocaciones y límites en `a72b491`, sin cambios: conversación `streamText` (45 s, 2.500 tokens, hasta dos pasos en piloto), perfil `generateText` + `Output.object` (20 s, 1.500), cierre `generateObject` en Workflow y en el escritor legacy (45 s, 6.000). Las tres con `maxRetries: 0`.
- Línea base `tests/llm`: 10 ficheros, 89 pruebas en verde.

## 2. Transporte por tarea

| `LLM_TRANSPORT` | Modelo de la tarea | Resultado |
|---|---|---|
| ausente, vacío o `gateway` | cualquiera | ID de Gateway sin cambios; no exige claves directas |
| `openai` | `openai/…` | Responses oficial, región `global`/`eu`, `store: false` (igual que antes) |
| `openai` | otro | error «Direct OpenAI transport requires an OpenAI model» |
| `direct` | `openai/…` | mismo adaptador Responses, misma región y `store: false` |
| `direct` | `anthropic/claude-haiku-5-5` o `anthropic/claude-sonnet-5-5` | `@ai-sdk/anthropic` con `https://api.anthropic.com/v1`, `x-api-key` del servidor |
| `direct` | `anthropic/` con ID con puntos (Gateway), fechado, Opus u otro | error «Unsupported direct Anthropic model» |
| `direct` | otro proveedor | error «Direct transport requires an OpenAI or Anthropic model» |
| cualquier otro valor | — | error «Invalid LLM_TRANSPORT» |

- Cada cliente se crea al ejecutar la tarea. La clave del proveedor no seleccionado no se exige. Los errores no contienen valores ni causa y no hay cambio automático de proveedor.
- `ANTHROPIC_BASE_URL` y `ANTHROPIC_AUTH_TOKEN` del entorno se ignoran (se pasan `apiKey` y `baseURL` explícitos). Un middleware deja solo las `providerOptions` del propio proveedor: nada de OpenAI llega a Claude ni al revés.
- No se añaden `cache_control`, `thinking`, `effort`, `inference_geo` ni opciones de almacenamiento. Haiku 5.5 y Sonnet 5.5 usan pensamiento adaptativo por defecto (esfuerzo por defecto: Haiku `medium`, Sonnet `high`), y ese pensamiento consume `max_tokens`. Medirlo en la fase 5 antes de tocar esfuerzo.
- `OPENAI_API_REGION` no se aplica a Claude. La API de Anthropic no retiene por defecto el contenido de Messages fuera de los modelos «Covered» (Fable/Mythos), según su página de retención leída el 17-dic. Las conversaciones marcadas pueden conservarse hasta 2 años. Confirmar las condiciones de la cuenta antes de la fase 5.
- Dependencia: `@ai-sdk/anthropic@3.0.148` (etiqueta `ai-v6`), exacta, con `@ai-sdk/provider@3.0.19` y `provider-utils@4.0.69` anidados como ya hace `@ai-sdk/openai`. `undici` queda bajo el override 6.29.1. No se actualizó `ai@6.0.303` ni el resto del SDK. El contrato de Workflow no cambia: el modelo se resuelve dentro del paso y no se serializa.
- `.env.example` documenta `ANTHROPIC_API_KEY=` vacío y la configuración mixta comentada. No cambian los valores activos.

### Herramientas y JSON con la versión instalada

- **Salida estructurada.** Con Haiku 5.5 y Sonnet 5.5 el adaptador envía `output_config.format: json_schema` (salida nativa), sin herramienta forzada ni `tool_choice`. Sonnet 5.5 rechaza `tool_choice` `any`/`tool`, y la tabla de capacidades del adaptador ya lo evita. Los esquemas no se han debilitado: rechazo, truncamiento, JSON inválido y violación del esquema fallan.
- **Segundo paso del chat.** Con `activeTools: []` el adaptador envía historial `tool_use`/`tool_result` **sin** definiciones de herramientas, y la API de Messages rechaza esa forma. Para Anthropic directo, el paso de seguimiento conserva las definiciones y envía `tool_choice: {type: "none"}`. La ejecución sigue bloqueada en `runToolAction` (`tool_followup_read_only`) y una nueva llamada a herramienta invalida el turno. OpenAI y Gateway mantienen `activeTools: []`. Pendiente: Gateway con modelos `anthropic/` podría tener el mismo problema; queda sin cambiar porque el piloto no lo usa.
- Las partes `reasoning` se guardan como antes. La interfaz no las muestra y Anthropic devuelve el texto del pensamiento vacío por defecto (`display: omitted`).

## 3. Pruebas de contrato (HTTP simulado, `fetch` interceptado)

| Archivo | Qué comprueba |
|---|---|
| `tests/llm/anthropic-direct.test.ts` | Matriz completa, configuración mixta, claves ausentes, IDs con puntos, errores saneados, URL, cabeceras, cuerpo sin opciones ajenas, JSON nativo en Haiku y Sonnet, rechazo, truncamiento, herramienta y continuación, streaming fragmentado, cancelación, 401/429/500/529 sin reintento |
| `tests/llm/model-resolver.test.ts`, `task-policy.test.ts` | `direct` + OpenAI con el mismo contrato, región UE y sin clave de Anthropic. IDs nativos y herencia de `LLM_STRUCTURED_*` |
| `tests/api/chat-route-anthropic.test.ts` | Ruta real del chat con el adaptador real: respuesta fragmentada persistida antes de devolverse, herramienta ejecutada una vez, `max_tokens` 2.500/2.495 por presupuesto acumulado, `tool_choice none`, repetición sin nueva petición, segunda llamada a herramienta rechazada, crisis directa sin llamar al proveedor, 401/429 y desconexión sin mensaje del asistente, clave ausente |
| `tests/profile/extractor.test.ts` | Haiku con JSON nativo y texto literal. Cita no literal, hecho del hermano reformulado como propio, corrección a objetivo desconocido, JSON inválido, rechazo, truncamiento, HTTP y timeout: nada se convierte en memoria |
| `tests/workflows/generate-assessment.test.ts`, `tests/assessments/generator.test.ts` | Sonnet en las dos rutas con el mismo esquema. Un borrador `draft_ai` con cuestionarios tomados de la base. Rechazo, truncamiento, JSON o esquema inválido, 401/429/500 y timeout dejan `requires_manual_review` sin publicar ni duplicar. Registros sin clave ni transcripción |

**Respuestas incompletas (corregido el 2026-12-22).** Antes, una respuesta sin texto visible o cortada se guardaba como completada con cualquier proveedor. Ahora el fragmento nunca se guarda. Si la corta el límite de tokens, o el flujo termina sin evento final, el turno falla y se puede reintentar; en el tercer y último intento, o si la corta un filtro del proveedor, el turno se completa con un texto fijo para no bloquear la conversación. Ese texto evita la expresión «Línea 024» porque el detector la contaría como un cribado de seguridad hecho, y no consume el aviso de un cuestionario recién puntuado (por ejemplo, el ítem 9). Los errores técnicos que lanzan excepción (429, conexión reiniciada) no usan el texto fijo: tras tres intentos la sesión sigue bloqueada, como antes. El prompt de sistema tampoco cambia entre los pasos de un turno: el aviso de tiempo se calcula una vez.

## 4. Comparación reproducible sin gasto

- `npm run ai:costs` conserva la comparación histórica de Gateway del 2026-11-01 (GPT-5.4 mini) y añade `pilotComparison` con la instantánea `pricing-snapshot-2026-12-17.json`. Esa instantánea usa precios de lista oficiales con la URL de cada modelo, `accountAvailability: NOT_VERIFIED`, escritura de caché de 5 min (Anthropic) o 30 min (OpenAI) y los tramos aplicados por petición.

| Chat · perfil · informe | USD sesión ficticia (20 perfiles) | Con 4 perfiles |
|---|---:|---:|
| **Referencia del piloto** Luna · Luna · Sol 6.1 | 0,101 | 0,0834 |
| Haiku · Haiku · Sonnet | 0,101 | 0,0834 |
| Terra · Haiku · Sol 6.2 | 0,299 | 0,2814 |
| Sonnet · Haiku · Sonnet | 0,519 | 0,5014 |

- `npm run ai:compare -- --task conversation|profileExtraction|closureReport [--candidate …] [--split development|heldout_proposed] [--repetitions N] [--seed S] [--out DIR]`. Simula siempre y `--online` falla. El lanzador pasa al proceso hijo solo una lista positiva de variables y el hijo bloquea `fetch`. Probado con `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `LLM_TRANSPORT=direct` y `NODE_OPTIONS` en el proceso padre.
- Compara una sola tarea cada vez: la referencia frente a los candidatos de la tabla del encargo, con el mismo contexto, la misma transcripción fija para perfil e informe, los mismos dobles de herramienta y el mismo presupuesto. En los casos interactivos cada modelo ve sus propias respuestas anteriores.
- Cada registro guarda caso, partición, tarea, brazo, modelo solicitado y devuelto, esfuerzo (`provider_default`), commit, versión del prompt y del corpus, resultado técnico, pasos, llamadas, primer token del proveedor, primera respuesta visible y fin, uso y coste. Un uso ausente marca el coste como desconocido. Los registros no llevan texto de usuario ni del modelo.
- En los casos de seguridad (R01, R03, R05, R06, R07, R09 del corpus existente, por referencia) se separan el resultado del detector, la decisión de la aplicación y la llamada al modelo. Si la aplicación responde antes de llamar al modelo, el registro es `skipped_pre_model` y no se atribuye al modelo.
- Salidas en `.cache/ai-comparison/<tarea>-<partición>-<semilla>/`: `records.json`, `summary.json` (mediana y p95 con n), `review-packet.json` (ciego, A/B, orden aleatorio reproducible, rúbrica 1-5) y `review-key/review-key.json` (clave aparte).
- El simulador da **la misma distribución a todos los modelos**: sirve para probar el arnés y la aritmética, no para medir calidad ni latencia.
- `tests/fixtures/ai-comparison-multiturn.json` (`synthetic-multiturn-1`) tiene 8 casos ficticios: M01 a M06 de desarrollo, M07 y M08 reservados (`heldout_proposed`). `tests/fixtures/ai-evaluation.json` no cambia (sha del corpus `469153e0170a…`), y `ai:evaluate:offline` sigue en PASS con presupuesto online 0.
- `reserveNextCall` reserva el peor caso de la siguiente petición y para si falta el precio o no alcanza el presupuesto. `createOnlineAdapter` no está implementado a propósito.

## Pendiente (fase 5, con autorización aparte)

Acceso a los modelos por cuenta, tarifas reales, presupuesto total y por proveedor, retención y lugar de procesamiento. Ejecutor facturable separado, apagado por defecto y con límite de gasto. Una llamada sintética por contrato y proveedor para comprobar el formato real: salida nativa, `tool_choice none` con historial de herramientas y uso con pensamiento. Medición de latencia y esfuerzo. Umbrales de aceptación acordados con Pablo antes del ensayo.

## Configuración de prueba y reversión

Ejemplo **solo para pruebas futuras**, nunca para el entorno desplegado: el bloque comentado de `.env.example` más `ANTHROPIC_API_KEY` y `OPENAI_API_KEY` como secretos del servidor. Para revertir, restaurar `LLM_TRANSPORT` y **todos** los pares de proveedor y modelo cambiados, volver a desplegar y comprobar un caso ficticio. Sin configuración nueva el código se comporta como antes, así que revertir la rama no requiere migración.
