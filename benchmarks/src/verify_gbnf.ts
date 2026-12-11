/**
 * TAUT Axis 6-B: GBNF Grammar Static & Dynamic Verifier (Spec v1.1)
 *
 * Implements a strict llama.cpp-compatible GBNF parser, static analyzer
 * (undefined symbols, unreachable rules, left-recursion, nullable-loop,
 * backend compatibility checks), and an Earley CFG recognizer with ambiguity
 * detection to test `spec/taut.gbnf` against:
 *   1. All canonical roundtrip & valid conformance vectors (`spec/conformance/`)
 *   2. Layer 2 conformance vectors (envelope, patch, blob)
 *   3. Syntax & lexical invalid conformance vectors (must be rejected)
 *   4. Canonical TAUT outputs of all synthetic benchmark datasets
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify as tautStringify, type JsonValue } from "@taut-format/core";
import { getBenchmarkDatasets } from "./datasets.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "../..");
const GBNF_PATH = join(REPO_ROOT, "spec/taut.gbnf");
const CONFORMANCE_DIR = join(REPO_ROOT, "spec/conformance");

// ============================================================================
// 1. GBNF AST & Parser (llama.cpp llama-grammar.cpp compatible)
// ============================================================================

export type GbnfNode =
  | { kind: "alt"; branches: GbnfNode[] }
  | { kind: "seq"; items: GbnfNode[] }
  | { kind: "repeat"; item: GbnfNode; min: number; max: number | null }
  | { kind: "ref"; name: string }
  | { kind: "literal"; text: string }
  | { kind: "charset"; negated: boolean; ranges: Array<[number, number]> };

export interface ParsedGbnf {
  rules: Map<string, GbnfNode>;
  ruleOrder: string[];
  hasCurlyQuantifiers: boolean;
  hasNullByteEscape: boolean;
}

class GbnfParser {
  private pos = 0;
  public hasCurlyQuantifiers = false;
  public hasNullByteEscape = false;

  constructor(private readonly src: string) {}

  parse(): ParsedGbnf {
    const rules = new Map<string, GbnfNode>();
    const ruleOrder: string[] = [];

    this.skipSpaceAndComments(true);
    while (this.pos < this.src.length) {
      const name = this.parseRuleName();
      this.skipSpaceAndComments(false);
      if (!this.consume("::=")) {
        throw this.error(`Expected '::=' after rule name '${name}'`);
      }
      this.skipSpaceAndComments(false);
      const expr = this.parseAlternation();
      if (rules.has(name)) {
        throw this.error(`Duplicate rule definition '${name}'`);
      }
      rules.set(name, expr);
      ruleOrder.push(name);
      this.skipSpaceAndComments(true);
    }

    return {
      rules,
      ruleOrder,
      hasCurlyQuantifiers: this.hasCurlyQuantifiers,
      hasNullByteEscape: this.hasNullByteEscape,
    };
  }

  private error(msg: string): Error {
    const prefix = this.src.slice(0, this.pos);
    const lines = prefix.split("\n");
    const line = lines.length;
    const col = (lines[lines.length - 1]?.length ?? 0) + 1;
    return new Error(`GBNF parse error at ${line}:${col}: ${msg}`);
  }

  private peek(): string {
    return this.src[this.pos] ?? "";
  }

  private consume(lit: string): boolean {
    if (this.src.startsWith(lit, this.pos)) {
      this.pos += lit.length;
      return true;
    }
    return false;
  }

  private skipSpaceAndComments(allowNewline: boolean): void {
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos]!;
      if (ch === " " || ch === "\t" || ch === "\r") {
        this.pos++;
      } else if (ch === "\n" && allowNewline) {
        this.pos++;
      } else if (ch === "#") {
        while (this.pos < this.src.length && this.src[this.pos] !== "\n") {
          this.pos++;
        }
      } else {
        break;
      }
    }
  }

  private parseRuleName(): string {
    const start = this.pos;
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos]!;
      if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9") || ch === "-" || ch === "_") {
        this.pos++;
      } else {
        break;
      }
    }
    if (this.pos === start) {
      throw this.error(`Expected rule name, got '${this.peek()}'`);
    }
    return this.src.slice(start, this.pos);
  }

  /**
   * Look ahead to see if the next non-ws token after a newline starts a new rule (`name ::=`)
   * or continues the current rule (e.g., `|` on the next line).
   */
  private isNewRuleAhead(): boolean {
    let i = this.pos;
    while (i < this.src.length) {
      const ch = this.src[i]!;
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        i++;
      } else if (ch === "#") {
        while (i < this.src.length && this.src[i] !== "\n") i++;
      } else {
        break;
      }
    }
    if (i >= this.src.length) return true;
    const start = i;
    while (i < this.src.length) {
      const ch = this.src[i]!;
      if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9") || ch === "-" || ch === "_") {
        i++;
      } else {
        break;
      }
    }
    if (i === start) return false;
    while (i < this.src.length && (this.src[i] === " " || this.src[i] === "\t")) i++;
    return this.src.startsWith("::=", i);
  }

  private parseAlternation(inParens = false): GbnfNode {
    const branches: GbnfNode[] = [this.parseSequence(inParens)];
    while (true) {
      const saved = this.pos;
      this.skipSpaceAndComments(inParens);
      if (this.peek() === "|") {
        this.pos++;
        this.skipSpaceAndComments(inParens);
        branches.push(this.parseSequence(inParens));
      } else {
        this.pos = saved;
        break;
      }
    }
    return branches.length === 1 ? branches[0]! : { kind: "alt", branches };
  }

  private parseSequence(inParens = false): GbnfNode {
    const items: GbnfNode[] = [];
    while (this.pos < this.src.length) {
      this.skipSpaceAndComments(false);
      const ch = this.peek();
      if (ch === "" || ch === "|" || ch === ")") break;
      if (ch === "\n") {
        // llama.cpp GBNF ends top-level rules on newline (multiline allowed only inside parens)
        if (!inParens) break;
        if (this.isNewRuleAhead()) break;
        const saved = this.pos;
        this.skipSpaceAndComments(true);
        const next = this.peek();
        if (next === "" || next === "|" || next === ")") {
          this.pos = saved;
          break;
        }
        continue;
      }
      items.push(this.parseTerm());
    }
    if (items.length === 0) {
      return { kind: "literal", text: "" };
    }
    return items.length === 1 ? items[0]! : { kind: "seq", items };
  }

  private parseTerm(): GbnfNode {
    let atom = this.parseAtom();
    while (this.pos < this.src.length) {
      const ch = this.peek();
      if (ch === "*") {
        this.pos++;
        atom = { kind: "repeat", item: atom, min: 0, max: null };
      } else if (ch === "+") {
        this.pos++;
        atom = { kind: "repeat", item: atom, min: 1, max: null };
      } else if (ch === "?") {
        this.pos++;
        atom = { kind: "repeat", item: atom, min: 0, max: 1 };
      } else if (ch === "{") {
        this.hasCurlyQuantifiers = true;
        this.pos++;
        const min = this.parseUint();
        let max: number | null = min;
        if (this.peek() === ",") {
          this.pos++;
          if (this.peek() === "}") {
            max = null;
          } else {
            max = this.parseUint();
          }
        }
        if (this.peek() !== "}") {
          throw this.error("Expected '}' closing quantifier");
        }
        this.pos++;
        if (max !== null && max < min) {
          throw this.error(`Invalid quantifier range {${min},${max}}`);
        }
        atom = { kind: "repeat", item: atom, min, max };
      } else {
        break;
      }
    }
    return atom;
  }

  private parseUint(): number {
    const start = this.pos;
    while (this.pos < this.src.length && this.src[this.pos]! >= "0" && this.src[this.pos]! <= "9") {
      this.pos++;
    }
    if (this.pos === start) throw this.error("Expected integer in quantifier");
    return Number.parseInt(this.src.slice(start, this.pos), 10);
  }

  private parseAtom(): GbnfNode {
    const ch = this.peek();
    if (ch === "\"") return this.parseLiteral();
    if (ch === "[") return this.parseCharset();
    if (ch === "(") {
      this.pos++;
      this.skipSpaceAndComments(true);
      const inner = this.parseAlternation(true);
      this.skipSpaceAndComments(true);
      if (this.peek() !== ")") {
        throw this.error("Expected ')' closing group");
      }
      this.pos++;
      return inner;
    }
    const name = this.parseRuleName();
    return { kind: "ref", name };
  }

  private parseEscapedChar(): number {
    if (this.pos >= this.src.length) throw this.error("Unexpected EOF in escape sequence");
    const ch = this.src[this.pos++]!;
    switch (ch) {
      case "n":
        return 0x0a;
      case "r":
        return 0x0d;
      case "t":
        return 0x09;
      case "\"":
        return 0x22;
      case "\\":
        return 0x5c;
      case "]":
        return 0x5d;
      case "-":
        return 0x2d;
      case "x": {
        const hex = this.src.slice(this.pos, this.pos + 2);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw this.error(`Invalid \\x escape: \\x${hex}`);
        this.pos += 2;
        const cp = Number.parseInt(hex, 16);
        if (cp === 0) this.hasNullByteEscape = true;
        return cp;
      }
      case "u": {
        const hex = this.src.slice(this.pos, this.pos + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw this.error(`Invalid \\u escape: \\u${hex}`);
        this.pos += 4;
        const cp = Number.parseInt(hex, 16);
        if (cp === 0) this.hasNullByteEscape = true;
        return cp;
      }
      default:
        throw this.error(`Unknown escape sequence \\${ch}`);
    }
  }

  private parseLiteral(): GbnfNode {
    this.pos++; // skip opening "
    let text = "";
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos]!;
      if (ch === "\"") {
        this.pos++;
        return { kind: "literal", text };
      }
      if (ch === "\\") {
        this.pos++;
        text += String.fromCodePoint(this.parseEscapedChar());
      } else {
        const cp = this.src.codePointAt(this.pos)!;
        text += String.fromCodePoint(cp);
        this.pos += cp > 0xffff ? 2 : 1;
      }
    }
    throw this.error("Unterminated string literal");
  }

  private parseCharset(): GbnfNode {
    this.pos++; // skip [
    let negated = false;
    if (this.peek() === "^") {
      negated = true;
      this.pos++;
    }
    const ranges: Array<[number, number]> = [];
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos]!;
      if (ch === "]") {
        this.pos++;
        return { kind: "charset", negated, ranges };
      }
      const startCp = this.readCharsetChar();
      if (this.peek() === "-" && this.src[this.pos + 1] !== "]") {
        this.pos++; // skip -
        const endCp = this.readCharsetChar();
        if (endCp < startCp) {
          throw this.error(`Invalid character range ${startCp}-${endCp}`);
        }
        ranges.push([startCp, endCp]);
      } else {
        ranges.push([startCp, startCp]);
      }
    }
    throw this.error("Unterminated character class");
  }

  private readCharsetChar(): number {
    const ch = this.src[this.pos]!;
    if (ch === "\\") {
      this.pos++;
      return this.parseEscapedChar();
    }
    const cp = this.src.codePointAt(this.pos)!;
    this.pos += cp > 0xffff ? 2 : 1;
    return cp;
  }
}

// ============================================================================
// 2. Static Analyzer (CFG well-formedness & llama.cpp compatibility)
// ============================================================================

export interface StaticReport {
  ruleCount: number;
  hasRoot: boolean;
  undefinedRefs: string[];
  unreachableRules: string[];
  leftRecursiveRules: string[];
  nullableLoops: string[];
  warnings: string[];
}

function collectRefs(node: GbnfNode, out: Set<string>): void {
  switch (node.kind) {
    case "ref":
      out.add(node.name);
      break;
    case "alt":
      for (const b of node.branches) collectRefs(b, out);
      break;
    case "seq":
      for (const item of node.items) collectRefs(item, out);
      break;
    case "repeat":
      collectRefs(node.item, out);
      break;
    default:
      break;
  }
}

function isNodeNullable(node: GbnfNode, nullableRules: Set<string>): boolean {
  switch (node.kind) {
    case "literal":
      return node.text.length === 0;
    case "charset":
      return false;
    case "ref":
      return nullableRules.has(node.name);
    case "alt":
      return node.branches.some((b) => isNodeNullable(b, nullableRules));
    case "seq":
      return node.items.every((item) => isNodeNullable(item, nullableRules));
    case "repeat":
      return node.min === 0 || isNodeNullable(node.item, nullableRules);
  }
}

function computeNullableRules(rules: Map<string, GbnfNode>): Set<string> {
  const nullable = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, node] of rules) {
      if (!nullable.has(name) && isNodeNullable(node, nullable)) {
        nullable.add(name);
        changed = true;
      }
    }
  }
  return nullable;
}

function collectLeftmostRefs(node: GbnfNode, nullable: Set<string>, out: Set<string>): void {
  switch (node.kind) {
    case "ref":
      out.add(node.name);
      break;
    case "alt":
      for (const b of node.branches) collectLeftmostRefs(b, nullable, out);
      break;
    case "seq":
      for (const item of node.items) {
        collectLeftmostRefs(item, nullable, out);
        if (!isNodeNullable(item, nullable)) break;
      }
      break;
    case "repeat":
      collectLeftmostRefs(node.item, nullable, out);
      break;
    default:
      break;
  }
}

function findNullableLoops(ruleName: string, node: GbnfNode, nullable: Set<string>, out: string[]): void {
  switch (node.kind) {
    case "repeat":
      if (node.max === null && isNodeNullable(node.item, nullable)) {
        out.push(ruleName);
      }
      findNullableLoops(ruleName, node.item, nullable, out);
      break;
    case "alt":
      for (const b of node.branches) findNullableLoops(ruleName, b, nullable, out);
      break;
    case "seq":
      for (const item of node.items) findNullableLoops(ruleName, item, nullable, out);
      break;
    default:
      break;
  }
}

function analyzeGrammar(parsed: ParsedGbnf): StaticReport {
  const { rules } = parsed;
  const hasRoot = rules.has("root");

  // Undefined refs & reachability from root
  const undefinedRefs = new Set<string>();
  const adj = new Map<string, Set<string>>();
  for (const [name, node] of rules) {
    const refs = new Set<string>();
    collectRefs(node, refs);
    adj.set(name, refs);
    for (const r of refs) {
      if (!rules.has(r)) undefinedRefs.add(r);
    }
  }

  const reachable = new Set<string>();
  if (hasRoot) {
    const stack = ["root"];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (reachable.has(cur)) continue;
      reachable.add(cur);
      for (const nxt of adj.get(cur) ?? []) {
        if (rules.has(nxt) && !reachable.has(nxt)) stack.push(nxt);
      }
    }
  }
  const unreachableRules = [...rules.keys()].filter((r) => !reachable.has(r));

  // Left-recursion check
  const nullable = computeNullableRules(rules);
  const leftEdges = new Map<string, Set<string>>();
  for (const [name, node] of rules) {
    const refs = new Set<string>();
    collectLeftmostRefs(node, nullable, refs);
    leftEdges.set(name, refs);
  }
  const leftRecursiveRules: string[] = [];
  for (const name of rules.keys()) {
    const visited = new Set<string>();
    const stack = [...(leftEdges.get(name) ?? [])];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (cur === name) {
        leftRecursiveRules.push(name);
        break;
      }
      if (visited.has(cur)) continue;
      visited.add(cur);
      for (const nxt of leftEdges.get(cur) ?? []) {
        if (!visited.has(nxt)) stack.push(nxt);
      }
    }
  }

  // Nullable unbounded loops
  const nullableLoops: string[] = [];
  for (const [name, node] of rules) {
    findNullableLoops(name, node, nullable, nullableLoops);
  }

  const warnings: string[] = [];
  if (parsed.hasNullByteEscape) {
    warnings.push(
      "Uses \\x00 escape in character class; verify compatibility with C-string-based GBNF parsers (llama.cpp >= b3500 supports \\x00, some older/third-party parsers prefer \\x01-\\x1F).",
    );
  }
  if (parsed.hasCurlyQuantifiers) {
    warnings.push(
      "Uses {m,n} repetition syntax (supported in modern llama.cpp & xgrammar; older GBNF engines may require explicit expansion).",
    );
  }

  return {
    ruleCount: rules.size,
    hasRoot,
    undefinedRefs: [...undefinedRefs].sort(),
    unreachableRules,
    leftRecursiveRules,
    nullableLoops: [...new Set(nullableLoops)],
    warnings,
  };
}

// ============================================================================
// 3. CFG Desugaring + Earley Recognizer (Exact CFG Acceptance + Ambiguity Check)
// ============================================================================

type SymbolAtom =
  | { kind: "nt"; id: number }
  | { kind: "char"; cp: number }
  | { kind: "charset"; negated: boolean; ranges: Array<[number, number]> };

interface Production {
  lhs: number;
  rhs: SymbolAtom[];
}

interface CompiledCfg {
  rootId: number;
  names: string[];
  productionsByLhs: Production[][];
  nullable: boolean[];
}

function compileToCfg(parsed: ParsedGbnf): CompiledCfg {
  const nameToId = new Map<string, number>();
  const names: string[] = [];
  const productionsByLhs: Production[][] = [];

  const internNt = (name: string): number => {
    const existing = nameToId.get(name);
    if (existing !== undefined) return existing;
    const id = names.length;
    nameToId.set(name, id);
    names.push(name);
    productionsByLhs.push([]);
    return id;
  };

  let synthCounter = 0;
  const newSynth = (prefix: string): number => internNt(`__${prefix}_${synthCounter++}`);

  const addProd = (lhs: number, rhs: SymbolAtom[]): void => {
    productionsByLhs[lhs]!.push({ lhs, rhs });
  };

  for (const name of parsed.ruleOrder) {
    internNt(name);
  }

  const lower = (node: GbnfNode): SymbolAtom[] => {
    switch (node.kind) {
      case "ref":
        return [{ kind: "nt", id: internNt(node.name) }];
      case "literal": {
        const out: SymbolAtom[] = [];
        for (const ch of node.text) {
          out.push({ kind: "char", cp: ch.codePointAt(0)! });
        }
        return out;
      }
      case "charset":
        return [{ kind: "charset", negated: node.negated, ranges: node.ranges }];
      case "seq": {
        const out: SymbolAtom[] = [];
        for (const item of node.items) {
          out.push(...lower(item));
        }
        return out;
      }
      case "alt": {
        const nt = newSynth("alt");
        for (const b of node.branches) {
          addProd(nt, lower(b));
        }
        return [{ kind: "nt", id: nt }];
      }
      case "repeat": {
        const itemSyms = lower(node.item);
        const out: SymbolAtom[] = [];
        for (let i = 0; i < node.min; i++) {
          out.push(...itemSyms);
        }
        if (node.max === null) {
          // 0 or more tail
          const star = newSynth("star");
          addProd(star, []);
          addProd(star, [...itemSyms, { kind: "nt", id: star }]);
          out.push({ kind: "nt", id: star });
        } else {
          const extra = node.max - node.min;
          for (let i = 0; i < extra; i++) {
            const opt = newSynth("opt");
            addProd(opt, []);
            addProd(opt, itemSyms);
            out.push({ kind: "nt", id: opt });
          }
        }
        return out;
      }
    }
  };

  for (const [name, node] of parsed.rules) {
    const lhs = internNt(name);
    if (node.kind === "alt") {
      for (const b of node.branches) {
        addProd(lhs, lower(b));
      }
    } else {
      addProd(lhs, lower(node));
    }
  }

  // Compute nullable non-terminals
  const nullable = new Array<boolean>(names.length).fill(false);
  let changed = true;
  while (changed) {
    changed = false;
    for (let lhs = 0; lhs < names.length; lhs++) {
      if (nullable[lhs]) continue;
      for (const prod of productionsByLhs[lhs]!) {
        if (prod.rhs.every((sym) => sym.kind === "nt" && nullable[sym.id])) {
          nullable[lhs] = true;
          changed = true;
          break;
        }
      }
    }
  }

  return {
    rootId: internNt("root"),
    names,
    productionsByLhs,
    nullable,
  };
}

function matchCharset(cp: number, negated: boolean, ranges: Array<[number, number]>): boolean {
  let matched = false;
  for (const [lo, hi] of ranges) {
    if (cp >= lo && cp <= hi) {
      matched = true;
      break;
    }
  }
  return negated ? !matched : matched;
}

interface EarleyItem {
  lhs: number;
  prodIdx: number;
  dot: number;
  origin: number;
}

export interface MatchResult {
  accepted: boolean;
  furthestOffset: number;
  ambiguous: boolean;
}

function earleyRecognize(cfg: CompiledCfg, input: string): MatchResult {
  const codePoints: number[] = [];
  for (const ch of input) {
    codePoints.push(ch.codePointAt(0)!);
  }
  const n = codePoints.length;

  // Chart: array of arrays + dedup sets
  const chart: EarleyItem[][] = Array.from({ length: n + 1 }, () => []);
  const seen: Set<string>[] = Array.from({ length: n + 1 }, () => new Set<string>());
  const predictedAt: Set<number>[] = Array.from({ length: n + 1 }, () => new Set<number>());
  // Track ambiguous derivations of completed root/user rules
  let ambiguous = false;
  const completedCount = new Map<string, number>();

  const addItem = (pos: number, lhs: number, prodIdx: number, dot: number, origin: number): void => {
    const key = `${lhs}:${prodIdx}:${dot}:${origin}`;
    if (!seen[pos]!.has(key)) {
      seen[pos]!.add(key);
      chart[pos]!.push({ lhs, prodIdx, dot, origin });
    }
  };

  // Seed root productions at 0
  for (let p = 0; p < cfg.productionsByLhs[cfg.rootId]!.length; p++) {
    addItem(0, cfg.rootId, p, 0, 0);
  }

  let furthestOffset = 0;

  for (let i = 0; i <= n; i++) {
    const items = chart[i]!;
    if (items.length > 0) furthestOffset = i;

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx]!;
      const prod = cfg.productionsByLhs[item.lhs]![item.prodIdx]!;

      if (item.dot < prod.rhs.length) {
        const nextSym = prod.rhs[item.dot]!;
        if (nextSym.kind === "nt") {
          // Predictor
          if (!predictedAt[i]!.has(nextSym.id)) {
            predictedAt[i]!.add(nextSym.id);
            const prods = cfg.productionsByLhs[nextSym.id]!;
            for (let p = 0; p < prods.length; p++) {
              addItem(i, nextSym.id, p, 0, i);
            }
          }
          // Aycock-Horspool nullable advancement
          if (cfg.nullable[nextSym.id]) {
            addItem(i, item.lhs, item.prodIdx, item.dot + 1, item.origin);
          }
        } else if (i < n) {
          // Scanner
          const cp = codePoints[i]!;
          const ok =
            nextSym.kind === "char"
              ? cp === nextSym.cp
              : matchCharset(cp, nextSym.negated, nextSym.ranges);
          if (ok) {
            addItem(i + 1, item.lhs, item.prodIdx, item.dot + 1, item.origin);
          }
        }
      } else {
        // Completer
        const ruleName = cfg.names[item.lhs]!;
        if (!ruleName.startsWith("__") && item.origin < i) {
          const spanKey = `${item.lhs}:${item.origin}:${i}`;
          const prev = completedCount.get(spanKey) ?? 0;
          completedCount.set(spanKey, prev + 1);
          if (prev >= 1) {
            // Multiple distinct completed derivations for same non-terminal & span
            ambiguous = true;
          }
        }

        const originItems = chart[item.origin]!;
        for (let oi = 0; oi < originItems.length; oi++) {
          const oItem = originItems[oi]!;
          const oProd = cfg.productionsByLhs[oItem.lhs]![oItem.prodIdx]!;
          if (oItem.dot < oProd.rhs.length) {
            const oSym = oProd.rhs[oItem.dot]!;
            if (oSym.kind === "nt" && oSym.id === item.lhs) {
              addItem(i, oItem.lhs, oItem.prodIdx, oItem.dot + 1, oItem.origin);
            }
          }
        }
      }
    }
  }

  let rootMatches = 0;
  for (const item of chart[n]!) {
    if (item.lhs === cfg.rootId && item.origin === 0) {
      const prod = cfg.productionsByLhs[item.lhs]![item.prodIdx]!;
      if (item.dot === prod.rhs.length) {
        rootMatches++;
      }
    }
  }

  return {
    accepted: rootMatches > 0,
    furthestOffset,
    ambiguous: ambiguous || rootMatches > 1,
  };
}

// ============================================================================
// 4. Conformance & Edge-Case Corpus Runner
// ============================================================================

interface ConformanceFile {
  category: string;
  suite: string;
  cases: Array<{
    id: string;
    description: string;
    input?: string;
    json?: JsonValue;
    canonical?: string;
    patch?: string;
    errorCode?: string;
  }>;
}

function loadConformanceDir(subDir: string): ConformanceFile[] {
  const dir = join(CONFORMANCE_DIR, subDir);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as ConformanceFile);
}

export function runGbnfVerification(): void {
  const rawGbnf = readFileSync(GBNF_PATH, "utf8");
  const parser = new GbnfParser(rawGbnf);
  const parsed = parser.parse();
  const report = analyzeGrammar(parsed);

  console.log("=== TAUT GBNF Static Verification (Spec v1.1) ===");
  console.log(`File:              spec/taut.gbnf (${Buffer.byteLength(rawGbnf, "utf8")} bytes)`);
  console.log(`Rules:             ${report.ruleCount}`);
  console.log(`Has 'root':        ${report.hasRoot ? "PASS" : "FAIL"}`);
  console.log(`Undefined refs:    ${report.undefinedRefs.length === 0 ? "PASS (0)" : `FAIL (${report.undefinedRefs.join(", ")})`}`);
  console.log(`Unreachable rules: ${report.unreachableRules.length === 0 ? "PASS (0)" : `FAIL (${report.unreachableRules.join(", ")})`}`);
  console.log(`Left recursion:    ${report.leftRecursiveRules.length === 0 ? "PASS (0)" : `FAIL (${report.leftRecursiveRules.join(", ")})`}`);
  console.log(`Nullable loops:    ${report.nullableLoops.length === 0 ? "PASS (0)" : `FAIL (${report.nullableLoops.join(", ")})`}`);
  if (report.warnings.length > 0) {
    console.log("Compatibility notes:");
    for (const w of report.warnings) console.log(`  - ${w}`);
  }

  const staticOk =
    report.hasRoot &&
    report.undefinedRefs.length === 0 &&
    report.unreachableRules.length === 0 &&
    report.leftRecursiveRules.length === 0 &&
    report.nullableLoops.length === 0;

  if (!staticOk) {
    process.exitCode = 1;
    return;
  }

  const cfg = compileToCfg(parsed);
  console.log(`\nCompiled CFG:      ${cfg.names.length} symbols (after EBNF desugaring)`);

  // 1. Canonical Roundtrip vectors (must ALL be accepted by taut.gbnf)
  console.log("\n=== Dynamic Test 1: Canonical Roundtrip Conformance (Must Accept 100%) ===");
  let rtPassed = 0;
  let rtTotal = 0;
  const rtFailures: string[] = [];
  const rtAmbiguous: string[] = [];

  for (const file of loadConformanceDir("roundtrip")) {
    for (const c of file.cases) {
      if (c.json === undefined) continue;
      rtTotal++;
      const canonical = c.canonical ?? tautStringify(c.json);
      const res = earleyRecognize(cfg, canonical);
      if (res.accepted) {
        rtPassed++;
        if (res.ambiguous) rtAmbiguous.push(`${file.suite}/${c.id}`);
      } else {
        rtFailures.push(
          `${file.suite}/${c.id} (stopped at char ${res.furthestOffset}/${canonical.length}: ${JSON.stringify(canonical.slice(Math.max(0, res.furthestOffset - 10), res.furthestOffset + 15))})`,
        );
      }
    }
  }
  console.log(`Roundtrip Canonical: ${rtPassed}/${rtTotal} accepted (ambiguous: ${rtAmbiguous.length})`);
  for (const f of rtFailures) console.log(`  FAIL: ${f}`);
  for (const a of rtAmbiguous) console.log(`  AMBIGUOUS: ${a}`);

  // 2. Valid Conformance vectors (Note: taut.gbnf enforces canonical spacing, so we test canonicalized form too)
  console.log("\n=== Dynamic Test 2: Valid Conformance Vectors ===");
  let validRawAccepted = 0;
  let validCanonAccepted = 0;
  let validTotal = 0;
  const validCanonFailures: string[] = [];
  const validRawNonCanon: string[] = [];

  for (const file of loadConformanceDir("valid")) {
    for (const c of file.cases) {
      if (c.input === undefined) continue;
      validTotal++;
      const rawRes = earleyRecognize(cfg, c.input);
      if (rawRes.accepted) {
        validRawAccepted++;
      } else {
        validRawNonCanon.push(`${file.suite}/${c.id}`);
      }
      // Also test canonicalized TAUT output from expected JSON
      const canon = tautStringify((c as unknown as { expected: JsonValue }).expected);
      const canonRes = earleyRecognize(cfg, canon);
      if (canonRes.accepted) {
        validCanonAccepted++;
      } else {
        validCanonFailures.push(`${file.suite}/${c.id}`);
      }
    }
  }
  console.log(`Valid (raw input):     ${validRawAccepted}/${validTotal} accepted (non-canonical spacing/blank lines expected to differ: ${validRawNonCanon.length})`);
  if (validRawNonCanon.length > 0) {
    console.log(`  Non-canonical raw inputs: ${validRawNonCanon.join(", ")}`);
  }
  console.log(`Valid (canonicalized): ${validCanonAccepted}/${validTotal} accepted`);
  for (const f of validCanonFailures) console.log(`  FAIL (canonical): ${f}`);

  // 3. Layer 2 Conformance vectors (Envelope, Patch, Blob)
  console.log("\n=== Dynamic Test 3: Layer 2 Conformance Vectors ===");
  let l2Accepted = 0;
  let l2Total = 0;
  const l2Failures: string[] = [];
  const l2Ambiguous: string[] = [];

  for (const file of loadConformanceDir("layer2")) {
    for (const c of file.cases) {
      const sample = c.input ?? c.patch;
      if (sample === undefined) continue;
      l2Total++;
      const res = earleyRecognize(cfg, sample);
      if (res.accepted) {
        l2Accepted++;
        if (res.ambiguous) l2Ambiguous.push(`${file.suite}/${c.id}`);
      } else {
        l2Failures.push(
          `${file.suite}/${c.id} (stopped at char ${res.furthestOffset}/${sample.length}: ${JSON.stringify(sample.slice(Math.max(0, res.furthestOffset - 10), res.furthestOffset + 15))})`,
        );
      }
    }
  }
  console.log(`Layer 2: ${l2Accepted}/${l2Total} accepted (ambiguous: ${l2Ambiguous.length})`);
  for (const f of l2Failures) console.log(`  FAIL: ${f}`);
  for (const a of l2Ambiguous) console.log(`  AMBIGUOUS: ${a}`);

  // 4. Invalid Conformance vectors (syntax & lexical errors MUST be rejected by GBNF)
  console.log("\n=== Dynamic Test 4: Invalid Conformance Vectors (Syntax/Lexical Must Reject) ===");
  let invRejected = 0;
  let invTotal = 0;
  const invUnexpectedAccept: string[] = [];

  for (const file of loadConformanceDir("invalid")) {
    if (file.suite === "semantic_errors") continue; // Semantic rules (e.g. col count, undef hash) are intentionally beyond generic CFG
    for (const c of file.cases) {
      if (c.input === undefined) continue;
      invTotal++;
      const res = earleyRecognize(cfg, c.input);
      if (!res.accepted) {
        invRejected++;
      } else {
        invUnexpectedAccept.push(`${file.suite}/${c.id} (${c.description})`);
      }
    }
  }
  console.log(`Invalid (lexical + syntax): ${invRejected}/${invTotal} rejected`);
  for (const u of invUnexpectedAccept) console.log(`  UNEXPECTED ACCEPT: ${u}`);

  // 5. Targeted Edge-Case Probes (Ambiguity & Boundary Cases)
  console.log("\n=== Dynamic Test 5: Targeted GBNF Edge-Case Probes ===");
  const probes: Array<{ name: string; input: string; expectAccept: boolean }> = [
    { name: "Empty root object", input: "@.\n", expectAccept: true },
    { name: "Root empty array", input: "@= []\n@.\n", expectAccept: true },
    { name: "Root empty object via @=", input: "@= {}\n@.\n", expectAccept: true },
    { name: "Root table with absent cell (~) first", input: "@[a b]\n~ 1\n@.\n", expectAccept: true },
    { name: "Patch row delete (~pk)", input: "%mode patch\n@[id! name]\n~1\n@.\n", expectAccept: true },
    { name: "Envelope count-pair", input: "%count users=42\n@.\n", expectAccept: true },
    { name: "Envelope version", input: "%v 1\n@.\n", expectAccept: true },
    { name: "Root cursor with nested path", input: "@[].items[id]\n1\n@.\n", expectAccept: true },
    { name: "Multiline with empty line inside", input: "msg |\n|\n|hello\n@.\n", expectAccept: true },
    { name: "Trailing blank line (should reject in strict GBNF)", input: "a 1\n\n@.\n", expectAccept: false },
    { name: "Missing @. EOF (should reject)", input: "a 1\n", expectAccept: false },
  ];

  let probeOk = 0;
  for (const p of probes) {
    const res = earleyRecognize(cfg, p.input);
    const pass = res.accepted === p.expectAccept;
    if (pass) probeOk++;
    const ambNote = res.accepted && res.ambiguous ? " [AMBIGUOUS]" : "";
    console.log(`  ${pass ? "PASS" : "FAIL"}: ${p.name} -> accepted=${res.accepted}${ambNote}`);
  }

  // 6. Synthetic Benchmark Datasets (small/medium canonical outputs)
  console.log("\n=== Dynamic Test 6: Synthetic Benchmark Datasets (Canonical TAUT) ===");
  const datasets = getBenchmarkDatasets().filter((d) => d.category === "synthetic");
  let dsAccepted = 0;
  for (const ds of datasets) {
    // Limit large tables to first 5 rows for O(N^3) Earley speed while covering full structure
    let sampleData = ds.data;
    if (ds.id === "uniform_table" || ds.id === "sparse_table" || ds.id === "repeated_strings_logs") {
      const obj = ds.data as Record<string, JsonValue[]>;
      const key = Object.keys(obj)[0]!;
      sampleData = { [key]: obj[key]!.slice(0, 5) };
    } else if (ds.id === "dense_numeric_matrix") {
      const obj = ds.data as Record<string, JsonValue>;
      sampleData = { ...obj, samples: (obj["samples"] as JsonValue[]).slice(0, 5) };
    }
    const tautText = tautStringify(sampleData);
    const res = earleyRecognize(cfg, tautText);
    if (res.accepted) dsAccepted++;
    console.log(
      `  ${res.accepted ? "PASS" : "FAIL"}: ${ds.id} (${tautText.length} chars)${res.ambiguous ? " [AMBIGUOUS]" : ""}`,
    );
  }
  console.log(`Synthetic datasets: ${dsAccepted}/${datasets.length} accepted`);

  if (rtFailures.length > 0 || validCanonFailures.length > 0 || l2Failures.length > 0 || probeOk !== probes.length || dsAccepted !== datasets.length) {
    process.exitCode = 1;
  }
}

runGbnfVerification();
