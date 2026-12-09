/** @category Source */

import type { Source } from './source.ts';

// Match the last character of each line terminator, including CRLF.
const LineRegExp = /\n|\r(?!\n)/g;

/** Represents a location in a Source. */
export interface SourceLocation {
  /** One-indexed line number in the source document. */
  readonly line: number;
  /** One-indexed column number in the source document. */
  readonly column: number;
}

/**
 * Takes a Source and a UTF-8 character offset, and returns the corresponding
 * line and column as a SourceLocation.
 * @param source - The source document that contains the position.
 * @param position - The UTF-8 character offset in the source body.
 * @returns The 1-indexed line and column for the given source position.
 * @example
 * ```ts
 * import { Source, getLocation } from 'graphql/language';
 *
 * const source = new Source('type Query { hello: String }');
 * const location = getLocation(source, 13); // => { line: 1, column: 14 }
 * ```
 */
export function getLocation(source: Source, position: number): SourceLocation {
  const lineStarts = getLineStarts(source);
  // Binary search for the greatest line start not after the position.
  let low = 0;
  let high = lineStarts.length;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (lineStarts[mid] <= position) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return { line: low + 1, column: position + 1 - lineStarts[low] };
}

/** @internal */
export function getLocations(
  locations: ReadonlyArray<{ source: Source; start: number }>,
): Array<SourceLocation> {
  return locations.map(({ source, start }) => getLocation(source, start));
}

interface LineStartsCacheEntry {
  /** The body the line starts were computed from, used to detect mutation. */
  readonly body: string;
  /** The offset of the first character of each line, starting with 0. */
  readonly lineStarts: ReadonlyArray<number>;
}

const lineStartsCache = new WeakMap<Source, LineStartsCacheEntry>();

/**
 * Returns the offset of the first character of each line of the source body.
 *
 * The offsets are computed once per source body and cached, so that repeated
 * location lookups against the same source share a single coordinate system
 * and stay cheap regardless of how many errors are reported.
 *
 * @internal
 */
export function getLineStarts(source: Source): ReadonlyArray<number> {
  const cached = lineStartsCache.get(source);
  if (cached?.body === source.body) {
    return cached.lineStarts;
  }
  const body = source.body;
  const lineStarts = [0];
  for (const match of body.matchAll(LineRegExp)) {
    lineStarts.push(match.index + match[0].length);
  }
  lineStartsCache.set(source, { body, lineStarts });
  return lineStarts;
}
