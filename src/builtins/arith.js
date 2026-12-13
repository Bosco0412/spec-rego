// L038-arith: Arithmetic: `+ - * / %` and unary minus (the parser's `minus(0, x)`), set difference, and the text
// of a result. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0 (topdown/arithmetic.go) runs each operation in the narrowest representation that holds the operands
// exactly. `plus`, `minus`, `mul` and `rem` on two integer-valued operands (1.0 and 1e3 count) are exact big.Int
// arithmetic, so 49649733057 + 1 and a 40-digit product keep every digit. Anything else, and every `div` whose
// quotient is not a small exact integer, goes through math/big.Float at its default precision: NumberToFloat parses
// the operand's decimal text into a 64-bit mantissa (round to nearest, ties to even), the operation rounds its exact
// result to 64 bits the same way, and FloatToNumber prints an integer-valued result in full ('f', -1) and any other
// with the shortest decimal that parses back to the same float ('g', -1: exponent form below 1e-4 and from 1e6).
// `rem` has no float form: a non-integer operand is "modulo on floating-point number". A zero divisor is "divide by
// zero" / "modulo by zero", and 0 / -1 is the float -0, printed "-0". `minus` on two sets is their difference; its
// operand errors are OPA's builtinMinus wording, quirks included (a set minus a string complains operand 2 must be
// number).
//
// L005-eval answers these five names inside the evaluator (eval/eval/builtins.js SIMPLE_BUILTINS) as a stopgap with
// exact decimal arithmetic until this leaf lands. Registering the table entries alone would never be reached, so
// this module also retires the five names from SIMPLE_BUILTINS, as L015-compare does for its six.
//
import { SIMPLE_BUILTINS } from '../eval/eval/builtins.js';
import { builtinError, operandOf, operandTypeError } from '../core/operands.js';
import { decimalOf, num } from '../core/number.js';
import { addFloat, floatOf, floatText, mulFloat, quoFloat } from './arith/float.js';
import { defineBuiltin } from '../core/registry.js';
import { isNumber, isSet, setOf } from '../core/value.js';

for (const name of ['plus', 'minus', 'mul', 'div', 'rem']) SIMPLE_BUILTINS.delete(name);

const EXACT_DIGITS = 250000; // exact integer results longer than this print as a dummy of the same magnitude class
const HUGE = `1${'0'.repeat(70000)}`;

// n as an exact bigint when integer-valued and of at most cap digits, 'huge' when integer-valued past the cap,
// null when not integer-valued. OPA's NumberToInt, with a size cap where its result text is unprintable anyway.
function intOf(n, cap) {
  const d = decimalOf(n);
  if (d.sign === 0) return 0n;
  if (BigInt(d.digits.length) > d.exp) return null;
  if (d.exp > BigInt(cap)) return 'huge';
  return BigInt(d.sign) * BigInt(d.digits) * 10n ** (d.exp - BigInt(d.digits.length));
}

const intText = (x) => num(x.toString().length > EXACT_DIGITS ? (x < 0n ? `-${HUGE}` : HUGE) : x.toString());

function floatOp(name, a, b) {
  const x = floatOf(a);
  const y = floatOf(b);
  if (name === 'plus') return num(floatText(addFloat(x, y)));
  if (name === 'minus') return num(floatText(addFloat(x, { ...y, neg: !y.neg })));
  if (name === 'mul') return num(floatText(mulFloat(x, y)));
  return num(floatText(quoFloat(x, y)));
}

// plus / minus / mul on numbers: exact over integers, float otherwise (OPA's arithOp.eval).
function arith(name, a, b) {
  const cap = name === 'mul' ? EXACT_DIGITS : 1000000;
  const x = intOf(a, cap);
  const y = intOf(b, cap);
  if (typeof x === 'bigint' && typeof y === 'bigint') {
    return intText(name === 'plus' ? x + y : name === 'minus' ? x - y : x * y);
  }
  return floatOp(name, a, b);
}

function divideValues(a, b) {
  if (decimalOf(b).sign === 0) throw builtinError('div', 'divide by zero');
  return floatOp('div', a, b);
}

function remValues(a, b) {
  const x = intOf(a, 1000000);
  const y = intOf(b, 1000000);
  if (typeof x === 'bigint' && typeof y === 'bigint') {
    if (y === 0n) throw builtinError('rem', 'modulo by zero');
    return num(x % y);
  }
  if (x === null || y === null) throw builtinError('rem', 'modulo on floating-point number');
  const da = decimalOf(a);
  const db = decimalOf(b);
  // Past an int32 decimal exponent OPA's NumberToInt fails outright, huge integer or not (its own rem test).
  if (da.exp > 2147483647n || db.exp > 2147483647n) throw builtinError('rem', 'modulo on floating-point number');
  // An integer operand past the cap: a zero divisor still errors, a smaller dividend is its own remainder, and a
  // capped divisor divides the huge dividend by modular arithmetic on its decimal digits.
  if (decimalOf(b).sign === 0) throw builtinError('rem', 'modulo by zero');
  if (da.exp < db.exp || (da.exp === db.exp && da.digits <= db.digits)) return a;
  if (typeof y === 'bigint') {
    const mod = y < 0n ? -y : y;
    let r = BigInt(da.digits) % mod;
    let base = 10n % mod;
    let zeros = da.exp - BigInt(da.digits.length);
    while (zeros > 0n) {
      if (zeros & 1n) r = (r * base) % mod;
      base = (base * base) % mod;
      zeros >>= 1n;
    }
    return num(BigInt(da.sign) * r);
  }
  throw builtinError('rem', 'modulo on floating-point number');
}

function minusValues(a, b) {
  if (isNumber(a) && isNumber(b)) return arith('minus', a, b);
  if (isSet(a) && isSet(b)) return setOf([...a.values()].filter((v) => !b.has(v)));
  if (!isNumber(a) && !isSet(a)) throw operandTypeError('minus', 1, a, 'number', 'set');
  if (isNumber(b)) throw operandTypeError('minus', 2, b, 'set');
  throw operandTypeError('minus', 2, b, 'number');
}

const numbers = (name, a, b) => [operandOf(name, 1, a, 'number'), operandOf(name, 2, b, 'number')];

defineBuiltin('plus', { fn: ([a, b]) => arith('plus', ...numbers('plus', a, b)) });
defineBuiltin('minus', { fn: ([a, b]) => minusValues(a, b) });
defineBuiltin('mul', { fn: ([a, b]) => arith('mul', ...numbers('mul', a, b)) });
defineBuiltin('div', { fn: ([a, b]) => divideValues(...numbers('div', a, b)) });
defineBuiltin('rem', { fn: ([a, b]) => remValues(...numbers('rem', a, b)) });

// add(a, b): the RegoNumber a + b.
export const add = (a, b) => arith('plus', a, b);

// subtract(a, b): the RegoNumber a - b.
export const subtract = (a, b) => arith('minus', a, b);

// multiply(a, b): the RegoNumber a * b.
export const multiply = (a, b) => arith('mul', a, b);

// divide(a, b): the RegoNumber a / b; throws div's errors.
export const divide = (a, b) => divideValues(a, b);
