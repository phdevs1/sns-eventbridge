import { OrderPlacedDetail } from '../../lib/events/order-events';
import { createSqsConsumer } from './shared/consumer';

/**
 * Consumidor de INVENTARIO. Suscrito SIN filtro (le interesan todas las órdenes) y
 * en modo SOBRE (raw message delivery DESACTIVADO) para demostrar el parsing del
 * envelope de SNS. Reserva stock de forma idempotente.
 */
export const handler = createSqsConsumer<OrderPlacedDetail>({
  serviceName: 'inventory-consumer',
  handleMessage: async (order, meta) => {
    meta.logger.info('Reservando inventario', {
      orderId: order.orderId,
      items: order.items.length,
      // Debe ser false: esta cola recibe el sobre JSON de SNS.
      wasRawDelivery: meta.wasRawDelivery,
    });
    // Aquí iría la reserva real (p.ej. condicional en DynamoDB). Es idempotente por
    // Powertools: un duplicado no vuelve a reservar.
  },
});
