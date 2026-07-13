# ADR-0005: Frontera EventBridge vs SNS (¿por qué cada uno dónde está?)

- **Estado:** Aceptado
- **Fecha:** 2026-07-13
- **Decisores:** Equipo OrderFlow
- **Fase:** 3

## Contexto

El sistema tiene DOS fronteras donde SNS y EventBridge compiten y hay que justificar
la elección explícitamente:

- **Frontera A — Ingesta y enrutamiento**: productores (app + SaaS de pagos) → ¿bus de
  EventBridge o topic de SNS?
- **Frontera B — Fan-out**: cuando `OrderPlaced` debe llegar a MUCHOS consumidores
  (inventario, facturación, email, analytics) → ¿más targets de EventBridge o un topic
  de SNS con fan-out a colas?

Ambos servicios entregan at-least-once y ambos filtran, pero sus fortalezas difieren.
Doc: EventBridge User Guide → "Content-based filtering" y SNS Developer Guide →
"Message filtering". [verificar URLs en las respectivas guías]

## Decisión

- **Frontera A → EventBridge** (custom bus). El punto de entrada es un router por
  CONTENIDO.
- **Frontera B → SNS** (topic Standard con fan-out a SQS). Una regla de EventBridge
  publica en el topic (input transformation `$.detail`), y SNS abre en abanico.

Es decir: **EventBridge enruta, SNS reparte**. La integración vive en `IntegrationStack`.

## Alternativas consideradas y trade-offs

### Frontera A: ¿por qué EventBridge y no SNS?

| Criterio                   | EventBridge (elegido)                                                                            | SNS                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Enrutamiento por contenido | Event patterns ricos (prefix, suffix, numeric, anything-but, wildcard, exists) sobre el `detail` | Filtros por atributo/payload, operadores más limitados |
| Múltiples fuentes          | Sí (app, SaaS partner, servicios AWS) en un bus                                                  | No es su modelo (es un canal de publicación)           |
| Archive + Replay           | Nativo                                                                                           | No                                                     |
| Scheduler                  | Nativo (EventBridge Scheduler)                                                                   | No                                                     |
| Schema Registry            | Nativo                                                                                           | No                                                     |
| Coste                      | Se paga por evento publicado/emparejado                                                          | Se paga por publicación/entrega                        |

SNS como punto de entrada obligaría a que el productor supiera a qué topic publicar
(acoplamiento) y no daría replay ni scheduler ni multi-source. → EventBridge.

### Frontera B: ¿por qué SNS y no más targets de EventBridge?

| Criterio                                         | SNS (elegido)                    | EventBridge (más targets)             |
| ------------------------------------------------ | -------------------------------- | ------------------------------------- |
| Nº de destinos                                   | Miles de suscripciones por topic | **Máx 5 targets por regla**           |
| Fan-out a colas con buffering/DLQ por consumidor | Patrón nativo SNS→SQS            | Habría que N reglas/targets a N colas |
| Filtrado por suscriptor                          | Filter policy por suscripción    | Otra regla por destino                |
| Latencia de abanico                              | Muy baja (push directo)          | Buena, pero pensado para routing      |

El límite de **5 targets por regla** de EventBridge es la razón dura: para 4+
consumidores con margen de crecimiento, SNS escala mejor y aporta el patrón SNS→SQS
con DLQ por consumidor. → SNS.

## Consecuencias y GOTCHAS

- **EventBridge→SNS NO propaga message attributes.** El filtro POR ATRIBUTO de la
  Fase 1 (fulfillment `tier=premium`, que lee un atributo SNS) NO se activa por la vía
  de integración, porque EventBridge sólo transporta el body. El filtro POR PAYLOAD
  (audit `amount>=500`, que lee el body) SÍ funciona. Implicación de diseño: si un
  suscriptor filtra por atributo y su tráfico viene por EventBridge, hay que (a) mover
  ese filtro a payload, o (b) publicar directo a SNS poniendo los atributos. Lo dejamos
  documentado y usamos filtros por payload en la vía integrada.
- Con **input transformation `$.detail`**, el mensaje SNS es el `OrderPlacedDetail`
  exacto → los consumidores de la Fase 1 no cambian y el `correlationId` viaja intacto.
- La combinación aprovecha lo mejor de cada uno; el coste es una pieza más
  (`IntegrationStack`) y el gotcha de atributos anterior.
