# ADR-0003: FIFO vs Standard para los eventos de estado de una orden

- **Estado:** Aceptado
- **Fecha:** 2026-07-13
- **Decisores:** Equipo OrderFlow
- **Fase:** 1

## Contexto

Dos flujos de eventos con necesidades OPUESTAS:

1. `OrderPlaced` → fan-out a inventario, auditoría, fulfillment, analytics. Aquí el
   ORDEN entre eventos de órdenes distintas NO importa; sí importan el throughput y la
   escala del abanico.
2. `OrderStatusChanged` (PLACED → PAID → PACKED → SHIPPED…) → aquí el ORDEN dentro de
   UNA misma orden es crítico: procesar SHIPPED antes que PAID es un bug de negocio.

SNS ofrece topics **Standard** y **FIFO**, con garantías distintas:

- **Standard**: máximo throughput, entrega _at-least-once_ y **sin orden garantizado**
  (best-effort). Puede haber duplicados y reordenamientos.
- **FIFO**: **orden estricto por `MessageGroupId`** y _exactly-once_ dentro de la
  ventana de deduplicación, a cambio de menor throughput y de que SÓLO puede entregar
  a colas **SQS FIFO** (no a Lambda/HTTP/email directamente).
  Doc: SNS Developer Guide → "Message ordering and deduplication (FIFO topics)".
  https://docs.aws.amazon.com/sns/latest/dg/sns-fifo-topics.html [verificar]

## Decisión

- `OrderPlaced` va por un topic **Standard** (prioriza fan-out y throughput; los
  consumidores son idempotentes, así que el at-least-once no rompe nada).
- `OrderStatusChanged` va por un topic **FIFO** con `MessageGroupId = orderId` y
  `contentBasedDeduplication`, entregando a una cola **SQS FIFO**. Así los eventos de
  una orden se procesan en orden, mientras órdenes distintas avanzan en paralelo
  (paralelismo = nº de grupos de mensajes).

## Alternativas consideradas

- **Todo Standard + número de secuencia + reordenar en el consumidor**: el consumidor
  guardaría el último `sequence` aplicado y descartaría/bufferearía los desordenados.
  Funciona, pero mueve complejidad y estado al consumidor (buffer, timeouts, gaps).
  Rechazado: FIFO resuelve esto en el broker.
- **Todo FIFO**: perderíamos throughput y flexibilidad de destinos en el fan-out de
  `OrderPlaced` (FIFO sólo entrega a SQS FIFO). Innecesario donde el orden no importa.
- **EventBridge para el estado**: EventBridge NO garantiza orden; no aplica para este
  requisito (ver futuro ADR de frontera).

## Consecuencias

- Positivas: orden garantizado sólo donde se necesita, sin penalizar el fan-out
  masivo; paralelismo por orden vía MessageGroupId.
- Negativas / trade-offs:
  - FIFO tiene límites de throughput más bajos que Standard (por defecto, cientos de
    mensajes/s por API sin batch; más con batching). [verificar cifras exactas en la
    doc de cuotas de SNS FIFO]
  - FIFO obliga a SQS FIFO como destino y a que el consumidor detenga el grupo ante un
    fallo para no romper el orden (implementado con `SqsFifoPartialProcessorAsync`).
  - La deduplicación FIFO es por ventana de 5 min; no sustituye a la idempotencia de
    negocio (que cubre reintentos más allá de esa ventana).
