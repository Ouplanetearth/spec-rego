// L035-type-check: The type checker: arguments against builtin declarations, rule and function result types,
// undefined functions, rego_type_error (DESIGN.md "Compile stages" and "Leaves").

import { onStageError } from '../core/compile.js';
import { CODES } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { runFunctionChecks, runTypeChecks } from './type-check/check.js';

/** checkFunctions(program): the `functions` stage: every call of an undefined function or bad arity reported. */
export function checkFunctions(program) {
  runFunctionChecks(program);
}

/** checkTypes(program): the `types` stage: every body and rule type-checked against declarations and inferred types. */
export function checkTypes(program) {
  runTypeChecks(program);
}

defineStage('functions', checkFunctions);
defineStage('types', checkTypes);

// If the seed's `modules` stage raised a face-evidence type error on a rule whose default/else makes a union type
// that OPA accepts (e.g. `default p := 1; p := "a" if ...; p + 1`), accept when the full type checker passes.
onStageError((stage, error, program) => {
  if (stage !== 'modules' || error?.code !== CODES.type || program.tree === null) return false;
  if (!error.message.endsWith(': invalid argument(s)')) return false;
  try {
    runTypeChecks(program);
    return true;
  } catch {
    return false;
  }
});
