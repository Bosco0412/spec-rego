// L064-json-patch: json.patch (RFC 6902 over Rego values, sets included), json.pointer_escape. Its row is in
// DESIGN.md "Leaves".
//
// OPA's v1/topdown/json.go: the patches apply in order and atomically -- any failure (a malformed patch object, an
// unrecognized op, a missing attribute, a path that does not resolve, a failed test) makes the whole call undefined,
// strict or not; only a non-array patches operand is an operand type error. A path is a JSON Pointer string (leading
// slashes trimmed, "~1" then "~0" unescaped per segment; "" is the root, "/" the empty-string key) or an array of
// path segments of any value. Operations go through the edit tree: add inserts (an array index shifts, "-" or the
// length appends, an object key is set), remove deletes, replace is delete then insert, move is render, delete,
// insert, copy is render then insert, test renders and compares. In a set an element is its own path segment, so
// adding to a set needs the last segment to equal the value, and editing inside an element replaces that element.

import { toBigInt } from '../core/number.js';
import { operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import {
  arrayOf, equal, isArray, isNumber, isObject, isSet, isString, objectOf, setOf,
} from '../core/value.js';

const FAIL = Symbol('patch-fail');
const DELETED = Symbol('patch-deleted');
const fail = () => { throw FAIL; };

const OPS = new Set(['add', 'remove', 'replace', 'move', 'copy', 'test']);

// parsePath: a pointer string or an array of segments, as OPA's parsePath; anything else fails the patch.
function parsePath(path) {
  if (isString(path)) {
    if (path === '') return [];
    return path.replace(/^\/+/, '').split('/')
      .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  }
  if (isArray(path)) return [...path];
  return fail();
}

// getPatch: the op, path and (where the op needs them) from/value attributes; extra attributes are ignored.
function getPatch(o) {
  if (!isObject(o)) fail();
  const attr = (name) => {
    const v = o.get(name);
    return v === undefined ? fail() : v;
  };
  const op = attr('op');
  if (!isString(op) || !OPS.has(op)) fail();
  const patch = { op, path: parsePath(attr('path')) };
  if (op === 'move' || op === 'copy') patch.from = parsePath(attr('from'));
  if (op === 'add' || op === 'replace' || op === 'test') patch.value = attr('value');
  return patch;
}

// An array index from a segment: "-" (only where allowed), a canonical decimal string, or an integer number.
function arrayIndex(seg, length, allowDash) {
  if (seg === '-') return allowDash ? length : fail();
  let n;
  if (isString(seg)) {
    if (!/^(0|[1-9][0-9]*)$/.test(seg)) fail();
    n = Number(seg);
  } else if (isNumber(seg)) {
    const b = toBigInt(seg);
    if (b === null || b < 0n || b > 9007199254740991n) fail();
    n = Number(b);
  } else fail();
  return n;
}

// The child of node at seg, or fail: an object's value, an array's element, a set's element itself.
function child(node, seg) {
  if (isObject(node)) {
    const v = node.get(seg);
    return v === undefined ? fail() : v;
  }
  if (isArray(node)) {
    const i = arrayIndex(seg, node.length, false);
    return i < node.length ? node[i] : fail();
  }
  if (isSet(node)) {
    const el = node.values().find((v) => equal(v, seg));
    return el === undefined ? fail() : el;
  }
  return fail();
}

const renderAt = (node, path) => path.reduce(child, node);

// node with the child at seg replaced by value (the child must exist, as child() checked).
function replaceChild(node, seg, value) {
  if (isObject(node)) return objectOf([...node.entries()].map(([k, v]) => [k, equal(k, seg) ? value : v]));
  if (isArray(node)) {
    const i = arrayIndex(seg, node.length, false);
    return arrayOf(node.map((v, j) => (j === i ? value : v)));
  }
  // A set: the edited element takes the old element's place.
  return setOf(node.values().map((v) => (equal(v, seg) ? value : v)));
}

// Insert value at seg directly under node (add's last step).
function insertHere(node, seg, value) {
  if (isObject(node)) return objectOf([...node.entries(), [seg, value]]);
  if (isArray(node)) {
    const i = arrayIndex(seg, node.length, true);
    if (i > node.length) fail();
    return arrayOf([...node.slice(0, i), value, ...node.slice(i)]);
  }
  if (isSet(node)) {
    if (!equal(seg, value)) fail();
    return setOf([...node.values(), value]);
  }
  return fail();
}

function insertAt(node, path, value) {
  if (path.length === 0) return value;
  const [seg, ...rest] = path;
  if (rest.length === 0) return insertHere(node, seg, value);
  return replaceChild(node, seg, insertAt(child(node, seg), rest, value));
}

// Delete seg directly under node (remove's last step); the target must exist.
function deleteHere(node, seg) {
  if (isObject(node)) {
    if (!node.has(seg)) fail();
    return objectOf(node.entries().filter(([k]) => !equal(k, seg)));
  }
  if (isArray(node)) {
    const i = arrayIndex(seg, node.length, false);
    if (i >= node.length) fail();
    return arrayOf(node.filter((_, j) => j !== i));
  }
  if (isSet(node)) {
    if (!node.has(seg)) fail();
    return setOf(node.values().filter((v) => !equal(v, seg)));
  }
  return fail();
}

function deleteAt(node, path) {
  if (path.length === 0) return DELETED;
  const [seg, ...rest] = path;
  if (rest.length === 0) return deleteHere(node, seg);
  return replaceChild(node, seg, deleteAt(child(node, seg), rest));
}

function applyPatch(doc, patch) {
  switch (patch.op) {
    case 'add': return insertAt(doc, patch.path, patch.value);
    case 'remove': return deleteAt(doc, patch.path);
    case 'replace': return insertAt(deleteAt(doc, patch.path), patch.path, patch.value);
    case 'move': {
      const chunk = renderAt(doc, patch.from);
      return insertAt(deleteAt(doc, patch.from), patch.path, chunk);
    }
    case 'copy': return insertAt(doc, patch.path, renderAt(doc, patch.from));
    case 'test': {
      if (!equal(renderAt(doc, patch.path), patch.value)) fail();
      return doc;
    }
    default: return fail();
  }
}

function jsonPatch([target, operations]) {
  if (!isArray(operations)) throw operandTypeError('json.patch', 2, operations, 'array');
  try {
    let doc = target;
    for (const o of operations) doc = applyPatch(doc, getPatch(o));
    return doc === DELETED ? undefined : doc;
  } catch (err) {
    if (err === FAIL) return undefined;
    throw err;
  }
}

function pointerEscape([token]) {
  if (!isString(token)) throw operandTypeError('json.pointer_escape', 1, token, 'string');
  return token.replaceAll('~', '~0').replaceAll('/', '~1');
}

defineBuiltin('json.patch', { fn: jsonPatch });
defineBuiltin('json.pointer_escape', { fn: pointerEscape });
