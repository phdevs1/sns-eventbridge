# Fixtures de eventos

JSONs de ejemplo del ciclo de vida de una orden, usados como:

- **Payload de prueba** para los scripts productores (`npm run publish:*`, fases 1–2).
- **Referencia del contrato** (deben validar contra los tipos de `lib/events` y contra
  el Schema Registry de EventBridge).

Se poblarán a partir de la Fase 1 (`order-placed.json`, `payment-failed.json`,
`order-status-changed.json`, ...). En Fase 0 sólo existe este marcador.
