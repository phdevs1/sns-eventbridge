import { BaseEventDetail, EventSource } from './base';

/**
 * Eventos del dominio de órdenes usados en la Fase 1 (SNS aislado).
 *
 * En Fase 1 los productores publican DIRECTAMENTE en SNS (sin EventBridge de por
 * medio). El cuerpo del mensaje SNS es el `detail` de negocio "aplanado" (campos como
 * `amount`, `tier`, `channel` en el nivel raíz) para poder filtrar por PAYLOAD sobre
 * ellos. En Fase 3, EventBridge envolverá esto en su estructura `detail`.
 */

/**
 * Umbral de negocio para "orden de alto valor". Es un CONTRATO compartido: lo usan la
 * filter policy por payload de SNS (auditoría) y la regla numeric de EventBridge. Vive
 * aquí (dominio) para que ambos lados no se desincronicen.
 */
export const HIGH_VALUE_ORDER_THRESHOLD = 500;

/** `detail-type` (nombre lógico del tipo de evento). */
export const OrderDetailType = {
  OrderPlaced: 'OrderPlaced',
  OrderStatusChanged: 'OrderStatusChanged',
} as const;
export type OrderDetailType = (typeof OrderDetailType)[keyof typeof OrderDetailType];

/** Segmento de cliente. Se usa para filtrado por ATRIBUTO (fulfillment prioritario). */
export const OrderTier = { Standard: 'standard', Premium: 'premium' } as const;
export type OrderTier = (typeof OrderTier)[keyof typeof OrderTier];

/** Canal de compra. */
export const OrderChannel = { Web: 'web', Mobile: 'mobile', Partner: 'partner' } as const;
export type OrderChannel = (typeof OrderChannel)[keyof typeof OrderChannel];

/**
 * Estados del ciclo de vida. El ORDEN entre ellos importa (no puedes SHIPPED antes de
 * PAID), por eso los eventos de cambio de estado van por el pipeline FIFO.
 */
export const OrderStatus = {
  Placed: 'PLACED',
  Paid: 'PAID',
  Packed: 'PACKED',
  Shipped: 'SHIPPED',
  Delivered: 'DELIVERED',
  Cancelled: 'CANCELLED',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

/** Línea de una orden. */
export interface OrderLineItem {
  readonly sku: string;
  readonly quantity: number;
  readonly unitPrice: number;
}

/**
 * `OrderPlaced`: se dispara al crear una orden. Es el evento que hace FAN-OUT a
 * inventario, facturación/auditoría, fulfillment y analytics.
 */
export interface OrderPlacedDetail extends BaseEventDetail {
  readonly orderId: string;
  readonly customerId: string;
  readonly tier: OrderTier;
  readonly channel: OrderChannel;
  readonly currency: string;
  /** Total de la orden. Base del filtrado por PAYLOAD (auditoría de alto valor). */
  readonly amount: number;
  readonly items: readonly OrderLineItem[];
  readonly shippingCountry: string;
  /**
   * SKU principal de la orden. Añadido en Fase 2 como campo OPCIONAL: es un cambio
   * ADITIVO y compatible hacia atrás (los consumidores/fixtures de Fase 1 siguen
   * siendo válidos). Lo usa la regla de EventBridge con operador `wildcard`.
   */
  readonly sku?: string;
}

/**
 * `OrderStatusChanged`: transición de estado de UNA orden. Va por FIFO con
 * `MessageGroupId = orderId` para preservar el orden por-orden.
 */
export interface OrderStatusChangedDetail extends BaseEventDetail {
  readonly orderId: string;
  readonly status: OrderStatus;
  readonly previousStatus: OrderStatus | null;
  /** Número de secuencia monotónico dentro de la orden (para auditar el orden). */
  readonly sequence: number;
}

/**
 * Nombres de los ATRIBUTOS de mensaje SNS. Son el canal para el filtrado por
 * atributo (no requiere parsear el body). Contrato compartido productor↔suscripción.
 */
export const MessageAttribute = {
  EventType: 'eventType',
  Tier: 'tier',
  Channel: 'channel',
} as const;

export { EventSource };
