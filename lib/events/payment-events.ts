import { BaseEventDetail } from './base';

/**
 * Eventos del "SaaS de pagos" simulado (source `com.orderflow.payments`).
 *
 * Existen para demostrar que EventBridge ingesta MÚLTIPLES fuentes en un mismo bus y
 * enruta por contenido del `detail`. Los campos están elegidos para ejercitar los
 * operadores ricos de event pattern (exists, suffix, numeric).
 */

export const PaymentDetailType = {
  PaymentReceived: 'PaymentReceived',
  PaymentFailed: 'PaymentFailed',
  PaymentRefunded: 'PaymentRefunded',
} as const;
export type PaymentDetailType = (typeof PaymentDetailType)[keyof typeof PaymentDetailType];

export const PaymentStatus = {
  Received: 'RECEIVED',
  Failed: 'FAILED',
  Refunded: 'REFUNDED',
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const PaymentMethod = {
  Card: 'card',
  Wallet: 'wallet',
  Transfer: 'transfer',
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

export interface PaymentEventDetail extends BaseEventDetail {
  readonly paymentId: string;
  readonly orderId: string;
  readonly status: PaymentStatus;
  readonly amount: number;
  readonly currency: string;
  readonly method: PaymentMethod;
  /**
   * Puntuación de riesgo 0–100. Ejercita el operador `numeric` (rango): pagos con
   * riesgo alto → revisión de fraude.
   */
  readonly riskScore: number;
  /**
   * Referencia del procesador. Los pagos de prueba terminan en `-TEST`: ejercita el
   * operador `suffix` para desviarlos a un sink.
   */
  readonly processorReference: string;
  /**
   * Motivo de fallo. SÓLO presente cuando `status = FAILED`: ejercita el operador
   * `exists` (una regla que sólo captura pagos fallidos sin comparar valores).
   */
  readonly failureReason?: string;
}
