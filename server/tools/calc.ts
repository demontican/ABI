/**
 * Deterministic arithmetic evaluator (no eval). Supports + - * / % ^, parentheses,
 * unary minus, and functions sqrt, abs, round, floor, ceil, log, ln, exp, sin, cos, tan, min, max; constants pi, e.
 */
const FUNCS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  log: Math.log10,
  ln: Math.log,
  exp: Math.exp,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  min: Math.min,
  max: Math.max,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

export function calculate(expr: string): number {
  if (expr.length > 500) throw new Error("expression too long");
  const toks = expr.match(/\d+\.?\d*(e[+-]?\d+)?|\.\d+|[a-z]+|[-+*/%^(),]/gi);
  if (!toks || toks.join("") !== expr.replace(/\s+/g, "")) throw new Error("invalid characters in expression");
  let i = 0;
  const peek = () => toks[i];
  const next = () => toks[i++];
  const expect = (t: string) => {
    if (next() !== t) throw new Error(`expected '${t}'`);
  };
  function primary(): number {
    const t = next();
    if (t === undefined) throw new Error("unexpected end");
    if (t === "(") {
      const v = add();
      expect(")");
      return v;
    }
    if (t === "-") return -power();
    if (t === "+") return power();
    if (/^[\d.]/.test(t)) return parseFloat(t);
    const name = t.toLowerCase();
    if (name in CONSTS) return CONSTS[name];
    if (name in FUNCS) {
      expect("(");
      const args = [add()];
      while (peek() === ",") {
        next();
        args.push(add());
      }
      expect(")");
      return FUNCS[name](...args);
    }
    throw new Error(`unknown identifier '${t}'`);
  }
  function power(): number {
    const b = primary();
    if (peek() === "^") {
      next();
      return Math.pow(b, power());
    }
    return b;
  }
  function mul(): number {
    let v = power();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = next();
      const r = power();
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  }
  function add(): number {
    let v = mul();
    while (peek() === "+" || peek() === "-") {
      const op = next();
      const r = mul();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  const result = add();
  if (i !== toks.length) throw new Error(`unexpected token '${toks[i]}'`);
  if (!Number.isFinite(result)) throw new Error("result is not a finite number");
  return result;
}
