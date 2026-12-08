import { describe, it } from 'node:test';

import { expect } from 'chai';

import { expectJSON } from '../../__testUtils__/expectJSON.ts';

import { GraphQLError } from '../../error/GraphQLError.ts';

import type { DirectiveNode } from '../../language/ast.ts';
import { parse } from '../../language/parser.ts';

import { buildSchema } from '../../utilities/buildASTSchema.ts';

import { validate, validateSDL } from '../validate.ts';
import type { ValidationContext } from '../ValidationContext.ts';

import { testSchema } from './harness.ts';

describe('Validate: Supports full validation', () => {
  it('validates queries', () => {
    const doc = parse(`
      query {
        human {
          pets {
            ... on Cat {
              meowsVolume
            }
            ... on Dog {
              barkVolume
            }
          }
        }
      }
    `);

    const errors = validate(testSchema, doc);
    expectJSON(errors).toDeepEqual([]);
  });

  it('detects unknown fields', () => {
    const doc = parse(`
      {
        unknown
      }
    `);

    const errors = validate(testSchema, doc);
    expectJSON(errors).toDeepEqual([
      {
        locations: [{ line: 3, column: 9 }],
        message: 'Cannot query field "unknown" on type "QueryRoot".',
      },
    ]);
  });

  it('validates using a custom rule', () => {
    const schema = buildSchema(`
      directive @custom(arg: String) on FIELD

      type Query {
        foo: String
      }
    `);

    const doc = parse(`
      query {
        name @custom
      }
    `);

    function customRule(context: ValidationContext) {
      return {
        Directive(node: DirectiveNode) {
          const directiveDef = context.getDirective();
          const error = new GraphQLError(
            'Reporting directive: ' + String(directiveDef),
            { nodes: node },
          );
          context.reportError(error);
        },
      };
    }

    const errors = validate(schema, doc, [customRule]);
    expectJSON(errors).toDeepEqual([
      {
        message: 'Reporting directive: @custom',
        locations: [{ line: 3, column: 14 }],
      },
    ]);
  });
});

describe('Validate: Limit maximum number of validation errors', () => {
  const query = `
    {
      firstUnknownField
      secondUnknownField
      thirdUnknownField
    }
  `;
  const doc = parse(query, { noLocation: true });

  function validateDocument(options: { maxErrors?: number }) {
    return validate(testSchema, doc, undefined, options);
  }

  function invalidFieldError(fieldName: string) {
    return {
      message: `Cannot query field "${fieldName}" on type "QueryRoot".`,
    };
  }

  it('when maxErrors is equal to number of errors', () => {
    const errors = validateDocument({ maxErrors: 3 });
    expectJSON(errors).toDeepEqual([
      invalidFieldError('firstUnknownField'),
      invalidFieldError('secondUnknownField'),
      invalidFieldError('thirdUnknownField'),
    ]);
  });

  it('when maxErrors is less than number of errors', () => {
    const errors = validateDocument({ maxErrors: 2 });
    expectJSON(errors).toDeepEqual([
      invalidFieldError('firstUnknownField'),
      invalidFieldError('secondUnknownField'),
      {
        message:
          'Too many validation errors, error limit reached. Validation aborted.',
      },
    ]);
  });

  it('captures exceptions thrown by rules instead of escaping', () => {
    function customRule() {
      return {
        Field() {
          throw new Error('Error from custom rule!');
        },
      };
    }
    const errors = validate(testSchema, doc, [customRule], {
      maxErrors: 1,
    });
    expect(errors).to.have.lengthOf(1);
    expect(errors[0].message).to.equal(
      'Validation aborted due to an internal error.',
    );
    expect((errors[0].cause as Error).message).to.equal(
      'Error from custom rule!',
    );
  });
});

describe('operation and variable definition descriptions', () => {
  it('validates operation with description and variable descriptions', () => {
    const schema = buildSchema(
      'type Query { field(a: Int, b: String): String }',
    );
    const query = `
        "Operation description"
        query myQuery(
          "Variable a description"
          $a: Int,
          """Variable b\nmultiline description"""
          $b: String
        ) {
          field(a: $a, b: $b)
        }
      `;
    const ast = parse(query);
    const errors = validate(schema, ast);
    expect(errors.length).to.equal(0);
  });
});

describe('Validate: resource limits scale with document size', () => {
  const schema = buildSchema(`
    type Query { a: A }
    type A { a: A leaf: String other: String }
  `);

  // Builds many operations, each with its own long linear fragment chain.
  // The document is large but every part of it is valid and linear, so it must
  // never be falsely aborted.
  function buildLargeLinearDocument(
    operations: number,
    depth: number,
    fieldsPerLevel: number,
  ): string {
    let text = '';
    for (let operation = 0; operation < operations; operation++) {
      for (let level = 0; level < depth; level++) {
        const next =
          level === depth - 1 ? 'leaf' : `...F${operation}_${level + 1}`;
        let body = 'leaf ';
        for (let field = 0; field < fieldsPerLevel; field++) {
          body += `a { ${next} } `;
        }
        text += `fragment F${operation}_${level} on A { ${body} }\n`;
      }
      text += `query Q${operation} { a { ...F${operation}_0 } }\n`;
    }
    return text;
  }

  it('does not abort large but linear valid documents', () => {
    const document = parse(buildLargeLinearDocument(130, 60, 6));
    const errors = validate(schema, document);
    expect(errors).to.deep.equal([]);
  });

  it('still aborts documents with super-linear comparison work', () => {
    // Many fields share one response name, producing quadratic pairwise
    // comparisons from a small source document.
    const conflictingFields = Array.from({ length: 800 }, (_value, index) =>
      index % 2 === 0 ? 'x: leaf' : 'x: other',
    ).join(' ');
    const document = parse(`query { ${conflictingFields} }`);
    const errors = validate(schema, document);
    expect(errors).to.have.lengthOf(1);
    const abort = errors[0];
    expect(abort.message).to.equal('Validation aborted.');
    // The abort must point at the concrete selection set that tripped it.
    expect(abort.locations).to.deep.equal([{ line: 1, column: 7 }]);
  });

  it('produces independent abort errors that do not share state', () => {
    const conflictingFields = Array.from({ length: 800 }, (_value, index) =>
      index % 2 === 0 ? 'x: leaf' : 'x: other',
    ).join(' ');
    const firstErrors = validate(
      schema,
      parse(`query { ${conflictingFields} }`),
    );
    const secondErrors = validate(
      schema,
      parse(`query { ${conflictingFields} }`),
    );

    expect(firstErrors[0]).to.not.equal(secondErrors[0]);

    // Extensions attached to one abort cannot leak into the next document.
    const firstExtensions: { [key: string]: unknown } =
      firstErrors[0].extensions;
    firstExtensions.polluted = true;
    const secondExtensions: { [key: string]: unknown } =
      secondErrors[0].extensions;
    expect(secondExtensions.polluted).to.equal(undefined);
  });

  it('reports rule exceptions in the errors array with their cause', () => {
    function throwingRule() {
      return {
        Field() {
          throw new Error('Boom from a rule');
        },
      };
    }
    const document = parse('{ leaf }');
    const errors = validate(schema, document, [throwingRule]);
    expect(errors).to.have.lengthOf(1);
    expect(errors[0].message).to.equal(
      'Validation aborted due to an internal error.',
    );
    expect((errors[0].cause as Error).message).to.equal('Boom from a rule');
  });

  it('captures exceptions thrown by SDL rules instead of escaping', () => {
    function throwingSDLRule() {
      return {
        Name() {
          throw new Error('Boom from an SDL rule');
        },
      };
    }
    const document = parse('type Query { leaf: String }');
    const errors = validateSDL(document, undefined, [throwingSDLRule]);
    expect(errors).to.have.lengthOf(1);
    expect(errors[0].message).to.equal(
      'Validation aborted due to an internal error.',
    );
    expect((errors[0].cause as Error).message).to.equal(
      'Boom from an SDL rule',
    );
  });
});
