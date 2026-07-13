import { SQSRecord } from 'aws-lambda';
import { parseSnsSqsRecord } from '../src/consumers/shared/sns-message';

interface Payload {
  orderId: string;
  amount: number;
}

const payload: Payload = { orderId: 'ord-1', amount: 120 };

/** Crea un SQSRecord mínimo (sólo importan body y messageAttributes). */
function record(partial: Partial<SQSRecord>): SQSRecord {
  return { body: '', messageAttributes: {}, ...partial } as SQSRecord;
}

describe('parseSnsSqsRecord', () => {
  test('modo SOBRE: extrae el payload de .Message y los atributos del sobre', () => {
    const envelope = record({
      body: JSON.stringify({
        Type: 'Notification',
        MessageId: 'abc',
        TopicArn: 'arn:aws:sns:us-east-1:111111111111:orderflow-dev-order-placed',
        Message: JSON.stringify(payload),
        MessageAttributes: { tier: { Type: 'String', Value: 'premium' } },
      }),
    });

    const parsed = parseSnsSqsRecord<Payload>(envelope);

    expect(parsed.wasRawDelivery).toBe(false);
    expect(parsed.payload).toEqual(payload);
    expect(parsed.attributes.tier).toBe('premium');
  });

  test('modo RAW: el body ES el payload y los atributos vienen del registro SQS', () => {
    const raw = record({
      body: JSON.stringify(payload),
      messageAttributes: {
        tier: { stringValue: 'standard', dataType: 'String' },
      } as SQSRecord['messageAttributes'],
    });

    const parsed = parseSnsSqsRecord<Payload>(raw);

    expect(parsed.wasRawDelivery).toBe(true);
    expect(parsed.payload).toEqual(payload);
    expect(parsed.attributes.tier).toBe('standard');
  });

  test('un sobre sin Message válido se trata como raw (robustez)', () => {
    const notEnvelope = record({ body: JSON.stringify(payload) });
    expect(parseSnsSqsRecord<Payload>(notEnvelope).wasRawDelivery).toBe(true);
  });
});
