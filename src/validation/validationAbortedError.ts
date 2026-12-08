import { GraphQLError } from '../error/GraphQLError.ts';

import type { ASTNode } from '../language/ast.ts';

/**
 * Marker used internally to recognize validation abort errors.
 *
 * It lives on a non-enumerable symbol property so callers cannot observe or
 * mutate it through the public `extensions` object, and abort errors produced
 * for different documents never share state.
 * @internal
 */
export const validationAbortedMarker: unique symbol = Symbol(
  'graphql.validationAborted',
);

/**
 * Create a fresh validation abort error.
 *
 * A new instance is returned on every call so that metadata attached by one
 * validation run (locations, extensions, ...) can never leak into the next
 * document's result. When an AST node is provided its source location is
 * included, letting callers trace the abort back to a concrete node.
 * @internal
 */
export function createValidationAbortedError(node?: ASTNode): GraphQLError {
  return createAbortError('Validation aborted.', node);
}

/**
 * Create a fresh abort error with a custom message.
 * @internal
 */
export function createValidationLimitError(
  message: string,
  node?: ASTNode,
): GraphQLError {
  return createAbortError(message, node);
}

function createAbortError(message: string, node?: ASTNode): GraphQLError {
  const error = new GraphQLError(message, {
    nodes: node ? [node] : undefined,
  });
  Object.defineProperty(error, validationAbortedMarker, {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return error;
}

/**
 * Whether the given value is a validation abort error produced by
 * {@link createValidationAbortedError}.
 * @internal
 */
export function isValidationAbortedError(
  error: unknown,
): error is GraphQLError {
  return (
    error instanceof GraphQLError &&
    (error as { [validationAbortedMarker]?: boolean })[
      validationAbortedMarker
    ] === true
  );
}
