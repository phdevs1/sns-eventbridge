/**
 * Publica UNA orden `OrderPlaced` en el topic Standard (fan-out).
 *   npm run publish:order-placed            # orden estándar (amount bajo)
 *   npm run publish:order-placed -- premium # orden premium de alto valor
 *
 * Equivalente con AWS CLI (inspecciona el formato crudo):
 *   aws sns publish --topic-arn "$ORDER_TOPIC_ARN" \
 *     --message file://events/order-placed.json \
 *     --message-attributes '{"tier":{"DataType":"String","StringValue":"standard"},
 *       "eventType":{"DataType":"String","StringValue":"OrderPlaced"}}'
 */
import { buildOrderPlaced, publishOrderPlaced } from './shared/publish';
import { getOrderTopicArn } from './shared/config';
import { OrderChannel, OrderTier } from '../lib/events/order-events';

async function main(): Promise<void> {
  const premium = process.argv.includes('premium');
  const topicArn = getOrderTopicArn();

  const order = buildOrderPlaced(
    premium
      ? {
          orderId: `ord-${Date.now()}`,
          customerId: 'cust-vip-001',
          tier: OrderTier.Premium,
          channel: OrderChannel.Web,
          currency: 'USD',
          amount: 999, // supera el umbral de auditoría (>=500) Y es premium
          items: [{ sku: 'LAPTOP-X1', quantity: 1, unitPrice: 999 }],
          shippingCountry: 'US',
        }
      : {
          orderId: `ord-${Date.now()}`,
          customerId: 'cust-std-042',
          tier: OrderTier.Standard,
          channel: OrderChannel.Mobile,
          currency: 'USD',
          amount: 120,
          items: [{ sku: 'MUG-BLUE', quantity: 3, unitPrice: 40 }],
          shippingCountry: 'PE',
        },
  );

  await publishOrderPlaced(topicArn, order);
  // eslint-disable-next-line no-console
  console.log(
    `Publicado OrderPlaced ${order.orderId} (tier=${order.tier}, amount=${order.amount}, correlationId=${order.correlationId})`,
  );
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
