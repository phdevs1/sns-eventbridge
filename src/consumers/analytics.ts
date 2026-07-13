import { OrderPlacedDetail } from '../../lib/events/order-events';
import { createSqsConsumer } from './shared/consumer';

/**
 * Consumidor de ANALYTICS. Suscrito SIN filtro y con RAW MESSAGE DELIVERY ACTIVADO
 * (recibe el payload tal cual, sin sobre SNS). Sirve de contraste directo con el
 * consumidor de inventario: mismo topic, distinto modo de entrega.
 */
export const handler = createSqsConsumer<OrderPlacedDetail>({
  serviceName: 'analytics-consumer',
  handleMessage: async (order, meta) => {
    meta.logger.info('Registrando métricas de negocio', {
      orderId: order.orderId,
      amount: order.amount,
      channel: order.channel,
      // Debe ser true: esta cola tiene raw delivery.
      wasRawDelivery: meta.wasRawDelivery,
    });
  },
});
