import { Logger } from '@aws-lambda-powertools/logger';

/**
 * Target de la regla VIP con INPUT TRANSFORMATION. A diferencia de los demás
 * consumidores, NO recibe el evento EventBridge completo (`{ detail-type, detail }`),
 * sino el objeto TRANSFORMADO por la regla. Por eso su tipo de entrada es distinto:
 * es la prueba de que input transformation cambia el contrato del target.
 */
const logger = new Logger({ serviceName: 'vip-notify' });

interface VipNotification {
  kind: string;
  orderId: string;
  customerId: string;
  correlationId: string;
  message: string;
}

export const handler = async (input: VipNotification): Promise<void> => {
  logger.appendKeys({ correlationId: input.correlationId });
  logger.info('Notificación VIP (payload transformado)', {
    orderId: input.orderId,
    customerId: input.customerId,
    message: input.message,
  });
};
