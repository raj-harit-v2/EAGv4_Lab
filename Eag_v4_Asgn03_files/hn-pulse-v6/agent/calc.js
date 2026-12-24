// Safe calculator: a small recursive-descent parser. No eval, no property access, no globals.
import { ToolError } from "./validate.js";

const MAX_LEN = 600, MAX_DEPTH = 40, MAX_LIST = 2000;
const bad = (m) => new ToolError(m, "Fix the expression and call calc again.");

const CONSTS = Object.assign(Object.create(null), { pi: Math.PI, e: Math.E, tau: 2 * Math.PI });
const F1 = Object.assign(Object.create(null), {
  abs: Math.abs, sqrt: Math.sqrt, cbrt: Math.cbrt, exp: Math.exp, ln: Math.log, log10: Math.log10, log2: Math.log2,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc, sign: Math.sign,
});
const AGG = ["sum", "prod", "mean", "avg", "median", "min", "max", "count", "len", "stdev"];
const OTHER = ["round", "pow", "log", "pct", "pctchange", "fib", "fib0", "range"];
export const CALC_FUNCTIONS = [...Object.keys(F1), ...AGG, ...OTHER];

function tokenize(src) {
  const toks = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw bad(`Bad number at position ${i}.`);
      toks.push({ t: "num", v: Number(m[0]), pos: i }); i += m[0].length; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      toks.push({ t: "id", v: m[0], pos: i }); i += m[0].length; continue;
    }
    if (c === "*" && src[i + 1] === "*") { toks.push({ t: "op", v: "^", pos: i }); i += 2; continue; }
    if ("+-*/%^(),[]".includes(c)) { toks.push({ t: "op", v: c, pos: i }); i++; continue; }
    throw bad(`Unexpected character "${c}" at position ${i}. Allowed: numbers, + - * / % ^, parentheses, [lists], constants (pi, e) and the functions: ${CALC_FUNCTIONS.join(", ")}.`);
  }
  toks.push({ t: "end", pos: src.length });
  return toks;
}

const unexpected = (k) => k.t === "end" ? "The expression ended unexpectedly; check for a missing parenthesis or operand."
  : `Unexpected ${k.t === "num" ? "number" : k.t === "id" ? `name "${k.v}"` : `"${k.v}"`} at position ${k.pos}. Use * for multiplication (for example 2*e, not 2e).`;

const finite = (x) => { if (!Number.isFinite(x)) throw bad("A step produced a value that is not finite (overflow, or an invalid operation such as sqrt of a negative number or ln of zero)."); return x; };
const map1 = (f, a) => (Array.isArray(a) ? a.map((x) => finite(f(x))) : finite(f(a)));
const flat = (args) => args.flatMap((a) => (Array.isArray(a) ? a : [a]));

function bin(op, a, b) {
  const f = {
    "+": (x, y) => x + y, "-": (x, y) => x - y, "*": (x, y) => x * y,
    "/": (x, y) => { if (y === 0) throw bad("Division by zero."); return x / y; },
    "%": (x, y) => { if (y === 0) throw bad("Modulo by zero."); return x % y; },
    "^": (x, y) => Math.pow(x, y),
  }[op];
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) throw bad(`Cannot combine lists of different lengths (${a.length} and ${b.length}).`);
    return a.map((x, i) => finite(f(x, b[i])));
  }
  if (Array.isArray(a)) return a.map((x) => finite(f(x, b)));
  if (Array.isArray(b)) return b.map((y) => finite(f(a, y)));
  return finite(f(a, b));
}
const neg = (a) => (Array.isArray(a) ? a.map((x) => -x) : -a);

function round(x, d = 0) {
  if (!Number.isInteger(d) || d < 0 || d > 12) throw bad("round(x, digits): digits must be an integer from 0 to 12.");
  const r = (v) => (Math.abs(v) >= 1e15 ? v : Number(Math.round(Number(v + "e" + d)) + "e-" + d));
  return Array.isArray(x) ? x.map(r) : r(x);
}

function fibs(n, startZero) {
  if (!Number.isInteger(n) || n < 1 || n > 75) throw bad("fib(n) needs an integer n from 1 to 75.");
  const out = startZero ? [0, 1] : [1, 1];
  while (out.length < n) out.push(out[out.length - 1] + out[out.length - 2]);
  return out.slice(0, n);
}

function callFn(name, args) {
  const n = name.toLowerCase();
  const need = (k) => { if (args.length !== k) throw bad(`${n}() takes ${k} argument${k === 1 ? "" : "s"}, got ${args.length}.`); };
  if (F1[n]) { need(1); return map1(F1[n], args[0]); }
  if (AGG.includes(n)) {
    const xs = flat(args);
    if (n === "count" || n === "len") return xs.length;
    if (!xs.length && n !== "sum" && n !== "prod") throw bad(`${n}() needs at least one number.`);
    if (n === "sum") return xs.reduce((s, x) => s + x, 0);
    if (n === "prod") return xs.reduce((s, x) => s * x, 1);
    if (n === "mean" || n === "avg") return xs.reduce((s, x) => s + x, 0) / xs.length;
    if (n === "min") return Math.min(...xs);
    if (n === "max") return Math.max(...xs);
    if (n === "median") { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
    if (n === "stdev") {
      if (xs.length < 2) throw bad("stdev() needs at least two numbers.");
      const mu = xs.reduce((s, x) => s + x, 0) / xs.length;
      return Math.sqrt(xs.reduce((s, x) => s + (x - mu) ** 2, 0) / (xs.length - 1));
    }
  }
  switch (n) {
    case "round": if (args.length < 1 || args.length > 2) throw bad("round(x) or round(x, digits)."); return round(args[0], args[1]);
    case "pow": need(2); return bin("^", args[0], args[1]);
    case "log": need(2); return bin("/", map1(Math.log, args[0]), Math.log(args[1]));
    case "pct": need(2); return bin("*", bin("/", args[0], args[1]), 100);
    case "pctchange": need(2); return bin("*", bin("/", bin("-", args[1], args[0]), args[0]), 100);
    case "fib": need(1); return fibs(args[0], false);
    case "fib0": need(1); return fibs(args[0], true);
    case "range": {
      if (args.length < 2 || args.length > 3) throw bad("range(start, end) or range(start, end, step); end is inclusive.");
      const [a, b, s = 1] = args;
      if (!(s !== 0) || (b - a) / s < 0) throw bad("range(): step must be non-zero and point from start towards end.");
      if (Math.abs((b - a) / s) + 1 > MAX_LIST) throw bad(`range() would create more than ${MAX_LIST} numbers.`);
      const out = []; for (let x = a; s > 0 ? x <= b + 1e-12 : x >= b - 1e-12; x += s) out.push(x);
      return out;
    }
  }
  throw bad(`Unknown function "${name}". Available functions: ${CALC_FUNCTIONS.join(", ")}. Constants: pi, e, tau.`);
}

class Parser {
  constructor(toks, trace) { this.t = toks; this.i = 0; this.depth = 0; this.trace = trace || null; }
  // Records one evaluation step ("a op b = r" or "f(args) = r") for the breakdown shown to the user.
  step(text) { if (this.trace) this.trace.push(text); }
  bin(op, a, b) { const r = bin(op, a, b); this.step(`${show(a)} ${op} ${show(b)} = ${show(r)}`); return r; }
  peek() { return this.t[this.i]; }
  take() { return this.t[this.i++]; }
  isOp(v) { const k = this.peek(); return k.t === "op" && k.v === v; }
  expect(v) { if (!this.isOp(v)) throw bad(`Expected "${v}" at position ${this.peek().pos}.`); this.i++; }
  parse() { const v = this.expr(); const k = this.peek(); if (k.t !== "end") throw bad(unexpected(k)); return v; }
  expr() { let v = this.term(); while (this.isOp("+") || this.isOp("-")) { const op = this.take().v; v = this.bin(op, v, this.term()); } return v; }
  term() { let v = this.unary(); while (this.isOp("*") || this.isOp("/") || this.isOp("%")) { const op = this.take().v; v = this.bin(op, v, this.unary()); } return v; }
  unary() {
    if (this.isOp("-")) { this.take(); return neg(this.unary()); }
    if (this.isOp("+")) { this.take(); return this.unary(); }
    return this.power();
  }
  power() { const base = this.atom(); if (this.isOp("^")) { this.take(); return this.bin("^", base, this.unary()); } return base; }
  list(close) {
    const out = [];
    if (this.isOp(close)) { this.take(); return out; }
    for (;;) {
      out.push(this.expr());
      if (this.isOp(",")) { this.take(); continue; }
      this.expect(close); return out;
    }
  }
  atom() {
    if (++this.depth > MAX_DEPTH) throw bad("The expression is nested too deeply.");
    try {
      const k = this.take();
      if (k.t === "num") return k.v;
      if (k.t === "id") {
        if (this.isOp("(")) { this.take(); const args = this.list(")"), r = callFn(k.v, args); const fm = formula(k.v.toLowerCase(), args); this.step(`${k.v.toLowerCase()}(${args.map(show).join(", ")}) = ${fm ? fm + " = " : ""}${show(r)}`); return r; }
        const c = CONSTS[k.v.toLowerCase()];
        if (c !== undefined) return c;
        throw bad(`Unknown name "${k.v}". Constants: pi, e, tau. Functions: ${CALC_FUNCTIONS.join(", ")}.`);
      }
      if (k.t === "op" && k.v === "(") { const v = this.expr(); this.expect(")"); return v; }
      if (k.t === "op" && k.v === "[") {
        const items = flat(this.list("]"));
        if (items.length > MAX_LIST) throw bad(`Lists are limited to ${MAX_LIST} numbers.`);
        return items;
      }
      throw bad(unexpected(k));
    } finally { this.depth--; }
  }
}

export function evaluate(expression, trace) {
  const src = String(expression ?? "");
  if (!src.trim()) throw bad("The expression is empty.");
  if (src.length > MAX_LEN) throw bad(`The expression is too long (${src.length} characters; maximum ${MAX_LEN}).`);
  const v = new Parser(tokenize(src), trace).parse();
  const all = Array.isArray(v) ? v : [v];
  if (all.length > MAX_LIST || !all.every(Number.isFinite)) throw bad("The result is not a finite number.");
  return v;
}

// The formula behind a function call, with the numbers filled in (shown in the breakdown).
const isNum = (x) => typeof x === "number";
function formula(n, a) {
  if (n === "pct" && a.length === 2 && a.every(isNum)) return `${show(a[0])} / ${show(a[1])} × 100`;
  if (n === "pctchange" && a.length === 2 && a.every(isNum)) return `(${show(a[1])} − ${show(a[0])}) / ${show(a[0])} × 100`;
  const xs = flat(a);
  if ((n === "mean" || n === "avg") && xs.length) return `${show(xs.reduce((s, x) => s + x, 0))} / ${xs.length} values`;
  if (n === "stdev") return "sample standard deviation (divides by n − 1)";
  if (n === "median") return "middle value of the sorted list";
  return "";
}
// Short display of a number or list inside a step line.
const show = (v) => (Array.isArray(v) ? `[${v.slice(0, 8).map(fmtNum).join(", ")}${v.length > 8 ? `, ... (${v.length} values)` : ""}]` : fmtNum(v));
const fmtNum = (v) => (Number.isInteger(v) && Math.abs(v) < 1e15 ? String(v) : String(Number(v.toPrecision(12))));

export function calcTool(expression, ctx = {}) {
  const trace = [], value = evaluate(expression, trace);
  const MAX_STEPS = 25, steps = trace.slice(0, MAX_STEPS).map((x) => (x.length > 140 ? x.slice(0, 137) + "..." : x));
  if (trace.length > MAX_STEPS) steps.push(`... ${trace.length - MAX_STEPS} more steps`);
  const ref = `CALC:${ctx.callIndex ?? 0}`;
  if (Array.isArray(value)) {
    const shown = value.slice(0, 50);
    return { ref, expression: String(expression).trim(), steps, type: "list", count: value.length, value: shown, formatted: `[${shown.map(fmtNum).join(", ")}${value.length > 50 ? ", …" : ""}]`, ...(value.length > 50 ? { note: "Only the first 50 values are shown." } : {}) };
  }
  return { ref, expression: String(expression).trim(), steps, type: "number", value, formatted: fmtNum(value) };
}
