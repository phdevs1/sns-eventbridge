/**
 * Resolución de ARNs de topics para los scripts productores.
 *
 * Los ARNs se leen de variables de entorno para no acoplar los scripts a la salida
 * de CloudFormation. Tras `cdk deploy`, obtén los valores de los Outputs:
 *   aws cloudformation describe-stacks --stack-name OrderFlow-SnsFanout \
 *     --query "Stacks[0].Outputs" --output table
 * y expórtalos:
 *   export ORDER_TOPIC_ARN=arn:aws:sns:us-east-1:<acct>:orderflow-dev-order-placed
 *   export ORDER_STATUS_TOPIC_ARN=arn:aws:sns:us-east-1:<acct>:orderflow-dev-order-status.fifo
 */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Falta la variable de entorno ${name}. Expórtala con el valor del Output ` +
        `correspondiente (ver 'aws cloudformation describe-stacks ... Outputs').`,
    );
  }
  return value;
}

export const getOrderTopicArn = (): string => requireEnv('ORDER_TOPIC_ARN');
export const getOrderStatusTopicArn = (): string => requireEnv('ORDER_STATUS_TOPIC_ARN');
/** Nombre del custom event bus (Output EventBusName de OrderFlow-EventBridge). */
export const getEventBusName = (): string => requireEnv('ORDER_EVENT_BUS_NAME');
