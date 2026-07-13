import { IConstruct } from 'constructs';
import { AwsSolutionsChecks } from 'cdk-nag';

/**
 * Ejecuta el ruleset "AWS Solutions" de cdk-nag sobre un scope (normalmente un
 * Stack) y devuelve la lista de violaciones como strings legibles
 * `<ruleName> :: <logicalId>`.
 *
 * POR QUÉ `validateScope` y no la ruta del CLI: en cdk-nag v3 el pack recorre el
 * árbol de constructs, pero la integración vía policy-validation del CLI necesita
 * que el core de CDK pase `appConstruct` en el contexto, cosa que aws-cdk-lib
 * 2.261.0 aún no hace. `validateScope` es el punto de entrada oficial para tests /
 * invocación directa y funciona hoy. Ver ADR-0002.
 */
export function getNagFindings(scope: IConstruct): string[] {
  // El scope va como 2º argumento del constructor; el 1º es el scope de anidado
  // (opcional) y aquí no aplica.
  const pack = new AwsSolutionsChecks(undefined, { verbose: true });
  const report = pack.validateScope(scope);
  return report.violations.flatMap((violation) =>
    violation.violatingResources.map((resource) => {
      // cdk-nag v3 rellena `constructPath` (ruta en el árbol) en vez de
      // `resourceLogicalId`; usamos el primero por ser más legible en un fallo.
      const where =
        (resource as { constructPath?: string }).constructPath ??
        resource.resourceLogicalId ??
        '<desconocido>';
      return `${violation.ruleName} :: ${where}`;
    }),
  );
}
