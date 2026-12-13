// L038-arith's float engine: OPA's math/big.Float at its default 64-bit precision, as {neg, m, k} with value
// (-1)^neg * m * 2^k and m a 64-bit mantissa (0 for zero, whose sign is kept). Parsing a decimal text, the four
// operations, and printing (FloatToNumber: integer-valued in full, otherwise the shortest decimal that parses
// back, in 'g' form) all round to nearest, ties to even. Rounding helpers take an exact integer m with a sticky
// bit for a discarded fraction in [0, 1) of m's last place; callers keep GUARD spare bits under the mantissa
// whenever a fraction was discarded, so the sticky bit alone decides ties. Decimal exponents past MAX_EXP (where
// OPA's own big.Float parse eventually panics) are approximated from the leading digits rather than materialised.

import { decimalOf } from '../../core/number.js';

const PREC = 64;
const GUARD = 192;
const MAX_EXP = 2000000n; // decimal exponent magnitude scaled exactly; past it, leading digits decide
const EXACT_DIGITS = 250000; // exact integer results longer than this print as a dummy of the same magnitude class
const HUGE = `1${'0'.repeat(70000)}`;

const bitLen = (x) => x.toString(2).length;

// The float nearest (m + f) * 2^k, 0 <= f < 1 and f > 0 exactly when sticky, ties to even. m > 0.
function roundFloat(neg, m, k, sticky) {
  let mm = m;
  let kk = k;
  const len = bitLen(mm);
  if (len < PREC) {
    mm <<= BigInt(PREC - len);
    kk -= BigInt(PREC - len);
  } else if (len > PREC) {
    const drop = BigInt(len - PREC);
    const kept = mm >> drop;
    const dropped = mm - (kept << drop);
    const half = 1n << (drop - 1n);
    mm = kept;
    kk += drop;
    if (dropped > half || (dropped === half && (sticky || (kept & 1n) === 1n))) mm += 1n;
    if (mm === 1n << BigInt(PREC)) {
      mm >>= 1n;
      kk += 1n;
    }
  }
  return { neg, m: mm, k: kk };
}

// The float nearest p / q (positive bigints), ties to even.
function roundRational(neg, p, q) {
  const shift = BigInt(GUARD + PREC) - BigInt(bitLen(p) - bitLen(q));
  const scaled = shift >= 0n ? p << shift : p;
  const den = shift >= 0n ? q : q << -shift;
  const m = scaled / den;
  return roundFloat(neg, m, -shift, scaled % den !== 0n);
}

// Scales acc (representing value * 2^-s, with a sticky discarded fraction) by 10^t in chunks, keeping about
// PREC + GUARD bits. Returns [acc, s, sticky] for value * 10^t.
function scalePow10(acc, s, sticky, t) {
  let a = acc;
  let ss = s;
  let st = sticky;
  let rest = t;
  while (rest !== 0n) {
    const c = rest > 100n ? 100n : rest < -100n ? -100n : rest;
    rest -= c;
    if (c > 0n) {
      a *= 10n ** c;
      const over = bitLen(a) - (PREC + GUARD);
      if (over > 0) {
        const drop = BigInt(over);
        st = st || a - ((a >> drop) << drop) !== 0n;
        a >>= drop;
        ss += drop;
      }
    } else {
      const under = PREC + GUARD + 384 - bitLen(a);
      if (under > 0) {
        a <<= BigInt(under);
        ss -= BigInt(under);
      }
      const den = 10n ** -c;
      st = st || a % den !== 0n;
      a /= den;
    }
  }
  return [a, ss, st];
}

// The float nearest 0.digits * 10^exp10 (digits[0] is not '0'), OPA's NumberToFloat. Past MAX_EXP the leading
// digits are kept as an approximation for printing; the mantissa is still the correctly rounded leading value.
function floatFromDecimal(neg, digits, exp10) {
  if (exp10 > MAX_EXP || exp10 < -MAX_EXP) {
    const lead = digits.slice(0, 30);
    const base = floatFromDecimal(neg, lead, BigInt(lead.length));
    const k = base.k + ((exp10 - BigInt(lead.length)) * 3321928094887362347n) / 1000000000000000000n;
    return { neg, m: base.m, k, approx: { digits: digits.replace(/0+$/, ''), exp10 } };
  }
  const t = exp10 - BigInt(digits.length);
  if (digits.length <= 2000 && t <= 2000n && t >= -2000n) {
    const d = BigInt(digits);
    return t >= 0n ? roundRational(neg, d * 10n ** t, 1n) : roundRational(neg, d, 10n ** -t);
  }
  let digs = digits;
  let sticky = false;
  if (digs.length > 80) {
    sticky = /[1-9]/.test(digs.slice(80));
    digs = digs.slice(0, 80);
  }
  const tt = exp10 - BigInt(digs.length);
  const [acc, s, st] = scalePow10(BigInt(digs) << BigInt(GUARD), BigInt(-GUARD), sticky, tt);
  return roundFloat(neg, acc, s, st);
}

export function floatOf(n) {
  const d = decimalOf(n);
  if (d.sign === 0) return { neg: n.text.startsWith('-'), m: 0n, k: 0n };
  return floatFromDecimal(d.sign < 0, d.digits, d.exp);
}

export function addFloat(a, b) {
  if (a.m === 0n) return b.m === 0n ? { neg: a.neg && b.neg, m: 0n, k: 0n } : b;
  if (b.m === 0n) return a;
  const [big, small] = a.k > b.k || (a.k === b.k && a.m >= b.m) ? [a, b] : [b, a];
  const base = big.m << BigInt(GUARD);
  const shift = BigInt(GUARD) - (big.k - small.k);
  let m;
  let sticky = false;
  if (shift >= 0n) {
    const s = small.m << shift;
    m = big.neg === small.neg ? base + s : base - s;
  } else {
    const drop = -shift;
    const s = drop > BigInt(PREC + GUARD) ? 0n : small.m >> drop;
    const frac = small.m - (s << drop) !== 0n;
    if (big.neg === small.neg) {
      m = base + s;
      sticky = frac;
    } else if (frac) {
      m = base - s - 1n;
      sticky = true;
    } else m = base - s;
  }
  if (m === 0n) return { neg: false, m: 0n, k: 0n };
  return roundFloat(big.neg, m, big.k - BigInt(GUARD), sticky);
}

export const mulFloat = (a, b) => (a.m === 0n || b.m === 0n
  ? { neg: a.neg !== b.neg, m: 0n, k: 0n }
  : roundFloat(a.neg !== b.neg, a.m * b.m, a.k + b.k, false));

export function quoFloat(a, b) {
  if (a.m === 0n) return { neg: a.neg !== b.neg, m: 0n, k: 0n };
  const scaled = a.m << BigInt(PREC + 1);
  const q = scaled / b.m;
  return roundFloat(a.neg !== b.neg, q, a.k - b.k - BigInt(PREC + 1), scaled % b.m !== 0n);
}

const isIntFloat = (f) => f.k >= 0n || (f.k > BigInt(-PREC) && (f.m >> -f.k) << -f.k === f.m);

// floor(value * 10^t) with GUARD fraction bits and a sticky bit, for a positive float f.
function scaledFixed(f, t) {
  const [acc, s, st] = scalePow10(f.m << BigInt(GUARD), f.k - BigInt(GUARD), false, t);
  const shift = s + BigInt(GUARD); // acc * 2^shift is value * 10^t with GUARD fraction bits
  let a = acc;
  let sticky = st;
  if (shift < -4096n) return { q: 0n, frac: 0n, sticky: true };
  if (shift > 4096n) return { q: 10n ** 31n, frac: 0n, sticky: true };
  if (shift < 0n) {
    sticky = sticky || a - ((a >> -shift) << -shift) !== 0n;
    a >>= -shift;
  } else if (shift > 0n) a <<= shift;
  return { q: a >> BigInt(GUARD), frac: a - ((a >> BigInt(GUARD)) << BigInt(GUARD)), sticky };
}

// The shortest decimal digits identifying f (positive, non-integer): {digits, exp10} with value 0.digits*10^exp10,
// Go's roundShortest: fewest digits whose decimal lies within half an ulp of f (on the boundary only if m is even),
// closest first, ties to an even last digit.
function shortestDigits(f) {
  let dp = Math.floor((Number(f.k) + PREC - 1) * Math.log10(2)) + 1;
  let v = scaledFixed(f, BigInt(30 - dp));
  while (v.q >= 10n ** 30n) { dp += 1; v = scaledFixed(f, BigInt(30 - dp)); }
  while (v.q < 10n ** 29n) { dp -= 1; v = scaledFixed(f, BigInt(30 - dp)); }
  const half = scaledFixed({ neg: false, m: 1n << BigInt(PREC - 1), k: f.k - BigInt(PREC) }, BigInt(30 - dp));
  const limit = (half.q << BigInt(GUARD)) + half.frac; // half an ulp in v's units, sticky aside
  const total = (v.q << BigInt(GUARD)) + v.frac;
  for (let nd = 1; nd <= 21; nd += 1) {
    const scale = 10n ** BigInt(30 - nd);
    const c0 = v.q / scale;
    const valid = [c0, c0 + 1n].map((c) => {
      const diff = (c * scale << BigInt(GUARD)) - total;
      const adiff = diff < 0n ? -diff : diff;
      const inside = adiff < limit || (adiff - limit <= 2n && (f.m & 1n) === 0n);
      return { c, adiff, inside };
    }).filter((x) => x.inside);
    if (valid.length > 0) {
      valid.sort((x, y) => (x.adiff < y.adiff ? -1 : x.adiff > y.adiff ? 1 : Number((x.c & 1n) - (y.c & 1n))));
      const text = valid[0].c.toString();
      return { digits: text.replace(/0+$/, '') || '0', exp10: BigInt(dp - nd + text.length) };
    }
  }
  const text = v.q.toString();
  return { digits: text.replace(/0+$/, ''), exp10: BigInt(dp) };
}

// FloatToNumber: integer-valued floats in full, others shortest 'g' (exponent below 1e-4, from 1e6).
export function floatText(f) {
  if (f.m === 0n) return f.neg ? '-0' : '0';
  const sign = f.neg ? '-' : '';
  if (f.approx !== undefined && !isIntFloat(f)) return gText(sign, f.approx.digits, f.approx.exp10);
  if (f.k > 7000000n) return sign + HUGE;
  if (f.k < -7000000n) {
    // Past exact scaling: the mantissa's leading digits at the estimated decimal exponent.
    const digits = ((f.m * 10n ** 19n) >> BigInt(PREC)).toString().replace(/0+$/, '');
    const scaled = (f.k + BigInt(PREC - 1)) * 301029995663981195n;
    const dp = scaled / 1000000000000000000n - (scaled % 1000000000000000000n === 0n ? 0n : 1n) + 1n;
    return gText(sign, digits, dp);
  }
  if (isIntFloat(f)) {
    const digits = f.k >= 0n ? Math.floor((Number(f.k) + PREC) * Math.log10(2)) + 1 : PREC;
    if (digits > EXACT_DIGITS) return sign + HUGE;
    const value = f.k >= 0n ? f.m << f.k : f.m >> -f.k;
    return sign + value.toString();
  }
  const { digits, exp10 } = shortestDigits(f);
  return gText(sign, digits, exp10);
}

function gText(sign, digits, exp10) {
  const exp = exp10 - 1n;
  if (exp < -4n || exp >= 6n) {
    const mant = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const e = exp < 0n ? `-${(-exp).toString().padStart(2, '0')}` : `+${exp.toString().padStart(2, '0')}`;
    return `${sign}${mant}e${e}`;
  }
  const dp = Number(exp10);
  if (dp <= 0) return `${sign}0.${'0'.repeat(-dp)}${digits}`;
  if (dp >= digits.length) return sign + digits + '0'.repeat(dp - digits.length);
  return `${sign}${digits.slice(0, dp)}.${digits.slice(dp)}`;
}

