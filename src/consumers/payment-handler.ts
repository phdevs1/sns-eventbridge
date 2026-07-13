import { PaymentEventDetail } from '../../lib/events/payment-events';
import { createEventBridgeConsumer } from './shared/eventbridge-consumer';

/**
 * Consumidor de eventos de PAGO enrutados por EventBridge (fallos, riesgo alto, tests).
 */
export const handler = createEventBridgeConsumer<PaymentEventDetail>({
  serviceName: 'payment-handler',
  handleEvent: async (payment, ctx) => {
    ctx.logger.info('Procesando evento de pago', {
      paymentId: payment.paymentId,
      orderId: payment.orderId,
      status: payment.status,
      riskScore: payment.riskScore,
      failureReason: payment.failureReason,
    });
  },
});
