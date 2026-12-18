// L064-json-patch: json.patch and json.pointer_escape (DESIGN.md "Leaves").

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (expr, strict) => JSON.parse(rego({ query: `x := ${expr}`, strict, input: '1' }))
  .map((row) => row.bindings.x);

test('add, remove, replace, move, copy, test over objects and arrays', () => {
  assert.deepEqual(run('json.patch({"a": [1, 3]}, [{"op": "add", "path": "/a/1", "value": 2}])'), [{ a: [1, 2, 3] }]);
  assert.deepEqual(run('json.patch([1, 2], [{"op": "add", "path": "/-", "value": 3}])'), [[1, 2, 3]]);
  assert.deepEqual(run('json.patch({"a": 1, "b": 2}, [{"op": "remove", "path": "a"}])'), [{ b: 2 }]);
  assert.deepEqual(run('json.patch({"a": 1}, [{"op": "replace", "path": "/a", "value": 9}])'), [{ a: 9 }]);
  assert.deepEqual(run('json.patch({"a": 1}, [{"op": "move", "from": "/a", "path": "/b"}])'), [{ b: 1 }]);
  assert.deepEqual(run('json.patch({"a": 1}, [{"op": "copy", "from": "/a", "path": "/b"}])'), [{ a: 1, b: 1 }]);
  assert.deepEqual(run('json.patch({"a": 1}, [{"op": "test", "path": "/a", "value": 1}])'), [{ a: 1 }]);
  assert.deepEqual(run('json.patch({"a": 1}, [{"op": "add", "path": "", "value": [1]}])'), [[1]]);
  assert.deepEqual(run('json.patch({}, [{"op": "add", "path": "/", "value": 1}])'), [{ '': 1 }]);
});

test('sets: an element is its own path segment', () => {
  assert.deepEqual(run('json.patch({"s": {"a", "b"}}, [{"op": "add", "path": "s/c", "value": "c"}])'), [{ s: ['a', 'b', 'c'] }]);
  assert.deepEqual(run('json.patch({"s": {"a", "b"}}, [{"op": "remove", "path": "s/a"}])'), [{ s: ['b'] }]);
  assert.deepEqual(run('json.patch({[1]}, [{"op": "add", "path": [[1], 1], "value": 2}])'), [[[1, 2]]]);
  assert.deepEqual(run('json.patch({"s": {"a"}}, [{"op": "add", "path": "s/b", "value": "c"}])'), []);
});

test('any failure is undefined, even strict; a non-array patches operand is a type error', () => {
  assert.deepEqual(run('json.patch({}, [{"op": "add", "path": "/a/b", "value": 1}])', true), []);
  assert.deepEqual(run('json.patch([1], [{"op": "test", "path": "/01", "value": 1}])'), []);
  assert.deepEqual(run('json.patch({}, [{"op": "spam", "path": "/a"}])'), []);
  assert.deepEqual(run('json.patch({}, [{"op": "add", "path": "/a"}])'), []);
});

test('json.pointer_escape', () => {
  assert.deepEqual(run('json.pointer_escape("a/b~c")'), ['a~1b~0c']);
  assert.deepEqual(run('json.pointer_escape("~1")'), ['~01']);
});
