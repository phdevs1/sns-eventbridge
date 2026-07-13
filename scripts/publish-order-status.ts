/**
 * Publica una SECUENCIA de cambios de estado de UNA orden en el topic FIFO.
 *   npm run publish:order-status
 *
 * Como van con `MessageGroupId = orderId`, SNS/SQS FIFO preservan el orden: el
 * consumidor verá PLACED → PAID → PACKED → SHIPPED en ese orden. Con un topic
 * Standard no habría garantía de orden (ver ADR-0003).
 */
import { publishOrderStatus } from './shared/publish';
import { getOrderStatusTopicArn } from './shared/config';
import { OrderStatus, OrderStatusChangedDetail } from '../lib/events/order-events';

async function main(): Promise<void> {
  const statusTopicArn = getOrderStatusTopicArn();
  const orderId = `ord-${Date.now()}`;
  const correlationId = orderId;

  const transitions: Array<{ status: OrderStatus; previous: OrderStatus | null }> = [
    { status: OrderStatus.Placed, previous: null },
    { status: OrderStatus.Paid, previous: OrderStatus.Placed },
    { status: OrderStatus.Packed, previous: OrderStatus.Paid },
    { status: OrderStatus.Shipped, previous: OrderStatus.Packed },
  ];

  let sequence = 0;
  for (const t of transitions) {
    const event: OrderStatusChangedDetail = {
      schemaVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId,
      idempotencyKey: `${orderId}-${t.status}`,
      orderId,
      status: t.status,
      previousStatus: t.previous,
      sequence: sequence++,
    };
    await publishOrderStatus(statusTopicArn, event);
    // eslint-disable-next-line no-console
    console.log(`Publicado ${t.status} (seq=${event.sequence}) para ${orderId}`);
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
