/**
 * Zero-dependency GBNF static validator (llama.cpp llama-grammar.cpp compatible).
 *
 * Verifies:
 *   - Syntax & single-line rule compatibility
 *   - `root` rule presence
 *   - Zero undefined rule references
 *   - Zero unreachable rules
 *   - Zero left-recursive cycles
 *   - Zero nullable unbounded loops (`(a?)*`)
 */

import type { GbnfValidationReport } from "./types.js";

type GbnfNode =
  | { kind: "alt"; branches: GbnfNode[] }
  | { kind: "seq"; items: GbnfNode[] }
  | { kind: "repeat"; item: GbnfNode; min: number; max: number | null }
  | { kind: "ref"; name: string }
  | { kind: "literal"; text: string }
  | { kind: "charset" };

class GbnfMiniParser {
  private pos = 0;

  constructor(private readonly src: string) {}

  parse(): Map<string, GbnfNode> {
    const rules = new Map<string, GbnfNode>();
    this.skipSpaceAndComments(true);
    while (this.pos < this.src.length) {
      const name = this.parseRuleName();
      this.skipSpaceAndComments(false);
      if (!this.src.startsWith("::=", this.pos)) {
        throw this.error(`Expected '::=' after rule name '${name}'`);
      }
      this.pos += 3;
      this.skipSpaceAndComments(false);
      const expr = this.parseAlternation(false);
      if (rules.has(name)) {
        throw this.error(`Duplicate rule definition '${name}'`);
      }
      rules.set(name, expr);
      this.skipSpaceAndComments(true);
    }
    return rules;
  }

  private error(msg: string): Error {
    const lines = this.src.slice(0, this.pos).split("\n");
    return new Error(`GBNF parse error at ${lines.length}:${(lines[lines.length - 1]?.length ?? 0) + 1}: ${msg}`);
  }

  private peek(): string {
    return this.src[this.pos] ?? "";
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
      if (
        (ch >= "a" && ch <= "z") ||
        (ch >= "A" && ch <= "Z") ||
        (ch >= "0" && ch <= "9") ||
        ch === "-" ||
        ch === "_"
      ) {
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

  private parseAlternation(inParens: boolean): GbnfNode {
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

  private parseSequence(inParens: boolean): GbnfNode {
    const items: GbnfNode[] = [];
    while (this.pos < this.src.length) {
      this.skipSpaceAndComments(false);
      const ch = this.peek();
      if (ch === "" || ch === "|" || ch === ")") break;
      if (ch === "\n") {
        if (!inParens) break;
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
    if (items.length === 0) return { kind: "literal", text: "" };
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
        this.pos++;
        const min = this.parseUint();
        let max: number | null = min;
        if (this.peek() === ",") {
          this.pos++;
          max = this.peek() === "}" ? null : this.parseUint();
        }
        if (this.peek() !== "}") throw this.error("Expected '}' closing quantifier");
        this.pos++;
        if (max !== null && max < min) throw this.error(`Invalid quantifier {${min},${max}}`);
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
    if (this.pos === start) throw this.error("Expected unsigned integer in quantifier");
    return Number.parseInt(this.src.slice(start, this.pos), 10);
  }

  private parseAtom(): GbnfNode {
    const ch = this.peek();
    if (ch === "\"") {
      this.pos++;
      let text = "";
      while (this.pos < this.src.length) {
        const c = this.src[this.pos]!;
        if (c === "\"") {
          this.pos++;
          return { kind: "literal", text };
        }
        if (c === "\\") {
          this.pos++;
          const esc = this.src[this.pos++] ?? "";
          if (esc === "x") this.pos += 2;
          else if (esc === "u") this.pos += 4;
          text += "?";
        } else {
          text += c;
          this.pos++;
        }
      }
      throw this.error("Unterminated string literal");
    }
    if (ch === "[") {
      this.pos++;
      if (this.peek() === "^") this.pos++;
      while (this.pos < this.src.length) {
        const c = this.src[this.pos]!;
        if (c === "]") {
          this.pos++;
          return { kind: "charset" };
        }
        if (c === "\\") {
          this.pos++;
          const esc = this.src[this.pos++] ?? "";
          if (esc === "x") this.pos += 2;
          else if (esc === "u") this.pos += 4;
        } else {
          this.pos++;
        }
      }
      throw this.error("Unterminated character class");
    }
    if (ch === "(") {
      this.pos++;
      this.skipSpaceAndComments(true);
      const inner = this.parseAlternation(true);
      this.skipSpaceAndComments(true);
      if (this.peek() !== ")") throw this.error("Expected ')' closing group");
      this.pos++;
      return inner;
    }
    return { kind: "ref", name: this.parseRuleName() };
  }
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

function isNullable(node: GbnfNode, nullable: Set<string>): boolean {
  switch (node.kind) {
    case "literal":
      return node.text.length === 0;
    case "charset":
      return false;
    case "ref":
      return nullable.has(node.name);
    case "alt":
      return node.branches.some((b) => isNullable(b, nullable));
    case "seq":
      return node.items.every((item) => isNullable(item, nullable));
    case "repeat":
      return node.min === 0 || isNullable(node.item, nullable);
  }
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
        if (!isNullable(item, nullable)) break;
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
      if (node.max === null && isNullable(node.item, nullable)) {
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

/**
 * Statically validates a GBNF grammar for llama.cpp / xgrammar / Outlines compatibility.
 */
export function validateGbnf(grammar: string): GbnfValidationReport {
  let rules: Map<string, GbnfNode>;
  try {
    rules = new GbnfMiniParser(grammar).parse();
  } catch (err) {
    return {
      valid: false,
      ruleCount: 0,
      hasRoot: false,
      undefinedRefs: [],
      unreachableRules: [],
      leftRecursiveRules: [],
      nullableLoops: [],
      parseError: err instanceof Error ? err.message : String(err),
    };
  }

  const hasRoot = rules.has("root");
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

  const nullable = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, node] of rules) {
      if (!nullable.has(name) && isNullable(node, nullable)) {
        nullable.add(name);
        changed = true;
      }
    }
  }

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

  const nullableLoops: string[] = [];
  for (const [name, node] of rules) {
    findNullableLoops(name, node, nullable, nullableLoops);
  }

  const valid =
    hasRoot &&
    undefinedRefs.size === 0 &&
    unreachableRules.length === 0 &&
    leftRecursiveRules.length === 0 &&
    nullableLoops.length === 0;

  return {
    valid,
    ruleCount: rules.size,
    hasRoot,
    undefinedRefs: [...undefinedRefs].sort(),
    unreachableRules,
    leftRecursiveRules,
    nullableLoops: [...new Set(nullableLoops)],
  };
}
