import { OrderPlacedDetail } from '../../lib/events/order-events';
import { createSqsConsumer } from './shared/consumer';

/**
 * Consumidor de AUDITORÍA DE ALTO VALOR. Su suscripción usa una FILTER POLICY POR
 * PAYLOAD (MessageBody): sólo recibe órdenes cuyo `amount` supere un umbral. Esto es
 * filtrado por CONTENIDO del cuerpo del mensaje, no por atributos — SNS lo soporta,
 * pero es más limitado que los event patterns de EventBridge (ver ADR de frontera).
 */
export const handler = createSqsConsumer<OrderPlacedDetail>({
  serviceName: 'audit-consumer',
  handleMessage: async (order, meta) => {
    meta.logger.info('Auditando orden de alto valor', {
      orderId: order.orderId,
      amount: order.amount,
      currency: order.currency,
      wasRawDelivery: meta.wasRawDelivery,
    });
  },
});
