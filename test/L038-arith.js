// L038-arith: `+ - * / %`, unary minus, set difference, and the text of a result (DESIGN.md "Leaves").
// Expected outcomes are OPA v1.23.0's: exact big.Int arithmetic on integer-valued operands, otherwise
// math/big.Float at 64-bit precision with FloatToNumber's printing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { num } from '../src/core/number.js';
import { add, divide, multiply, subtract } from '../src/builtins/arith.js';

const run = (query, extra = {}) => rego({ query, ...extra });
const value = (query, extra) => /"x":(-?[0-9][^,}]*|\[[^\]]*\])/.exec(run(query, extra))[1];

function builtinError(query, code, message, extra = {}) {
  assert.throws(() => run(query, { strict: true, ...extra }), (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', code, message]);
    return true;
  });
}

test('integer-valued operands are exact, however written', () => {
  assert.equal(value('x = 1 + 2'), '3');
  assert.equal(value('x = 49649733057 + 1'), '49649733058');
  assert.equal(value('x = 1e30 + 1'), '1000000000000000000000000000001');
  assert.equal(value('x = 2.0 * 3.00'), '6');
  assert.equal(value('x = 123456789123456789 * 987654321987654321'), '121932631356500531347203169112635269');
  assert.equal(value('x = 9007199254740993 - 9007199254740992'), '1');
  assert.equal(value('x = -5 + 5'), '0');
  assert.equal(value('x = 1e100 * 1e100'), `1${'0'.repeat(200)}`);
});

test('non-integer operands go through a 64-bit float', () => {
  assert.equal(value('x = 0.1 + 0.2'), '0.3');
  assert.equal(value('x = 1.5 + 1.5'), '3');
  assert.equal(value('x = 10 - 0.1'), '9.9');
  assert.equal(value('x = 2.5 * 4'), '10');
  assert.equal(value('x = 0.5 - 0.727'), '-0.22700000000000000001');
  // An integer operand beside a fraction is parsed as a float too, and rounds past 64 bits.
  assert.equal(value('x = 18446744073709551617 + 0.5'), '18446744073709551616');
});

test('division is a float quotient, printed in full when integer-valued', () => {
  assert.equal(value('x = 5 / 2'), '2.5');
  assert.equal(value('x = 4 / 2'), '2');
  assert.equal(value('x = 1 / 3'), '0.33333333333333333334');
  assert.equal(value('x = 2 / 3'), '0.6666666666666666667');
  assert.equal(value('x = 18446744073709551616 / 2'), '9223372036854775808');
  assert.equal(value('x = 1e30 / 1'), '1000000000000000000024696061952');
  assert.equal(value('x = 0 / -1'), '-0');
  assert.equal(value('x = -0 / 1'), '-0');
  assert.equal(value('x = -0 / -1'), '0');
});

test('shortest g printing: exponent below 1e-4 and from 1e6', () => {
  assert.equal(value('x = 100000.5 + 0'), '100000.5');
  assert.equal(value('x = 1234567.8 + 0'), '1.2345678e+06');
  assert.equal(value('x = 0.0001 + 0'), '0.0001');
  assert.equal(value('x = 0.00001 + 0'), '1e-05');
  assert.equal(value('x = 1 / 1e100'), '1.00000000000000000004e-100');
  assert.equal(value('x = -1234567.8 + 0'), '-1.2345678e+06');
});

test('remainder is integer-only, sign of the dividend', () => {
  assert.equal(value('x = 7 % 4'), '3');
  assert.equal(value('x = -7 % 4'), '-3');
  assert.equal(value('x = 7 % -4'), '3');
  assert.equal(value('x = 7.0 % 4'), '3');
  assert.equal(value('x = 1e30 % 7'), '1');
  builtinError('x = 7 % 0', 'eval_builtin_error', 'rem: modulo by zero');
  builtinError('x = 7 % 0.0', 'eval_builtin_error', 'rem: modulo by zero');
  builtinError('x = 1.1 % 1', 'eval_builtin_error', 'rem: modulo on floating-point number');
  builtinError('x = 1.5 % 0', 'eval_builtin_error', 'rem: modulo on floating-point number');
});

test('divide by zero, strict and not', () => {
  builtinError('x = 1 / 0', 'eval_builtin_error', 'div: divide by zero');
  builtinError('x = 1 / 0.0', 'eval_builtin_error', 'div: divide by zero');
  builtinError('x = 1 / -0', 'eval_builtin_error', 'div: divide by zero');
  assert.equal(run('x = 1 / 0'), '[]');
  assert.equal(run('x = 1.1 % 1'), '[]');
});

test('set difference and minus operand errors', () => {
  assert.equal(value('x = {1, 2, 3} - {2}'), '[1,3]');
  assert.equal(value('x = {1, "c"} - {"c", 1}'), '[]');
  assert.equal(value('x = set() - {1}'), '[]');
  const input = '{"s":[1]}';
  builtinError('x = {1} - input.s[0]', 'eval_type_error', 'minus: operand 2 must be set but got number', { input });
  assert.throws(() => run('x = input.s - {1}', { strict: true, input }), /operand 1 must be one of \{number, set\} but got array/);
  assert.throws(() => run('x = {1} - input.s', { strict: true, input }), /operand 2 must be number but got array/);
});

test('operand type errors name the operand', () => {
  const input = '{"s":"a"}';
  assert.throws(() => run('x = 1 + input.s', { strict: true, input }), /plus: operand 2 must be number but got string/);
  assert.throws(() => run('x = input.s * 1', { strict: true, input }), /mul: operand 1 must be number but got string/);
  assert.throws(() => run('x = input.s / 1', { strict: true, input }), /div: operand 1 must be number but got string/);
  assert.equal(run('x = 1 + input.s', { input }), '[]');
});

test('unary minus and undefined operands', () => {
  assert.equal(value('x = -1.5'), '-1.5');
  assert.equal(value('x = -input.a', { input: '{"a":2.5}' }), '-2.5');
  assert.equal(run('x = input.zzz + 1', { input: '{}' }), '[]');
  assert.equal(run('x = 1 + input.zzz', { input: '{}' }), '[]');
});

test('the exported helpers', () => {
  assert.equal(add(num('0.1'), num('0.2')).text, '0.3');
  assert.equal(subtract(num('1e30'), num('1')).text, '999999999999999999999999999999');
  assert.equal(multiply(num('2.5'), num('4')).text, '10');
  assert.equal(divide(num('1'), num('3')).text, '0.33333333333333333334');
  assert.throws(() => divide(num('1'), num('0')), /div: divide by zero/);
});
