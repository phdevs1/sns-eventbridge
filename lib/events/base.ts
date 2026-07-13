/**
 * CONTRATO base de eventos de OrderFlow, compartido entre productores y
 * consumidores. Es la "lingua franca" del sistema: si un productor cambia la forma
 * de `detail`, este archivo es el único sitio donde el cambio se hace explícito y
 * versionable (ligado al Schema Registry y a la estrategia de evolución del ADR de
 * versionado — ver Fase 5).
 *
 * NOTA sobre EventBridge: un evento tiene una envoltura estándar con campos de alto
 * nivel `source`, `detail-type` y `detail` (el cuerpo de negocio). Nuestras reglas
 * de content-based routing hacen match sobre `detail`, así que ahí viven los datos.
 * Doc: EventBridge User Guide → "Events and event patterns".
 * https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-events-structure.html [verificar]
 */

/**
 * Orígenes (`source`) de eventos. Convención de EventBridge: dominio invertido tipo
 * "com.orderflow.<contexto>". Distinguimos la app propia del SaaS de pagos simulado.
 */
export const EventSource = {
  Orders: 'com.orderflow.orders',
  Payments: 'com.orderflow.payments',
} as const;
export type EventSource = (typeof EventSource)[keyof typeof EventSource];

/**
 * Metadata de correlación presente en TODO evento. Se propaga productor →
 * EventBridge → SNS → SQS → Lambda para poder seguir un flujo de negocio de punta
 * a punta en logs estructurados (ver ADR de correlation IDs, Fase 3).
 *
 * POR QUÉ además de X-Ray: en fan-out asíncrono X-Ray puede perder el hilo entre
 * saltos (p.ej. SNS→SQS), y un correlationId de negocio permite agrupar por ORDEN,
 * no sólo por request técnico.
 */
export interface CorrelationMetadata {
  /** Identidad del flujo de negocio (normalmente el orderId). Estable extremo a extremo. */
  readonly correlationId: string;
  /** id del evento que causó este evento (encadenamiento causal). Opcional en el origen. */
  readonly causationId?: string;
  /**
   * Clave de idempotencia única POR evento. La usan los consumidores (Powertools
   * Idempotency) para deduplicar la entrega at-least-once de SNS/EventBridge.
   */
  readonly idempotencyKey: string;
}

/**
 * Cuerpo (`detail`) base. Todo evento concreto extiende esta forma.
 *  - schemaVersion habilita evolución compatible hacia atrás (cambios aditivos +
 *    bump de versión). Ver ADR de versionado de esquemas.
 *  - occurredAt = instante del hecho de negocio (no el de publicación), en ISO-8601.
 */
export interface BaseEventDetail extends CorrelationMetadata {
  readonly schemaVersion: number;
  readonly occurredAt: string;
}

/**
 * Forma de una entrada de PutEvents tipada por su `detail`. Los productores de la
 * Fase 2 construyen `PutEventsRequestEntry` a partir de esto.
 */
export interface OrderFlowEvent<TDetail extends BaseEventDetail = BaseEventDetail> {
  readonly source: EventSource;
  readonly detailType: string;
  readonly detail: TDetail;
}
