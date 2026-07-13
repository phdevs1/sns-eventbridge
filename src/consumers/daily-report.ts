import { Logger } from '@aws-lambda-powertools/logger';

/**
 * Target de la EventBridge Schedule (reporte diario de órdenes). No es un consumidor
 * de eventos de dominio: lo dispara el Scheduler con el payload configurado en la
 * schedule. Aquí simulamos la generación del reporte (en real: agregaría el día desde
 * DynamoDB/analytics y publicaría un resumen).
 */
const logger = new Logger({ serviceName: 'daily-report' });

export const handler = async (event: unknown): Promise<void> => {
  logger.info('Generando reporte diario de órdenes', { trigger: event });
};
