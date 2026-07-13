/**
 * Esquemas JSON (JSON Schema Draft-4) de los eventos custom, registrados en el
 * EventBridge Schema Registry. Sirven de CONTRATO versionable y documentación viva.
 *
 * Nota de evolución: los cambios deben ser ADITIVOS (campos nuevos opcionales) para no
 * romper consumidores; el campo `schemaVersion` acompaña al bump. Estrategia formal en
 * el ADR de versionado (Fase 5). Mantener sincronizados con `lib/events/*`.
 */

export const ORDER_PLACED_SCHEMA = {
  $schema: 'http://json-schema.org/draft-04/schema#',
  title: 'OrderPlaced',
  type: 'object',
  properties: {
    schemaVersion: { type: 'integer' },
    occurredAt: { type: 'string', format: 'date-time' },
    correlationId: { type: 'string' },
    idempotencyKey: { type: 'string' },
    orderId: { type: 'string' },
    customerId: { type: 'string' },
    tier: { type: 'string', enum: ['standard', 'premium'] },
    channel: { type: 'string', enum: ['web', 'mobile', 'partner'] },
    currency: { type: 'string' },
    amount: { type: 'number' },
    shippingCountry: { type: 'string' },
    sku: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sku: { type: 'string' },
          quantity: { type: 'integer' },
          unitPrice: { type: 'number' },
        },
        required: ['sku', 'quantity', 'unitPrice'],
      },
    },
  },
  required: [
    'schemaVersion',
    'occurredAt',
    'correlationId',
    'idempotencyKey',
    'orderId',
    'customerId',
    'tier',
    'channel',
    'currency',
    'amount',
    'shippingCountry',
  ],
} as const;

export const PAYMENT_EVENT_SCHEMA = {
  $schema: 'http://json-schema.org/draft-04/schema#',
  title: 'PaymentEvent',
  type: 'object',
  properties: {
    schemaVersion: { type: 'integer' },
    occurredAt: { type: 'string', format: 'date-time' },
    correlationId: { type: 'string' },
    idempotencyKey: { type: 'string' },
    paymentId: { type: 'string' },
    orderId: { type: 'string' },
    status: { type: 'string', enum: ['RECEIVED', 'FAILED', 'REFUNDED'] },
    amount: { type: 'number' },
    currency: { type: 'string' },
    method: { type: 'string', enum: ['card', 'wallet', 'transfer'] },
    riskScore: { type: 'number' },
    processorReference: { type: 'string' },
    failureReason: { type: 'string' },
  },
  required: [
    'schemaVersion',
    'occurredAt',
    'correlationId',
    'idempotencyKey',
    'paymentId',
    'orderId',
    'status',
    'amount',
    'currency',
    'method',
    'riskScore',
    'processorReference',
  ],
} as const;
