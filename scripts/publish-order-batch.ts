/**
 * Publica un LOTE de órdenes en una sola llamada con PublishBatch (hasta 10).
 *   npm run publish:order-batch
 *
 * Demuestra: menos llamadas de red y mejor throughput bajo carga; pero el resultado
 * es PARCIAL (revisar `Failed`). Mezclamos tiers/importes para ver el filtrado.
 */
import { buildOrderPlaced, publishOrderPlacedBatch } from './shared/publish';
import { getOrderTopicArn } from './shared/config';
import { OrderChannel, OrderTier } from '../lib/events/order-events';

async function main(): Promise<void> {
  const topicArn = getOrderTopicArn();
  const base = Date.now();

  const orders = Array.from({ length: 6 }, (_, i) => {
    const premium = i % 2 === 0;
    return buildOrderPlaced({
      orderId: `ord-${base}-${i}`,
      customerId: `cust-${i}`,
      tier: premium ? OrderTier.Premium : OrderTier.Standard,
      channel: OrderChannel.Partner,
      currency: 'USD',
      amount: premium ? 750 : 90, // alterna por encima/por debajo del umbral de auditoría
      items: [{ sku: `SKU-${i}`, quantity: 1, unitPrice: premium ? 750 : 90 }],
      shippingCountry: 'US',
    });
  });

  await publishOrderPlacedBatch(topicArn, orders);
  // eslint-disable-next-line no-console
  console.log(`Publicadas ${orders.length} órdenes en un PublishBatch`);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
