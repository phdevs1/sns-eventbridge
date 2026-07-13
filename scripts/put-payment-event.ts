/**
 * Ingesta un evento de pago en el custom event bus.
 *   npm run put:payment            # pago FALLIDO (dispara la regla exists)
 *   npm run put:payment -- test    # pago de prueba (processorReference -TEST → suffix)
 *
 * Equivalente con AWS CLI: análogo a put:order cambiando Source/DetailType.
 */
import { buildPaymentEvent, paymentEntry, putEvents } from './shared/put-events';
import { getEventBusName } from './shared/config';
import { PaymentMethod, PaymentStatus } from '../lib/events/payment-events';

async function main(): Promise<void> {
  const busName = getEventBusName();
  const test = process.argv.includes('test');
  const orderId = `ord-${Date.now()}`;

  const payment = buildPaymentEvent(
    test
      ? {
          paymentId: `pay-${Date.now()}`,
          orderId,
          status: PaymentStatus.Received,
          amount: 50,
          currency: 'USD',
          method: PaymentMethod.Card,
          riskScore: 5,
          processorReference: 'PSP-REF-000-TEST', // sufijo -TEST → regla suffix (sink)
        }
      : {
          paymentId: `pay-${Date.now()}`,
          orderId,
          status: PaymentStatus.Failed,
          amount: 320,
          currency: 'USD',
          method: PaymentMethod.Card,
          riskScore: 88, // alto riesgo
          processorReference: 'PSP-REF-931',
          failureReason: 'insufficient_funds', // presente → regla exists
        },
  );

  await putEvents([paymentEntry(busName, payment)]);
  // eslint-disable-next-line no-console
  console.log(
    `PutEvents Payment ${payment.paymentId} status=${payment.status} (correlationId=${payment.correlationId})`,
  );
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
