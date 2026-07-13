/**
 * Contrato de eventos de OrderFlow.
 * En Fases 1–3 se añaden aquí los eventos concretos (OrderPlaced, PaymentFailed,
 * OrderStatusChanged, ...) como tipos que extienden BaseEventDetail.
 */
export * from './base';
export * from './order-events';
export * from './payment-events';
