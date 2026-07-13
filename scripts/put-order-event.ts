/**
 * Ingesta una OrderPlaced en el custom event bus con PutEvents.
 *   npm run put:order              # orden que dispara varias reglas
 *
 * La orden por defecto es VIP (customerId "vip-…"), internacional (shippingCountry
 * "DE"), de alto valor (amount 900) y con SKU de regalo → dispara las reglas prefix,
 * anything-but, numeric y wildcard a la vez. Míralo en la debug rule / logs.
 *
 * Equivalente con AWS CLI:
 *   aws events put-events --entries '[{"EventBusName":"'"$ORDER_EVENT_BUS_NAME"'",
 *     "Source":"com.orderflow.orders","DetailType":"OrderPlaced",
 *     "Detail":"{\"orderId\":\"ord-1\",\"amount\":900, ...}"}]'
 */
import { buildOrderPlaced } from './shared/publish';
import { orderEntry, putEvents } from './shared/put-events';
import { getEventBusName } from './shared/config';
import { OrderChannel, OrderTier } from '../lib/events/order-events';

async function main(): Promise<void> {
  const busName = getEventBusName();
  const order = buildOrderPlaced({
    orderId: `ord-${Date.now()}`,
    customerId: 'vip-777',
    tier: OrderTier.Premium,
    channel: OrderChannel.Web,
    currency: 'USD',
    amount: 900,
    items: [{ sku: 'XMAS-GIFT-01', quantity: 1, unitPrice: 900 }],
    shippingCountry: 'DE',
    sku: 'XMAS-GIFT-01',
  });

  await putEvents([orderEntry(busName, order)]);
  // eslint-disable-next-line no-console
  console.log(`PutEvents OrderPlaced ${order.orderId} (correlationId=${order.correlationId})`);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
