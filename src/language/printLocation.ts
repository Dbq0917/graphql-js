/** @category Source */

import type { Location } from './ast.ts';
import type { SourceLocation } from './location.ts';
import { getLineStarts, getLocation } from './location.ts';
import type { Source } from './source.ts';

/**
 * Render a helpful description of the location in the GraphQL Source document.
 * @param location - The AST location to print.
 * @returns A formatted source excerpt with line and column information.
 * @example
 * ```ts
 * import { parse, printLocation } from 'graphql/language';
 *
 * const document = parse('type Query { hello: String }');
 * const location = document.definitions[0].loc;
 *
 * if (location) {
 *   const printed = printLocation(location); // => 'GraphQL request:1:1\n1 | type Query { hello: String }\n  | ^'
 * }
 * ```
 */
export function printLocation(location: Location): string {
  return printSourceLocation(
    location.source,
    getLocation(location.source, location.start),
  );
}

/**
 * Render a helpful description of the location in the GraphQL Source document.
 * @param source - The source document that contains the location.
 * @param sourceLocation - The 1-indexed line and column to print.
 * @returns A formatted source excerpt with line and column information.
 * @example
 * ```ts
 * import { Source, printSourceLocation } from 'graphql/language';
 *
 * const source = new Source('type Query { hello: String }');
 * const printed = printSourceLocation(source, { line: 1, column: 14 }); // => 'GraphQL request:1:14\n1 | type Query { hello: String }\n  |              ^'
 * ```
 */
export function printSourceLocation(
  source: Source,
  sourceLocation: SourceLocation,
): string {
  const firstLineColumnOffset = source.locationOffset.column - 1;
  const body = source.body;
  const lineStarts = getLineStarts(source);

  const lineIndex = sourceLocation.line - 1;
  const lineOffset = source.locationOffset.line - 1;
  const lineNum = sourceLocation.line + lineOffset;

  const columnOffset = sourceLocation.line === 1 ? firstLineColumnOffset : 0;
  const columnNum = sourceLocation.column + columnOffset;
  const locationStr = `${source.name}:${lineNum}:${columnNum}\n`;

  /* node:coverage ignore next 2 */
  const locationLine = getLine(body, lineStarts, lineIndex) ?? '';
  const paddedLocationLine =
    sourceLocation.line === 1 && firstLineColumnOffset > 0
      ? ' '.repeat(firstLineColumnOffset) + locationLine
      : locationLine;

  // Special case for minified documents
  if (paddedLocationLine.length > 120) {
    const subLineCount = Math.ceil(paddedLocationLine.length / 80);
    const subLine = (index: number): string =>
      paddedLocationLine.slice(index * 80, (index + 1) * 80);

    // At EOF, point just after the last character, even in a full chunk.
    const zeroBasedColumn = columnNum - 1;
    const subLineIndex = Math.min(
      Math.floor(zeroBasedColumn / 80),
      subLineCount - 1,
    );
    const subLineColumnNum = columnNum - subLineIndex * 80;

    // Only print the chunks near the location: always the first chunk for
    // context, then the chunks immediately around the caret, eliding the
    // rest so that errors deep into a long line stay cheap to print.
    const contextStart = Math.max(1, subLineIndex - 1);
    const contextLines: Array<readonly [string, string]> = [];
    if (contextStart > 1) {
      contextLines.push(['|', '...']);
    }
    for (let i = contextStart; i <= subLineIndex; i++) {
      contextLines.push(['|', subLine(i)]);
    }

    return (
      locationStr +
      printPrefixedLines([
        [`${lineNum} |`, subLine(0)],
        ...contextLines,
        ['|', '^'.padStart(subLineColumnNum)],
        [
          '|',
          subLineIndex + 1 < subLineCount
            ? subLine(subLineIndex + 1)
            : undefined,
        ],
      ])
    );
  }

  return (
    locationStr +
    printPrefixedLines([
      // Lines specified like this: ["prefix", "string"],
      [`${lineNum - 1} |`, getLine(body, lineStarts, lineIndex - 1)],
      [`${lineNum} |`, paddedLocationLine],
      ['|', '^'.padStart(columnNum)],
      [`${lineNum + 1} |`, getLine(body, lineStarts, lineIndex + 1)],
    ])
  );
}

function getLine(
  body: string,
  lineStarts: ReadonlyArray<number>,
  lineIndex: number,
): string | undefined {
  if (lineIndex < 0 || lineIndex >= lineStarts.length) {
    return undefined;
  }
  const start = lineStarts[lineIndex];
  let end =
    lineIndex + 1 < lineStarts.length ? lineStarts[lineIndex + 1] : body.length;
  // Strip the trailing line terminator, if any.
  if (end > start) {
    const lastCode = body.charCodeAt(end - 1);
    if (lastCode === 10) {
      // \n, or \r\n
      end -= body.charCodeAt(end - 2) === 13 ? 2 : 1;
    } else if (lastCode === 13) {
      // \r
      end -= 1;
    }
  }
  return body.slice(start, end);
}

function printPrefixedLines(
  lines: ReadonlyArray<readonly [string, string | undefined]>,
): string {
  const existingLines = lines.filter(
    (line): line is readonly [string, string] => line[1] !== undefined,
  );

  const padLen = Math.max(...existingLines.map(([prefix]) => prefix.length));
  return existingLines
    .map(
      ([prefix, line]) =>
        prefix.padStart(padLen) + (line === '' ? '' : ' ' + line),
    )
    .join('\n');
}
