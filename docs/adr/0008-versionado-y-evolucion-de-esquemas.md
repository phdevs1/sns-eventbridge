# ADR-0008: Versionado y evolución de esquemas de eventos

- **Estado:** Aceptado
- **Fecha:** 2026-07-13
- **Decisores:** Equipo OrderFlow
- **Fase:** 5

## Contexto

Los eventos son un CONTRATO entre productores y consumidores desacoplados en el tiempo:
cuando cambias la forma de un evento, no puedes desplegar a todos a la vez. Un cambio
mal hecho rompe consumidores en producción de forma silenciosa (empiezan a fallar y los
mensajes caen a la DLQ). Necesitamos una estrategia EXPLÍCITA de evolución, ligada al
Schema Registry (Fase 2) y al contrato de tipos (`lib/events`).

## Decisión

**Regla de oro: sólo cambios COMPATIBLES HACIA ATRÁS por defecto.**

1. **Cambios aditivos** (no rompen): añadir campos NUEVOS y OPCIONALES; nunca renombrar,
   eliminar ni cambiar el tipo/semántica de un campo existente. Ejemplo real del repo:
   `sku?` se añadió a `OrderPlaced` en la Fase 2 como opcional → los consumidores y
   fixtures de la Fase 1 siguieron siendo válidos.
2. **Campo `schemaVersion`** en todo `detail` (entero monotónico). Se incrementa con
   cada cambio aditivo relevante. Permite a un consumidor decidir por versión si hace
   falta.
3. **Consumidores TOLERANTES** (robustness principle): ignoran campos desconocidos y no
   asumen la ausencia de campos opcionales.
4. **Breaking change inevitable** (renombrar/eliminar/cambiar tipo) → NO se muta el
   evento: se publica un **tipo nuevo versionado en el `detail-type`**
   (`OrderPlaced` → `OrderPlaced.v2`). Se mantienen AMBOS un tiempo (dual-publish o
   dual-rule), se migran los consumidores, y luego se retira el viejo. EventBridge lo
   facilita: una regla por versión.
5. **Schema Registry** como fuente de verdad: cada esquema (y su evolución) se registra
   (`lib/stacks/schemas/event-schemas.ts`), sirve de documentación viva y permite
   descubrir/generar bindings. Los esquemas se mantienen sincronizados con `lib/events`.
   Doc: EventBridge User Guide → "Amazon EventBridge schemas". [verificar]

## Alternativas consideradas

- **Mutar el evento in-place** (cambiar el campo y ya): rompe consumidores no
  desplegados; rechazado.
- **Versionar SIEMPRE en el `detail-type`** (incluso para aditivos): correcto pero caro
  (una regla nueva por cada cambio menor); lo reservamos para breaking changes.
- **No versionar** (confiar en que "no cambiará"): siempre cambia; deuda garantizada.

## Consecuencias

- Positivas: los productores evolucionan sin coordinar despliegues; los breaking changes
  son explícitos y con periodo de convivencia; el Registry documenta el contrato.
- Negativas: disciplina (revisar compatibilidad en cada cambio); durante un breaking
  change conviven dos versiones (más reglas/consumidores temporalmente).
- Regla de revisión en PR: "¿este cambio es aditivo? Si no, ¿hay `detail-type` nuevo y
  plan de convivencia?".
