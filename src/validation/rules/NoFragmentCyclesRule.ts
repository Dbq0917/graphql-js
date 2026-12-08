/** @category Validation Rules */

import type { ObjMap } from '../../jsutils/ObjMap.ts';

import { GraphQLError } from '../../error/GraphQLError.ts';

import type {
  FragmentDefinitionNode,
  FragmentSpreadNode,
} from '../../language/ast.ts';
import type { ASTVisitor } from '../../language/visitor.ts';

import type { ASTValidationContext } from '../ValidationContext.ts';

/**
 * No fragment cycles
 *
 * The graph of fragment spreads must not form any cycles including spreading itself.
 * Otherwise an operation could infinitely spread or infinitely execute on cycles in the underlying data.
 *
 * See https://spec.graphql.org/draft/#sec-Fragment-spreads-must-not-form-cycles
 * @param context - The validation context used while checking the document.
 * @returns A visitor that reports validation errors for this rule.
 * @example
 * ```ts
 * import { buildSchema, parse, validate } from 'graphql';
 * import { NoFragmentCyclesRule } from 'graphql/validation';
 *
 * const schema = buildSchema(`
 *   type Query {
 *     name: String
 *   }
 * `);
 *
 * const invalidDocument = parse(`
 *   fragment A on Query { ...B } fragment B on Query { ...A } query { ...A }
 * `);
 * const invalidErrors = validate(schema, invalidDocument, [NoFragmentCyclesRule]);
 *
 * invalidErrors.length; // => 1
 *
 * const validDocument = parse(`
 *   fragment A on Query { name } query { ...A }
 * `);
 * const validErrors = validate(schema, validDocument, [NoFragmentCyclesRule]); // => []
 * ```
 */
export function NoFragmentCyclesRule(
  context: ASTValidationContext,
): ASTVisitor {
  // Tracks already visited fragments to maintain O(N) and to ensure that cycles
  // are not redundantly reported.
  const visitedFrags = new Set<string>();

  // Array of AST nodes used to produce meaningful errors
  const spreadPath: Array<FragmentSpreadNode> = [];

  // Position in the spread path
  const spreadPathIndexByName: ObjMap<number | undefined> = Object.create(null);

  return {
    OperationDefinition: () => false,
    FragmentDefinition(node) {
      detectCycleIterative(node);
      return false;
    },
  };

  // Iterative DFS that mirrors the original recursive walk: it keeps the
  // current spread path explicitly so documents with very deep fragment chains
  // do not depend on the JavaScript call stack. It does not terminate when a
  // cycle is found but continues to explore the graph for all possible cycles.
  function detectCycleIterative(root: FragmentDefinitionNode): void {
    if (visitedFrags.has(root.name.value)) {
      return;
    }

    interface Frame {
      fragment: FragmentDefinitionNode;
      spreadNodes: ReadonlyArray<FragmentSpreadNode>;
      nextSpread: number;
    }

    const stack: Array<Frame> = [];

    const enterFragment = (fragment: FragmentDefinitionNode): void => {
      visitedFrags.add(fragment.name.value);
      spreadPathIndexByName[fragment.name.value] = spreadPath.length;
      stack.push({
        fragment,
        spreadNodes: context.getFragmentSpreads(fragment.selectionSet),
        nextSpread: 0,
      });
    };

    const leaveFragment = (fragment: FragmentDefinitionNode): void => {
      spreadPathIndexByName[fragment.name.value] = undefined;
      stack.pop();
    };

    enterFragment(root);

    while (stack.length !== 0) {
      const frame = stack[stack.length - 1];

      if (frame.nextSpread >= frame.spreadNodes.length) {
        leaveFragment(frame.fragment);
        if (stack.length !== 0) {
          spreadPath.pop();
        }
        continue;
      }

      const spreadNode = frame.spreadNodes[frame.nextSpread];
      frame.nextSpread += 1;
      const spreadName = spreadNode.name.value;
      const cycleIndex = spreadPathIndexByName[spreadName];

      spreadPath.push(spreadNode);
      if (cycleIndex === undefined) {
        const spreadFragment = context.getFragment(spreadName);
        if (spreadFragment && !visitedFrags.has(spreadName)) {
          enterFragment(spreadFragment);
        } else {
          spreadPath.pop();
        }
      } else {
        const cyclePath = spreadPath.slice(cycleIndex);
        const viaPath = cyclePath
          .slice(0, -1)
          .map((s) => '"' + s.name.value + '"')
          .join(', ');

        context.reportError(
          new GraphQLError(
            `Cannot spread fragment "${spreadName}" within itself` +
              (viaPath !== '' ? ` via ${viaPath}.` : '.'),
            { nodes: cyclePath },
          ),
        );
        spreadPath.pop();
      }
    }
  }
}
