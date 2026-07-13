import { OrderStatusChangedDetail } from '../../lib/events/order-events';
import { createSqsConsumer } from './shared/consumer';

/**
 * Consumidor de CAMBIOS DE ESTADO (pipeline FIFO). El ORDEN importa: procesar
 * SHIPPED antes que PAID sería un bug de negocio. Va sobre un topic FIFO + cola FIFO
 * con `MessageGroupId = orderId`, así los eventos de UNA orden se procesan en orden;
 * órdenes distintas siguen en paralelo. `fifo: true` hace que ante un fallo se
 * detenga el resto del grupo para no romper la secuencia.
 */
export const handler = createSqsConsumer<OrderStatusChangedDetail>({
  serviceName: 'order-status-consumer',
  fifo: true,
  handleMessage: async (event, meta) => {
    meta.logger.info('Aplicando transición de estado', {
      orderId: event.orderId,
      from: event.previousStatus,
      to: event.status,
      sequence: event.sequence,
      wasRawDelivery: meta.wasRawDelivery,
    });
  },
});
