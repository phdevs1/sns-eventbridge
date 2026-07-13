import { randomUUID } from 'node:crypto';
import { PutEventsCommand, PutEventsRequestEntry } from '@aws-sdk/client-eventbridge';

import { eventBridgeClient } from '../../lib/aws';
import { EventSource } from '../../lib/events/base';
import { OrderPlacedDetail, OrderDetailType } from '../../lib/events/order-events';
import {
  PaymentEventDetail,
  PaymentDetailType,
  PaymentStatus,
} from '../../lib/events/payment-events';

/**
 * Utilidades de INGESTA en EventBridge con PutEvents (Fase 2).
 *
 * PutEvents acepta hasta **10 entradas por llamada** (batch). El resultado es
 * PARCIAL: cada entrada puede fallar de forma independiente (`FailedEntryCount` +
 * `Entries[].ErrorCode`), así que SIEMPRE hay que inspeccionarlo (a diferencia de un
 * error de request que falla toda la llamada).
 *
 * Cuota de TPS: EventBridge tiene un límite de PutEvents por región/cuenta (por
 * defecto del orden de miles/s en las regiones grandes como us-east-1, ampliable por
 * cuota de servicio). [verificar cifra exacta en EventBridge → "Quotas"].
 * Doc: EventBridge API Reference → PutEvents.
 * https://docs.aws.amazon.com/eventbridge/latest/APIReference/API_PutEvents.html [verificar]
 */

export type PaymentInput = Omit<
  PaymentEventDetail,
  'schemaVersion' | 'occurredAt' | 'correlationId' | 'idempotencyKey' | 'causationId'
> &
  Partial<Pick<PaymentEventDetail, 'correlationId' | 'idempotencyKey'>>;

export function buildPaymentEvent(input: PaymentInput): PaymentEventDetail {
  return {
    schemaVersion: 1,
    occurredAt: new Date().toISOString(),
    correlationId: input.correlationId ?? input.orderId,
    idempotencyKey: input.idempotencyKey ?? randomUUID(),
    paymentId: input.paymentId,
    orderId: input.orderId,
    status: input.status,
    amount: input.amount,
    currency: input.currency,
    method: input.method,
    riskScore: input.riskScore,
    processorReference: input.processorReference,
    ...(input.failureReason ? { failureReason: input.failureReason } : {}),
  };
}

/** Entrada PutEvents para una OrderPlaced. */
export function orderEntry(busName: string, order: OrderPlacedDetail): PutEventsRequestEntry {
  return {
    EventBusName: busName,
    Source: EventSource.Orders,
    DetailType: OrderDetailType.OrderPlaced,
    Detail: JSON.stringify(order),
  };
}

/** Entrada PutEvents para un evento de pago; el DetailType depende del status. */
export function paymentEntry(busName: string, payment: PaymentEventDetail): PutEventsRequestEntry {
  const detailType =
    payment.status === PaymentStatus.Failed
      ? PaymentDetailType.PaymentFailed
      : payment.status === PaymentStatus.Refunded
        ? PaymentDetailType.PaymentRefunded
        : PaymentDetailType.PaymentReceived;
  return {
    EventBusName: busName,
    Source: EventSource.Payments,
    DetailType: detailType,
    Detail: JSON.stringify(payment),
  };
}

/** Publica un lote de entradas (máx 10) y falla si alguna entrada fue rechazada. */
export async function putEvents(entries: PutEventsRequestEntry[]): Promise<void> {
  if (entries.length > 10) {
    throw new Error('PutEvents admite como máximo 10 entradas por llamada');
  }
  const result = await eventBridgeClient.send(new PutEventsCommand({ Entries: entries }));
  if (result.FailedEntryCount && result.FailedEntryCount > 0) {
    const failed = (result.Entries ?? []).filter((e) => e.ErrorCode);
    throw new Error(`Fallaron ${result.FailedEntryCount} entradas: ${JSON.stringify(failed)}`);
  }
}
