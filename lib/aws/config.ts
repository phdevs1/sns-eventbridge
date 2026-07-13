/**
 * Configuración base compartida por TODOS los clientes del AWS SDK v3.
 *
 * Decisiones (documentadas porque son las que marcan la diferencia bajo carga):
 *
 * 1) retryMode: 'adaptive'
 *    El SDK v3 ofrece 'standard' y 'adaptive'. 'adaptive' añade un rate-limiter
 *    client-side (token bucket) que REDUCE el ritmo de envío cuando detecta
 *    throttling, en vez de sólo reintentar con backoff. SNS y EventBridge tienen
 *    cuotas de TPS por cuenta/región; bajo picos de fan-out o PutEvents en batch,
 *    'adaptive' evita amplificar el throttling (retry storm). Trade-off: puede
 *    frenar el throughput agregado si otro proceso comparte la cuota; por eso no
 *    es el default del SDK. Para productores de eventos es la opción correcta.
 *    Doc: AWS SDKs and Tools Reference Guide → "Retry behavior" (retry_mode).
 *    https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html [verificar]
 *
 * 2) maxAttempts: 5
 *    El default es 3. Lo subimos porque los errores de throttling en SNS/EB son
 *    transitorios y frecuentes en ráfagas; 5 intentos con backoff exponencial +
 *    jitter dan margen sin bloquear el handler demasiado tiempo. En Lambda el
 *    timeout del handler es el techo real, así que 5 es un balance seguro.
 *
 * 3) NO fijamos `region` aquí: en Lambda el SDK la resuelve de AWS_REGION; en
 *    scripts locales se toma de la config/entorno del desarrollador. Fijarla
 *    rompería la portabilidad multi-región.
 */
export interface BaseClientConfig {
  readonly retryMode: 'adaptive';
  readonly maxAttempts: number;
}

export const baseClientConfig: BaseClientConfig = {
  retryMode: 'adaptive',
  maxAttempts: 5,
};
