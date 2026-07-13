import { OrderPlacedDetail } from '../../lib/events/order-events';
import { createEventBridgeConsumer } from './shared/eventbridge-consumer';

/**
 * Consumidor genérico de eventos de ORDEN enrutados por EventBridge. Es el target de
 * varias reglas de content-based routing (alto valor, VIP, internacional, gift). El
 * `detail-type` y la regla que lo disparó se registran en el log para ver QUÉ regla
 * enrutó cada evento.
 */
export const handler = createEventBridgeConsumer<OrderPlacedDetail>({
  serviceName: 'order-handler',
  handleEvent: async (order, ctx) => {
    ctx.logger.info('Procesando orden enrutada por EventBridge', {
      orderId: order.orderId,
      tier: order.tier,
      amount: order.amount,
      shippingCountry: order.shippingCountry,
      sku: order.sku,
    });
  },
});
