import { randomUUID } from 'node:crypto';
import {
  PublishCommand,
  PublishBatchCommand,
  PublishBatchRequestEntry,
  MessageAttributeValue,
} from '@aws-sdk/client-sns';

import { snsClient } from '../../lib/aws';
import {
  OrderPlacedDetail,
  OrderStatusChangedDetail,
  MessageAttribute,
  OrderDetailType,
} from '../../lib/events/order-events';

/**
 * Utilidades de PUBLICACIÓN para los scripts productores (Fase 1: SNS directo).
 *
 * Genera SIEMPRE `correlationId` e `idempotencyKey` frescos, salvo que se pasen, para
 * que:
 *   - la idempotencia del consumidor se pueda probar (misma key = duplicado),
 *   - se pueda seguir el flujo end-to-end por el correlationId.
 */

/** Campos de negocio de una orden (sin la metadata que generamos aquí). */
export type OrderPlacedInput = Omit<
  OrderPlacedDetail,
  'schemaVersion' | 'occurredAt' | 'correlationId' | 'idempotencyKey' | 'causationId'
> &
  Partial<Pick<OrderPlacedDetail, 'correlationId' | 'idempotencyKey'>>;

export function buildOrderPlaced(input: OrderPlacedInput): OrderPlacedDetail {
  return {
    schemaVersion: 1,
    occurredAt: new Date().toISOString(),
    correlationId: input.correlationId ?? input.orderId,
    idempotencyKey: input.idempotencyKey ?? randomUUID(),
    orderId: input.orderId,
    customerId: input.customerId,
    tier: input.tier,
    channel: input.channel,
    currency: input.currency,
    amount: input.amount,
    items: input.items,
    shippingCountry: input.shippingCountry,
  };
}

/** Atributos de mensaje SNS para el filtrado por ATRIBUTO. */
function orderAttributes(order: OrderPlacedDetail): Record<string, MessageAttributeValue> {
  return {
    [MessageAttribute.EventType]: { DataType: 'String', StringValue: OrderDetailType.OrderPlaced },
    [MessageAttribute.Tier]: { DataType: 'String', StringValue: order.tier },
    [MessageAttribute.Channel]: { DataType: 'String', StringValue: order.channel },
  };
}

/** Publica UNA orden. El `.send()` va aquí (no a nivel de módulo): evita time skew. */
export async function publishOrderPlaced(
  topicArn: string,
  order: OrderPlacedDetail,
): Promise<void> {
  await snsClient.send(
    new PublishCommand({
      TopicArn: topicArn,
      Message: JSON.stringify(order),
      MessageAttributes: orderAttributes(order),
    }),
  );
}

/**
 * Publica VARIAS órdenes en UNA sola llamada con PublishBatch.
 * LÍMITE: hasta 10 mensajes por lote y 256 KB de payload total por request (mismos
 * límites que Publish). El `Id` de cada entrada es local al lote (no es el MessageId).
 * Doc: SNS API Reference → PublishBatch.
 * https://docs.aws.amazon.com/sns/latest/api/API_PublishBatch.html [verificar]
 */
export async function publishOrderPlacedBatch(
  topicArn: string,
  orders: OrderPlacedDetail[],
): Promise<void> {
  if (orders.length > 10) {
    throw new Error('PublishBatch admite como máximo 10 mensajes por llamada');
  }
  const entries: PublishBatchRequestEntry[] = orders.map((order, i) => ({
    Id: `msg-${i}`,
    Message: JSON.stringify(order),
    MessageAttributes: orderAttributes(order),
  }));
  const result = await snsClient.send(
    new PublishBatchCommand({ TopicArn: topicArn, PublishBatchRequestEntries: entries }),
  );
  // PublishBatch es PARCIAL: puede tener éxitos y fallos en el mismo lote. Hay que
  // inspeccionar `Failed` (a diferencia de Publish, que falla la llamada entera).
  if (result.Failed && result.Failed.length > 0) {
    throw new Error(`Fallaron ${result.Failed.length} mensajes: ${JSON.stringify(result.Failed)}`);
  }
}

/**
 * Publica un cambio de estado en el topic FIFO. `MessageGroupId = orderId` garantiza
 * el orden por-orden. Con contentBasedDeduplication en el topic no hace falta
 * MessageDeduplicationId, pero lo permitimos por si se quiere forzar.
 */
export async function publishOrderStatus(
  statusTopicArn: string,
  event: OrderStatusChangedDetail,
  dedupId?: string,
): Promise<void> {
  await snsClient.send(
    new PublishCommand({
      TopicArn: statusTopicArn,
      Message: JSON.stringify(event),
      MessageGroupId: event.orderId,
      ...(dedupId ? { MessageDeduplicationId: dedupId } : {}),
      MessageAttributes: {
        [MessageAttribute.EventType]: {
          DataType: 'String',
          StringValue: OrderDetailType.OrderStatusChanged,
        },
      },
    }),
  );
}
