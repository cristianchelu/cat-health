import assert from 'node:assert';
import { isDeepStrictEqual } from 'node:util';
import { syncBuiltinESMExports } from 'node:module';
import type { DOMWindow } from 'jsdom';

/**
 * Makes a failing `node:assert/strict` comparison on DOM values report a short
 * preview instead of exhausting the machine's memory. Node builds that report by
 * inspecting both values 1000 levels deep and diffing the lines with memory that
 * grows with their square, and a React-rendered node reaches its whole fiber tree.
 * Remove this module and its call in `register.ts` once Node bounds that report:
 * https://github.com/nodejs/node/issues/61346 and
 * https://github.com/nodejs/node/issues/68172.
 */
export function installDomSafeAssert(window: DOMWindow): void {
  const sanitize = domSanitizer(window);
  const { strict } = assert;

  const identity = (operator: 'strictEqual' | 'notStrictEqual') =>
    function compare(actual: unknown, expected: unknown, message?: unknown) {
      if (Object.is(actual, expected) === (operator === 'strictEqual')) return;
      fail(actual, expected, operator, message, compare);
    };

  // Deep comparisons run on the sanitized copies, so a node only equals itself
  // and two fiber trees are never walked against each other.
  const deep = (operator: 'deepStrictEqual' | 'notDeepStrictEqual') =>
    function compare(actual: unknown, expected: unknown, message?: unknown) {
      const left = sanitize(actual);
      const right = sanitize(expected);
      if (isDeepStrictEqual(left, right) === (operator === 'deepStrictEqual')) {
        return;
      }
      fail(left, right, operator, message, compare);
    };

  function fail(
    actual: unknown,
    expected: unknown,
    operator: string,
    message: unknown,
    stackStartFn: (...args: never[]) => void,
  ): never {
    if (message instanceof Error) throw message;
    throw new assert.AssertionError({
      actual: sanitize(actual),
      expected: sanitize(expected),
      operator,
      message: typeof message === 'string' ? message : undefined,
      stackStartFn,
    });
  }

  const strictEqual = identity('strictEqual');
  const notStrictEqual = identity('notStrictEqual');
  const deepStrictEqual = deep('deepStrictEqual');
  const notDeepStrictEqual = deep('notDeepStrictEqual');
  const replacements = {
    equal: strictEqual,
    strictEqual,
    notEqual: notStrictEqual,
    notStrictEqual,
    deepEqual: deepStrictEqual,
    deepStrictEqual,
    notDeepEqual: notDeepStrictEqual,
    notDeepStrictEqual,
  };
  for (const [name, replacement] of Object.entries(replacements)) {
    Object.defineProperty(strict, name, {
      value: replacement,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }
  syncBuiltinESMExports();
}

interface DomToken {
  readonly dom: string;
  readonly id: number;
}

const PREVIEW_LENGTH = 160;

/**
 * A copy of a value with every DOM node, node list and the window swapped for a
 * token naming it, the same token for the same node, so a failure prints that.
 * Arrays and plain objects are copied; anything else is passed through as is.
 */
function domSanitizer(window: DOMWindow): (value: unknown) => unknown {
  const tokens = new WeakMap<object, DomToken>();
  let nextId = 1;

  const token = (target: object, dom: string): DomToken => {
    const known = tokens.get(target);
    if (known) return known;
    const created = Object.freeze({ dom, id: nextId++ });
    tokens.set(target, created);
    return created;
  };

  const preview = (node: Node): string => {
    const markup =
      node instanceof window.Element
        ? node.outerHTML
        : `${node.nodeName} ${JSON.stringify(node.textContent ?? '')}`;
    if (markup.length <= PREVIEW_LENGTH) return markup;
    return `${markup.slice(0, PREVIEW_LENGTH)}…`;
  };

  const sanitize = (value: unknown, copies: Map<object, unknown>): unknown => {
    if (typeof value !== 'object' || value === null) return value;
    if (value === window) return token(value, 'window');
    if (value instanceof window.Node) return token(value, preview(value));
    if (
      value instanceof window.NodeList ||
      value instanceof window.HTMLCollection
    ) {
      return {
        domList: Array.from(value, (node) => token(node, preview(node))),
      };
    }
    const copied = copies.get(value);
    if (copied !== undefined) return copied;
    if (Array.isArray(value)) {
      const copy: unknown[] = [];
      copies.set(value, copy);
      for (const item of value) copy.push(sanitize(item, copies));
      return copy;
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return value;
    const copy: Record<string, unknown> = Object.create(prototype);
    copies.set(value, copy);
    for (const [key, item] of Object.entries(value)) {
      copy[key] = sanitize(item, copies);
    }
    return copy;
  };

  return (value) => sanitize(value, new Map());
}
