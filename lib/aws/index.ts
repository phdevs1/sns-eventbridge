/**
 * Punto de entrada de la capa SDK reutilizable.
 * Importa desde aquí (`@/lib/aws`) en Lambdas y scripts, no de los submódulos,
 * para que la superficie pública sea estable aunque reorganicemos internamente.
 */
export { baseClientConfig } from './config';
export {
  eventBridgeClient,
  snsClient,
  sqsClient,
  dynamoDbDocumentClient,
} from './clients';
export { isTransientError, isPermanentError } from './errors';
