# ADR-0001: Registrar las decisiones de arquitectura con ADRs

- **Estado:** Aceptado
- **Fecha:** 2026-07-13
- **Decisores:** Equipo OrderFlow
- **Fase:** 0

## Contexto

El objetivo pedagógico del proyecto es dominar SNS y EventBridge a nivel senior. Gran
parte de ese nivel está en las DECISIONES (por qué EventBridge y no SNS en una
frontera, por qué CMK y no clave gestionada, cómo se versiona un esquema) y no en el
código. Esas decisiones deben quedar registradas con su contexto y sus alternativas,
o se pierden y se re-litigan.

Un Architecture Decision Record (ADR) es un documento corto e inmutable que captura
UNA decisión con su contexto y consecuencias. AWS lo recomienda explícitamente como
práctica de gobernanza.
Doc: AWS Prescriptive Guidance → "Using architectural decision records (ADRs)".
https://docs.aws.amazon.com/prescriptive-guidance/latest/architectural-decision-records/adr-process.html [verificar]

## Decisión

Toda decisión arquitectónica relevante se documenta como un ADR numerado
secuencialmente en `docs/adr/`, siguiendo el formato de `0000-template.md` (estilo
Michael Nygard). Los ADR son inmutables: una decisión que cambia NO se edita, se
crea un ADR nuevo que la sustituye y se marca el anterior como "Sustituido por".

ADRs obligatorios de este proyecto (por requisito):

- Uno por cada FRONTERA que responda "¿por qué aquí EventBridge y no SNS?" (o
  viceversa) con alternativas y trade-offs (Fase 3).
- Resource policies vs identity policies (Fase 3).
- Estrategia de versionado/evolución de esquemas (Fase 5).

## Alternativas consideradas

- **Documentar sólo en el README** — se vuelve inmanejable y mezcla "cómo se usa"
  con "por qué se decidió"; no deja historia de decisiones sustituidas.
- **No documentar (decidir en el código/commits)** — el porqué se pierde; los
  trade-offs quedan implícitos, justo lo contrario del objetivo senior.

## Consecuencias

- Positivas: historia auditable de decisiones; onboarding y estudio más rápidos;
  fuerza a explicitar trade-offs y a citar la doc oficial.
- Negativas: disciplina de mantenerlos al día; coste de escritura por decisión.
- Revisión: si un ADR queda obsoleto, se crea su sustituto en vez de borrarlo.
