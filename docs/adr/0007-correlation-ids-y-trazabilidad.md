# ADR-0007: Correlation IDs y trazabilidad distribuida en fan-out asíncrono

- **Estado:** Aceptado
- **Fecha:** 2026-07-13
- **Decisores:** Equipo OrderFlow
- **Fase:** 3

## Contexto

Un evento atraviesa varios saltos ASÍNCRONOS: productor → EventBridge → (regla) → SNS
→ SQS → Lambda (×N consumidores en abanico). Cuando algo falla o hay que auditar, se
necesita seguir UN flujo de negocio de punta a punta a través de todos esos saltos y de
todos los consumidores.

### ¿Por qué X-Ray por sí solo no basta?

- X-Ray traza a nivel de REQUEST técnico y su propagación depende de que cada salto
  pase el trace header. En fan-out **asíncrono** (SNS→SQS→Lambda) el encadenamiento del
  trace puede romperse o fragmentarse entre servicios, y un trace no está pensado para
  agrupar por una entidad de NEGOCIO (la orden).
- Un `traceId` técnico no responde bien a "muéstrame TODO lo que le pasó a la orden
  `ord-123` en los 4 consumidores": eso es una consulta por identidad de negocio, no por
  request.
  Doc: AWS X-Ray Developer Guide → "Tracing event-driven applications". [verificar]

## Decisión

Propagar un **`correlationId` de negocio** (normalmente el `orderId`) en el `detail` de
CADA evento, y **registrarlo en logs estructurados** en todos los consumidores
(`logger.appendKeys({ correlationId })`), ADEMÁS de mantener X-Ray activo.

- El `correlationId` (y la `idempotencyKey`) viven en el contrato de eventos
  (`lib/events/base.ts`) y viajan en el body → sobreviven a EventBridge→SNS→SQS sin
  depender de headers de transporte.
- Cada factory de consumidor (SQS y EventBridge) hace `appendKeys` del `correlationId`
  y lo pone como anotación de X-Ray (`tracer.putAnnotation`), uniendo ambos mundos.
- Con esto, una búsqueda en CloudWatch Logs Insights por `correlationId` reúne el
  recorrido completo entre los N consumidores; X-Ray complementa con la vista de
  latencias/errores por servicio.

## Alternativas consideradas

- **Sólo X-Ray**: insuficiente para correlación de negocio y frágil en fan-out async
  (ver arriba).
- **Sólo correlationId sin X-Ray**: pierdes la vista de latencia/errores por servicio y
  el mapa de dependencias.
- **Propagar el correlationId como message attribute de SNS**: no sobrevive a
  EventBridge→SNS (que no propaga atributos, ver ADR-0005); por eso va en el BODY.

## Consecuencias

- Positivas: trazabilidad de negocio extremo-a-extremo por `correlationId`, robusta a
  los saltos async; X-Ray para lo técnico. Correlación garantizada por contrato.
- Negativas: disciplina de incluir `correlationId` en todo evento y de hacer `appendKeys`
  en cada consumidor (ya encapsulado en los factories, así que es "gratis" por defecto).
- A futuro (Fase 4): las alarmas y el dashboard se apoyan en estos logs/métricas.
