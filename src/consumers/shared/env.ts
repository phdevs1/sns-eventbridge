/**
 * Lee una variable de entorno REQUERIDA en el runtime de la Lambda y falla rápido si
 * falta (mejor un error claro en el cold start que un `undefined` silencioso más
 * adelante). Compartido por los factories de consumidor (SQS y EventBridge).
 */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno requerida: ${name}`);
  }
  return value;
}
