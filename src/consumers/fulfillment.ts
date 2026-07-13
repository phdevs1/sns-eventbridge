import { OrderPlacedDetail } from '../../lib/events/order-events';
import { createSqsConsumer } from './shared/consumer';

/**
 * Consumidor de FULFILLMENT PRIORITARIO. Su suscripción usa una FILTER POLICY POR
 * ATRIBUTO (`tier = premium`), así SNS sólo entrega aquí las órdenes premium: el
 * filtrado ocurre en el broker, la Lambda ni se invoca para las demás (ahorra costo
 * e invocaciones). Demuestra filtrado por atributo (no hace falta parsear el body).
 */
export const handler = createSqsConsumer<OrderPlacedDetail>({
  serviceName: 'fulfillment-consumer',
  handleMessage: async (order, meta) => {
    meta.logger.info('Encolando fulfillment prioritario', {
      orderId: order.orderId,
      tier: order.tier,
      attributeTier: meta.attributes.tier,
      wasRawDelivery: meta.wasRawDelivery,
    });
  },
});
