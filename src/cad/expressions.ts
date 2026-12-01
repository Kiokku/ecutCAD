/**
 * Lightweight Symbolic Expression Tree, Formula Evaluator & Reverse-Mode Analytic Differentiator
 *
 * Powers two core capabilities in eCutCAD:
 * 1. User-facing Dimension Variables & Formula Expressions (e.g. W = 120, H = W * 0.5 + 10,
 *    constraint formula = "sqrt(W^2 + H^2) / 2") with topological dependency sorting & cycle detection.
 * 2. Solver-internal Symbolic Expression DAG (`SymNode` / `SymExpr`) that evaluates any geometric
 *    constraint residual f(q) AND its exact sparse analytic gradient df/dq_j in one forward+reverse pass,
 *    eliminating finite-difference truncation error and O(2n) full-system re-evaluations.
 */

import { CadDocument, ConstraintId, SketchParameter } from './types';

// ============================================================================
// PART 1: User Formula AST Parser, Dependency Analyzer & Evaluator
// ============================================================================

export type FormulaAst =
  | { kind: 'NUMBER'; value: number }
  | { kind: 'VAR'; name: string }
  | { kind: 'UNARY'; op: '+' | '-'; arg: FormulaAst }
  | { kind: 'BINARY'; op: '+' | '-' | '*' | '/' | '^'; left: FormulaAst; right: FormulaAst }
  | { kind: 'CALL'; fn: string; args: FormulaAst[] };

type Token =
  | { kind: 'NUM'; value: number; pos: number }
  | { kind: 'IDENT'; value: string; pos: number }
  | { kind: 'OP'; value: string; pos: number }
  | { kind: 'LPAREN'; pos: number }
  | { kind: 'RPAREN'; pos: number }
  | { kind: 'COMMA'; pos: number }
  | { kind: 'EOF'; pos: number };

const BUILTIN_CONSTANTS: Record<string, number> = {
  PI: Math.PI,
  E: Math.E,
};

const BUILTIN_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => Math.sqrt(Math.max(0, x)),
  abs: (x) => Math.abs(x),
  sin: (deg) => Math.sin((deg * Math.PI) / 180),
  cos: (deg) => Math.cos((deg * Math.PI) / 180),
  tan: (deg) => Math.tan((deg * Math.PI) / 180),
  sinr: (rad) => Math.sin(rad),
  cosr: (rad) => Math.cos(rad),
  min: (...xs) => Math.min(...xs),
  max: (...xs) => Math.max(...xs),
  round: (x) => Math.round(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  hypot: (a, b) => Math.hypot(a, b),
};

export function isValidParameterName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !(name.toUpperCase() in BUILTIN_CONSTANTS) && !(name.toLowerCase() in BUILTIN_FUNCTIONS);
}

function tokenizeFormula(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const s = input.trim().replace(/^=\s*/, '');

  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const start = i;
      let dotCount = 0;
      while (i < s.length && /[0-9.]/.test(s[i])) {
        if (s[i] === '.') dotCount++;
        i++;
      }
      if (dotCount > 1) {
        throw new Error(`数字格式无效（位置 ${start + 1}）`);
      }
      const num = parseFloat(s.slice(start, i));
      if (!Number.isFinite(num)) {
        throw new Error(`无法解析数字 "${s.slice(start, i)}"`);
      }
      tokens.push({ kind: 'NUM', value: num, pos: start });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < s.length && /[A-Za-z0-9_]/.test(s[i])) i++;
      tokens.push({ kind: 'IDENT', value: s.slice(start, i), pos: start });
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'LPAREN', pos: i++ });
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'RPAREN', pos: i++ });
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'COMMA', pos: i++ });
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      tokens.push({ kind: 'OP', value: ch, pos: i++ });
      continue;
    }
    throw new Error(`不支持的符号 "${ch}"（位置 ${i + 1}）`);
  }

  tokens.push({ kind: 'EOF', pos: s.length });
  return tokens;
}

/**
 * Parse a formula expression string into a clean AST.
 * Supports +, -, *, /, ^ (right-associative), unary +/-, parentheses, variables, and functions.
 */
export function parseFormula(input: string): FormulaAst {
  const trimmed = input.trim().replace(/^=\s*/, '');
  if (!trimmed) {
    throw new Error('表达式不能为空');
  }
  const tokens = tokenizeFormula(trimmed);
  let idx = 0;

  const peek = () => tokens[idx];
  const consume = () => tokens[idx++];

  const parseAddSub = (): FormulaAst => {
    let left = parseMulDiv();
    while (peek().kind === 'OP' && (peek() as { value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { value: '+' | '-' }).value;
      const right = parseMulDiv();
      left = { kind: 'BINARY', op, left, right };
    }
    return left;
  };

  const parseMulDiv = (): FormulaAst => {
    let left = parsePower();
    while (peek().kind === 'OP' && (peek() as { value: string }).value.match(/^[*/]$/)) {
      const op = (consume() as { value: '*' | '/' }).value;
      const right = parsePower();
      left = { kind: 'BINARY', op, left, right };
    }
    return left;
  };

  const parsePower = (): FormulaAst => {
    const base = parseUnary();
    if (peek().kind === 'OP' && (peek() as { value: string }).value === '^') {
      consume();
      const exp = parsePower();
      return { kind: 'BINARY', op: '^', left: base, right: exp };
    }
    return base;
  };

  const parseUnary = (): FormulaAst => {
    if (peek().kind === 'OP' && ((peek() as { value: string }).value === '+' || (peek() as { value: string }).value === '-')) {
      const op = (consume() as { value: '+' | '-' }).value;
      return { kind: 'UNARY', op, arg: parseUnary() };
    }
    return parsePrimary();
  };

  const parsePrimary = (): FormulaAst => {
    const tok = peek();
    if (tok.kind === 'NUM') {
      consume();
      return { kind: 'NUMBER', value: tok.value };
    }
    if (tok.kind === 'IDENT') {
      consume();
      if (peek().kind === 'LPAREN') {
        consume(); // '('
        const args: FormulaAst[] = [];
        if (peek().kind !== 'RPAREN') {
          args.push(parseAddSub());
          while (peek().kind === 'COMMA') {
            consume();
            args.push(parseAddSub());
          }
        }
        if (peek().kind !== 'RPAREN') {
          throw new Error(`函数 ${tok.value}(...) 缺少右括号`);
        }
        consume(); // ')'
        return { kind: 'CALL', fn: tok.value.toLowerCase(), args };
      }
      return { kind: 'VAR', name: tok.value };
    }
    if (tok.kind === 'LPAREN') {
      consume();
      const inner = parseAddSub();
      if (peek().kind !== 'RPAREN') {
        throw new Error('括号未闭合，缺少右括号 ")"');
      }
      consume();
      return inner;
    }
    throw new Error(`表达式语法错误（位置 ${tok.pos + 1}）`);
  };

  const ast = parseAddSub();
  if (peek().kind !== 'EOF') {
    throw new Error(`表达式末尾存在多余字符（位置 ${peek().pos + 1}）`);
  }
  return ast;
}

export function extractFormulaVariables(ast: FormulaAst): string[] {
  const vars = new Set<string>();
  const walk = (node: FormulaAst) => {
    if (node.kind === 'VAR') {
      if (!(node.name.toUpperCase() in BUILTIN_CONSTANTS)) {
        vars.add(node.name);
      }
      return;
    }
    if (node.kind === 'UNARY') {
      walk(node.arg);
    } else if (node.kind === 'BINARY') {
      walk(node.left);
      walk(node.right);
    } else if (node.kind === 'CALL') {
      node.args.forEach(walk);
    }
  };
  walk(ast);
  return Array.from(vars);
}

export function evaluateFormulaAst(ast: FormulaAst, env: Record<string, number>): number {
  switch (ast.kind) {
    case 'NUMBER':
      return ast.value;
    case 'VAR': {
      const upper = ast.name.toUpperCase();
      if (upper in BUILTIN_CONSTANTS) return BUILTIN_CONSTANTS[upper];
      if (ast.name in env) return env[ast.name];
      // Case-insensitive fallback if exact key missing
      const matchedKey = Object.keys(env).find((k) => k.toLowerCase() === ast.name.toLowerCase());
      if (matchedKey !== undefined) return env[matchedKey];
      throw new Error(`未定义变量 "${ast.name}"`);
    }
    case 'UNARY': {
      const v = evaluateFormulaAst(ast.arg, env);
      return ast.op === '-' ? -v : v;
    }
    case 'BINARY': {
      const l = evaluateFormulaAst(ast.left, env);
      const r = evaluateFormulaAst(ast.right, env);
      switch (ast.op) {
        case '+':
          return l + r;
        case '-':
          return l - r;
        case '*':
          return l * r;
        case '/':
          if (Math.abs(r) < 1e-12) throw new Error('表达式存在除以 0');
          return l / r;
        case '^': {
          const out = Math.pow(l, r);
          if (!Number.isFinite(out)) throw new Error('幂运算结果无效');
          return out;
        }
      }
      break;
    }
    case 'CALL': {
      const fn = BUILTIN_FUNCTIONS[ast.fn];
      if (!fn) {
        throw new Error(`不支持的函数 "${ast.fn}"`);
      }
      if (ast.args.length === 0) {
        throw new Error(`函数 ${ast.fn}() 缺少参数`);
      }
      const vals = ast.args.map((a) => evaluateFormulaAst(a, env));
      const res = fn(...vals);
      if (!Number.isFinite(res)) {
        throw new Error(`函数 ${ast.fn}() 计算结果无效`);
      }
      return res;
    }
  }
  throw new Error('表达式求值失败');
}

export function evaluateFormula(
  expression: string,
  env: Record<string, number> = {}
): { ok: true; value: number; variables: string[] } | { ok: false; error: string } {
  try {
    const ast = parseFormula(expression);
    const variables = extractFormulaVariables(ast);
    const value = evaluateFormulaAst(ast, env);
    if (!Number.isFinite(value)) {
      return { ok: false, error: '公式计算结果不是有效数值' };
    }
    return { ok: true, value, variables };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '公式解析失败' };
  }
}

/**
 * Resolve all named parameters in topological order (detecting cycles),
 * then evaluate every dimensional constraint carrying a `formula` into its live numeric `value`.
 */
export interface FormulaEvaluationReport {
  ok: boolean;
  doc: CadDocument;
  env: Record<string, number>;
  errors: Record<string, string>;
  updatedConstraintIds: ConstraintId[];
}

export function evaluateDocumentFormulas(doc: CadDocument): FormulaEvaluationReport {
  const params = doc.parameters ?? {};
  const paramNames = Object.keys(params);
  const env: Record<string, number> = {};
  const errors: Record<string, string> = {};
  const updatedConstraintIds: ConstraintId[] = [];

  // Parse all parameter ASTs & build dependency graph
  const astMap: Record<string, FormulaAst> = {};
  const depsMap: Record<string, string[]> = {};
  for (const name of paramNames) {
    try {
      const ast = parseFormula(params[name].expression);
      astMap[name] = ast;
      depsMap[name] = extractFormulaVariables(ast);
    } catch (err) {
      errors[name] = err instanceof Error ? err.message : '语法错误';
      env[name] = params[name].value;
    }
  }

  // Topological DFS with cycle detection
  const state: Record<string, 0 | 1 | 2> = {}; // 0=unvisited, 1=visiting, 2=done
  const evalOrder: string[] = [];

  const visit = (name: string, stack: string[]) => {
    if (state[name] === 2) return;
    if (state[name] === 1) {
      const cycleStart = stack.indexOf(name);
      const chain = [...stack.slice(Math.max(0, cycleStart)), name].join(' → ');
      errors[name] = `检测到变量循环引用：${chain}`;
      return;
    }
    state[name] = 1;
    for (const dep of depsMap[name] ?? []) {
      if (dep in params) {
        visit(dep, [...stack, name]);
        if (errors[dep] && !errors[name]) {
          errors[name] = `依赖变量 ${dep} 求值失败`;
        }
      }
    }
    state[name] = 2;
    evalOrder.push(name);
  };

  for (const name of paramNames) {
    if (!errors[name]) visit(name, []);
  }

  // Evaluate parameters in topological order
  const nextParams: Record<string, SketchParameter> = {};
  for (const name of paramNames) {
    nextParams[name] = { ...params[name] };
  }
  for (const name of evalOrder) {
    if (errors[name]) {
      env[name] = params[name].value;
      continue;
    }
    try {
      const val = evaluateFormulaAst(astMap[name], env);
      if (!Number.isFinite(val)) {
        errors[name] = '变量求值结果无效';
        env[name] = params[name].value;
      } else {
        env[name] = val;
        nextParams[name] = { ...nextParams[name], value: val };
      }
    } catch (err) {
      errors[name] = err instanceof Error ? err.message : '求值失败';
      env[name] = params[name].value;
    }
  }

  // Evaluate formula-driven dimensional constraints
  let constraintsChanged = false;
  const nextConstraints = { ...doc.constraints };
  for (const [cid, c] of Object.entries(doc.constraints)) {
    if (!c.formula || !c.formula.trim()) continue;
    const res = evaluateFormula(c.formula, env);
    if (!res.ok) {
      errors[cid] = res.error;
      continue;
    }
    if (res.value <= 0.1) {
      errors[cid] = `公式结果 ${res.value.toFixed(2)} 必须大于 0.1`;
      continue;
    }
    if (c.type === 'ANGLE' && (res.value <= 0.5 || res.value >= 359.5 || Math.abs(res.value - 180) <= 0.5)) {
      errors[cid] = `角度公式结果 ${res.value.toFixed(1)}° 超出有效范围`;
      continue;
    }
    if (c.value === undefined || Math.abs(c.value - res.value) > 1e-7) {
      nextConstraints[cid] = {
        ...c,
        value: res.value,
        ...(c.type === 'ANGLE' ? { angleReflex: res.value > 180 } : {}),
      };
      updatedConstraintIds.push(cid);
      constraintsChanged = true;
    }
  }

  const nextDoc: CadDocument = {
    ...doc,
    ...(paramNames.length > 0 ? { parameters: nextParams } : {}),
    ...(constraintsChanged ? { constraints: nextConstraints } : {}),
  };

  return {
    ok: Object.keys(errors).length === 0,
    doc: nextDoc,
    env,
    errors,
    updatedConstraintIds,
  };
}

/**
 * Determine whether an input string represents a formula (references variables/operators/functions)
 * vs a plain numeric literal.
 */
export function isFormulaInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('=')) return true;
  // Plain number (including optional sign & decimal)
  if (/^[+-]?\d+(\.\d+)?$/.test(trimmed)) return false;
  return true;
}

// ============================================================================
// PART 2: Solver Symbolic Expression Graph & Reverse-Mode Exact Differentiation
// ============================================================================

type SymOp =
  | { kind: 'CONST'; value: number }
  | { kind: 'VAR'; varIdx: number }
  | { kind: 'ADD'; a: number; b: number }
  | { kind: 'SUB'; a: number; b: number }
  | { kind: 'MUL'; a: number; b: number }
  | { kind: 'DIV'; a: number; b: number }
  | { kind: 'NEG'; a: number }
  | { kind: 'SCALE'; a: number; k: number }
  | { kind: 'ADD_CONST'; a: number; k: number }
  | { kind: 'SQRT'; a: number; eps: number }
  | { kind: 'HYPOT'; a: number; b: number; eps: number }
  | { kind: 'ABS'; a: number };

export interface SymExpr {
  nodes: SymOp[];
  root: number;
  /** Unique sorted parameter indices q[j] that this symbolic equation depends on */
  depVars: number[];
}

/**
 * Builder for constructing a lightweight symbolic expression DAG for a single constraint equation.
 * Shared sub-expressions (like dx, dy, len) are evaluated and differentiated once!
 */
export class SymBuilder {
  private nodes: SymOp[] = [];
  private vars = new Set<number>();

  private push(op: SymOp): number {
    const id = this.nodes.length;
    this.nodes.push(op);
    return id;
  }

  const(value: number): number {
    return this.push({ kind: 'CONST', value });
  }

  var(varIdx: number): number {
    this.vars.add(varIdx);
    return this.push({ kind: 'VAR', varIdx });
  }

  add(a: number, b: number): number {
    return this.push({ kind: 'ADD', a, b });
  }

  sub(a: number, b: number): number {
    return this.push({ kind: 'SUB', a, b });
  }

  mul(a: number, b: number): number {
    return this.push({ kind: 'MUL', a, b });
  }

  div(a: number, b: number): number {
    return this.push({ kind: 'DIV', a, b });
  }

  neg(a: number): number {
    return this.push({ kind: 'NEG', a });
  }

  scale(a: number, k: number): number {
    if (k === 1) return a;
    return this.push({ kind: 'SCALE', a, k });
  }

  addConst(a: number, k: number): number {
    if (k === 0) return a;
    return this.push({ kind: 'ADD_CONST', a, k });
  }

  sqrt(a: number, eps = 1e-12): number {
    return this.push({ kind: 'SQRT', a, eps });
  }

  hypot(a: number, b: number, eps = 1e-8): number {
    return this.push({ kind: 'HYPOT', a, b, eps });
  }

  abs(a: number): number {
    return this.push({ kind: 'ABS', a });
  }

  build(root: number): SymExpr {
    return {
      nodes: this.nodes,
      root,
      depVars: Array.from(this.vars).sort((a, b) => a - b),
    };
  }
}

/**
 * Evaluate ONLY the scalar residual value f(q) of a symbolic expression DAG.
 */
export function evalSymValue(expr: SymExpr, q: number[]): number {
  const { nodes, root } = expr;
  const vals = new Float64Array(nodes.length);

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    switch (n.kind) {
      case 'CONST':
        vals[i] = n.value;
        break;
      case 'VAR':
        vals[i] = q[n.varIdx];
        break;
      case 'ADD':
        vals[i] = vals[n.a] + vals[n.b];
        break;
      case 'SUB':
        vals[i] = vals[n.a] - vals[n.b];
        break;
      case 'MUL':
        vals[i] = vals[n.a] * vals[n.b];
        break;
      case 'DIV': {
        const denom = vals[n.b];
        vals[i] = Math.abs(denom) > 1e-12 ? vals[n.a] / denom : vals[n.a] / (denom >= 0 ? 1e-12 : -1e-12);
        break;
      }
      case 'NEG':
        vals[i] = -vals[n.a];
        break;
      case 'SCALE':
        vals[i] = vals[n.a] * n.k;
        break;
      case 'ADD_CONST':
        vals[i] = vals[n.a] + n.k;
        break;
      case 'SQRT':
        vals[i] = Math.sqrt(Math.max(n.eps, vals[n.a]));
        break;
      case 'HYPOT':
        vals[i] = Math.sqrt(vals[n.a] * vals[n.a] + vals[n.b] * vals[n.b] + n.eps);
        break;
      case 'ABS':
        vals[i] = Math.abs(vals[n.a]);
        break;
    }
  }
  return vals[root];
}

/**
 * Evaluate BOTH the exact residual value f(q) AND exact analytic partial derivatives df/dq_j
 * via reverse-mode automatic differentiation in a single O(|nodes|) forward + backward sweep.
 * Writes scaled derivatives (`weight * df/dq_j`) directly into `gradRow` (indexed by `varToCol` or global varIdx).
 */
export function evalSymValueAndGrad(
  expr: SymExpr,
  q: number[],
  weight: number,
  gradRow: number[],
  varToCol?: Int32Array | null
): number {
  const { nodes, root } = expr;
  const len = nodes.length;
  const vals = new Float64Array(len);

  // Forward pass
  for (let i = 0; i < len; i++) {
    const n = nodes[i];
    switch (n.kind) {
      case 'CONST':
        vals[i] = n.value;
        break;
      case 'VAR':
        vals[i] = q[n.varIdx];
        break;
      case 'ADD':
        vals[i] = vals[n.a] + vals[n.b];
        break;
      case 'SUB':
        vals[i] = vals[n.a] - vals[n.b];
        break;
      case 'MUL':
        vals[i] = vals[n.a] * vals[n.b];
        break;
      case 'DIV': {
        const denom = vals[n.b];
        vals[i] = Math.abs(denom) > 1e-12 ? vals[n.a] / denom : vals[n.a] / (denom >= 0 ? 1e-12 : -1e-12);
        break;
      }
      case 'NEG':
        vals[i] = -vals[n.a];
        break;
      case 'SCALE':
        vals[i] = vals[n.a] * n.k;
        break;
      case 'ADD_CONST':
        vals[i] = vals[n.a] + n.k;
        break;
      case 'SQRT':
        vals[i] = Math.sqrt(Math.max(n.eps, vals[n.a]));
        break;
      case 'HYPOT':
        vals[i] = Math.sqrt(vals[n.a] * vals[n.a] + vals[n.b] * vals[n.b] + n.eps);
        break;
      case 'ABS':
        vals[i] = Math.abs(vals[n.a]);
        break;
    }
  }

  // Reverse (adjoint) pass — computes exact analytic partial derivatives
  const adj = new Float64Array(len);
  adj[root] = weight;

  for (let i = root; i >= 0; i--) {
    const g = adj[i];
    if (g === 0) continue;
    const n = nodes[i];
    switch (n.kind) {
      case 'CONST':
        break;
      case 'VAR': {
        const col = varToCol ? varToCol[n.varIdx] : n.varIdx;
        if (col >= 0) {
          gradRow[col] += g;
        }
        break;
      }
      case 'ADD':
        adj[n.a] += g;
        adj[n.b] += g;
        break;
      case 'SUB':
        adj[n.a] += g;
        adj[n.b] -= g;
        break;
      case 'MUL':
        adj[n.a] += g * vals[n.b];
        adj[n.b] += g * vals[n.a];
        break;
      case 'DIV': {
        const denom = vals[n.b];
        const safeD = Math.abs(denom) > 1e-12 ? denom : denom >= 0 ? 1e-12 : -1e-12;
        adj[n.a] += g / safeD;
        adj[n.b] -= (g * vals[n.a]) / (safeD * safeD);
        break;
      }
      case 'NEG':
        adj[n.a] -= g;
        break;
      case 'SCALE':
        adj[n.a] += g * n.k;
        break;
      case 'ADD_CONST':
        adj[n.a] += g;
        break;
      case 'SQRT': {
        const s = vals[i];
        if (s > 1e-12) adj[n.a] += g / (2 * s);
        break;
      }
      case 'HYPOT': {
        const h = vals[i];
        if (h > 1e-12) {
          adj[n.a] += (g * vals[n.a]) / h;
          adj[n.b] += (g * vals[n.b]) / h;
        }
        break;
      }
      case 'ABS': {
        const v = vals[n.a];
        adj[n.a] += v >= 0 ? g : -g;
        break;
      }
    }
  }

  return vals[root];
}
