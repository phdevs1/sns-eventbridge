# ADR-0006: Resource policies vs identity policies (y cross-account)

- **Estado:** Aceptado
- **Fecha:** 2026-07-13
- **Decisores:** Equipo OrderFlow
- **Fase:** 3

## Contexto

En AWS un permiso puede expresarse en DOS sitios:

- **Identity policy**: adjunta a un principal (rol/usuario). Dice "ESTE principal puede
  hacer X". La evalúa la cuenta del principal.
- **Resource policy**: adjunta al RECURSO (topic SNS, cola SQS, event bus, cola KMS…).
  Dice "estos principals pueden hacer X sobre MÍ". La evalúa la cuenta del recurso.

La regla práctica: dentro de una misma cuenta suele bastar la identity policy; pero hay
casos donde el permiso DEBE ir (también) en la resource policy. Necesitamos una regla
clara y consistente, sobre todo de cara a cross-account.
Doc: IAM User Guide → "Identity-based policies and resource-based policies".
https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_identity-vs-resource.html [verificar]

## Decisión

Usamos **resource policy** cuando:

1. **El principal es un SERVICIO de AWS** que actúa por su cuenta (no un rol nuestro):
   - `sns.amazonaws.com` publicando en una cola SQS cifrada (topic/queue policy + KMS).
   - `events.amazonaws.com` publicando en un topic SNS (topic policy) — la añade el
     target `SnsTopic` de CDK.
   - `scheduler.amazonaws.com` / `events.amazonaws.com` asumiendo un rol (trust policy).
2. **Acceso CROSS-ACCOUNT**: la cuenta dueña del recurso debe permitir explícitamente al
   principal externo en la RESOURCE policy (y la cuenta del principal, en su identity
   policy). Ejemplo implementado: el custom bus tiene una **resource policy** que permite
   `events:PutEvents` a una cuenta de confianza (`IntegrationStack`), habilitando que
   OTRA cuenta publique en nuestro bus.
3. **KMS**: para que un servicio use una CMK, el permiso va en la **key policy** (resource
   policy de la clave), no sólo en IAM. Por eso concedemos a `sns.amazonaws.com` /
   `events.amazonaws.com` uso de la CMK en su policy.

Usamos **identity policy** para todo lo demás: lo que hacen NUESTROS roles (Lambdas
consumidoras leyendo SQS, escribiendo la tabla de idempotencia, etc.).

## Alternativas consideradas

- **Todo en identity policies**: imposible para principals de servicio y para
  cross-account; el dueño del recurso NO controlaría quién le accede.
- **Todo en resource policies**: verboso y difícil de auditar por-principal; se pierde el
  modelo de "qué puede hacer este rol".

## Consecuencias

- Positivas: permisos en el sitio correcto; cross-account explícito y auditable en el
  recurso; KMS correcto (si no, la entrega a recursos cifrados falla en silencio).
- Negativas: hay que razonar en cada frontera "¿esto es un servicio/otra cuenta?".
- Nota de seguridad: las resource policies mal hechas (Principal `*` sin condición) son
  un riesgo; cdk-nag las vigila (p.ej. regla de bus abierto). Nuestro ejemplo usa un
  principal de cuenta concreto, no `*`.
