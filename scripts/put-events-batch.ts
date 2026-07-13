/**
 * Ingesta un LOTE MIXTO (órdenes + pagos) en una sola llamada PutEvents (máx 10).
 *   npm run put:batch
 *
 * Demuestra el batching de EventBridge y que un mismo bus ingesta varias fuentes.
 */
import { buildOrderPlaced } from './shared/publish';
import { buildPaymentEvent, orderEntry, paymentEntry, putEvents } from './shared/put-events';
import { getEventBusName } from './shared/config';
import { OrderChannel, OrderTier } from '../lib/events/order-events';
import { PaymentMethod, PaymentStatus } from '../lib/events/payment-events';

async function main(): Promise<void> {
  const busName = getEventBusName();
  const base = Date.now();

  const entries = [
    orderEntry(
      busName,
      buildOrderPlaced({
        orderId: `ord-${base}-a`,
        customerId: 'vip-001',
        tier: OrderTier.Premium,
        channel: OrderChannel.Web,
        currency: 'USD',
        amount: 750,
        items: [{ sku: 'GEN-GIFT-9', quantity: 1, unitPrice: 750 }],
        shippingCountry: 'FR',
        sku: 'GEN-GIFT-9',
      }),
    ),
    orderEntry(
      busName,
      buildOrderPlaced({
        orderId: `ord-${base}-b`,
        customerId: 'cust-standard',
        tier: OrderTier.Standard,
        channel: OrderChannel.Mobile,
        currency: 'USD',
        amount: 40,
        items: [{ sku: 'MUG-1', quantity: 1, unitPrice: 40 }],
        shippingCountry: 'US',
      }),
    ),
    paymentEntry(
      busName,
      buildPaymentEvent({
        paymentId: `pay-${base}`,
        orderId: `ord-${base}-a`,
        status: PaymentStatus.Failed,
        amount: 750,
        currency: 'USD',
        method: PaymentMethod.Wallet,
        riskScore: 95,
        processorReference: 'PSP-REF-777',
        failureReason: 'card_declined',
      }),
    ),
  ];

  await putEvents(entries);
  // eslint-disable-next-line no-console
  console.log(`PutEvents batch: ${entries.length} entradas en una llamada`);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
