/**
 * Clasificación de errores del SDK v3 en TRANSITORIOS vs PERMANENTES.
 *
 * POR QUÉ importa: la estrategia de recuperación depende del tipo de error.
 *  - Transitorio (throttling, 5xx, timeouts de red): reintentar. El SDK ya
 *    reintenta internamente segun `maxAttempts`; si aun así falla, en un consumidor
 *    conviene dejar que el mensaje vuelva a la cola (visibility timeout) para otro
 *    intento, en vez de mandarlo a la DLQ.
 *  - Permanente (4xx de validación, AccessDenied, ResourceNotFound): reintentar es
 *    inútil y sólo quema cuota. El mensaje es un "poison message" → DLQ directo.
 *
 * Todos los errores del SDK v3 son subclases de ServiceException y llevan
 * `$metadata` (con httpStatusCode) y, para muchos, `$retryable`. Nos apoyamos en
 * esa forma estructural en vez de comparar strings frágiles.
 * Doc: AWS SDK for JavaScript v3 → "Handling errors".
 * https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/service-error-classes.html [verificar]
 */

/**
 * Forma estructural mínima de un error del SDK v3. No importamos el tipo desde
 * `@smithy/*` para no depender de un paquete transitivo (deja de ser transitivo el
 * día que el SDK reorganice sus internals).
 */
interface SdkErrorShape {
  name?: string;
  code?: string;
  $retryable?: { throttling?: boolean };
  $metadata?: { httpStatusCode?: number };
}

/** Nombres de excepción típicamente transitorios en SNS/EventBridge/SQS/DDB. */
const TRANSIENT_ERROR_NAMES = new Set<string>([
  'ThrottlingException',
  'Throttling',
  'TooManyRequestsException',
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
  'RequestThrottled',
  'ServiceUnavailable',
  'ServiceUnavailableException',
  'InternalFailure',
  'InternalServerError',
  'InternalError',
  'RequestTimeout',
  'RequestTimeoutException',
  'TimeoutError',
]);

/**
 * ¿Es un error del que vale la pena reintentar?
 * Orden de señales, de más fiable a heurística:
 *  1) `$retryable.throttling` marcado por el SDK.
 *  2) Código HTTP 5xx o 429 en `$metadata`.
 *  3) Nombre de excepción en la lista de transitorios conocidos.
 */
export function isTransientError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const err = error as SdkErrorShape;

  if (err.$retryable) {
    return true;
  }

  const status = err.$metadata?.httpStatusCode;
  if (typeof status === 'number' && (status === 429 || status >= 500)) {
    return true;
  }

  const name = err.name ?? err.code;
  if (name && TRANSIENT_ERROR_NAMES.has(name)) {
    return true;
  }

  return false;
}

/** Inverso semántico: un error permanente NO debe reintentarse (→ DLQ). */
export function isPermanentError(error: unknown): boolean {
  return !isTransientError(error);
}
