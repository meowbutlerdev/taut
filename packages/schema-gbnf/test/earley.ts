/**
 * Lightweight Earley CFG recognizer for testing compiled GBNF grammars
 * and cross-verifying against `spec/taut.gbnf`.
 */

type GbnfNode =
  | { kind: "alt"; branches: GbnfNode[] }
  | { kind: "seq"; items: GbnfNode[] }
  | { kind: "repeat"; item: GbnfNode; min: number; max: number | null }
  | { kind: "ref"; name: string }
  | { kind: "literal"; text: string }
  | { kind: "charset"; negated: boolean; ranges: Array<[number, number]> };

class FullGbnfParser {
  private pos = 0;

  constructor(private readonly src: string) {}

  parse(): { rules: Map<string, GbnfNode>; ruleOrder: string[] } {
    const rules = new Map<string, GbnfNode>();
    const ruleOrder: string[] = [];
    this.skipSpaceAndComments(true);
    while (this.pos < this.src.length) {
      const name = this.parseRuleName();
      this.skipSpaceAndComments(false);
      if (!this.src.startsWith("::=", this.pos)) {
        throw new Error(`Expected '::=' after '${name}' at ${this.pos}`);
      }
      this.pos += 3;
      this.skipSpaceAndComments(false);
      const expr = this.parseAlternation(false);
      rules.set(name, expr);
      ruleOrder.push(name);
      this.skipSpaceAndComments(true);
    }
    return { rules, ruleOrder };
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
        while (this.pos < this.src.length && this.src[this.pos] !== "\n") this.pos++;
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
        this.pos++; // '}'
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
    return Number.parseInt(this.src.slice(start, this.pos), 10);
  }

  private parseEscapedChar(): number {
    const ch = this.src[this.pos++]!;
    switch (ch) {
      case "n": return 0x0a;
      case "r": return 0x0d;
      case "t": return 0x09;
      case "\"": return 0x22;
      case "\\": return 0x5c;
      case "]": return 0x5d;
      case "-": return 0x2d;
      case "x": {
        const hex = this.src.slice(this.pos, this.pos + 2);
        this.pos += 2;
        return Number.parseInt(hex, 16);
      }
      case "u": {
        const hex = this.src.slice(this.pos, this.pos + 4);
        this.pos += 4;
        return Number.parseInt(hex, 16);
      }
      default:
        return ch.codePointAt(0)!;
    }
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
          text += String.fromCodePoint(this.parseEscapedChar());
        } else {
          const cp = this.src.codePointAt(this.pos)!;
          text += String.fromCodePoint(cp);
          this.pos += cp > 0xffff ? 2 : 1;
        }
      }
      throw new Error("Unterminated literal");
    }
    if (ch === "[") {
      this.pos++;
      let negated = false;
      if (this.peek() === "^") {
        negated = true;
        this.pos++;
      }
      const ranges: Array<[number, number]> = [];
      while (this.pos < this.src.length) {
        if (this.peek() === "]") {
          this.pos++;
          return { kind: "charset", negated, ranges };
        }
        const lo = this.readCharsetChar();
        if (this.peek() === "-" && this.src[this.pos + 1] !== "]") {
          this.pos++;
          const hi = this.readCharsetChar();
          ranges.push([lo, hi]);
        } else {
          ranges.push([lo, lo]);
        }
      }
      throw new Error("Unterminated charset");
    }
    if (ch === "(") {
      this.pos++;
      this.skipSpaceAndComments(true);
      const inner = this.parseAlternation(true);
      this.skipSpaceAndComments(true);
      this.pos++; // ')'
      return inner;
    }
    return { kind: "ref", name: this.parseRuleName() };
  }

  private readCharsetChar(): number {
    if (this.peek() === "\\") {
      this.pos++;
      return this.parseEscapedChar();
    }
    const cp = this.src.codePointAt(this.pos)!;
    this.pos += cp > 0xffff ? 2 : 1;
    return cp;
  }
}

type SymbolAtom =
  | { kind: "nt"; id: number }
  | { kind: "char"; cp: number }
  | { kind: "charset"; negated: boolean; ranges: Array<[number, number]> };

interface Production {
  lhs: number;
  rhs: SymbolAtom[];
}

export interface CompiledEarley {
  accepts(input: string): { accepted: boolean; ambiguous: boolean };
}

export function compileEarley(gbnf: string): CompiledEarley {
  const { rules, ruleOrder } = new FullGbnfParser(gbnf).parse();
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

  let synth = 0;
  const newSynth = (p: string): number => internNt(`__${p}_${synth++}`);
  const addProd = (lhs: number, rhs: SymbolAtom[]): void => {
    productionsByLhs[lhs]!.push({ lhs, rhs });
  };

  for (const name of ruleOrder) internNt(name);

  const lower = (node: GbnfNode): SymbolAtom[] => {
    switch (node.kind) {
      case "ref":
        return [{ kind: "nt", id: internNt(node.name) }];
      case "literal": {
        const out: SymbolAtom[] = [];
        for (const ch of node.text) out.push({ kind: "char", cp: ch.codePointAt(0)! });
        return out;
      }
      case "charset":
        return [{ kind: "charset", negated: node.negated, ranges: node.ranges }];
      case "seq": {
        const out: SymbolAtom[] = [];
        for (const it of node.items) out.push(...lower(it));
        return out;
      }
      case "alt": {
        const nt = newSynth("alt");
        for (const b of node.branches) addProd(nt, lower(b));
        return [{ kind: "nt", id: nt }];
      }
      case "repeat": {
        const itemSyms = lower(node.item);
        const out: SymbolAtom[] = [];
        for (let i = 0; i < node.min; i++) out.push(...itemSyms);
        if (node.max === null) {
          const star = newSynth("star");
          addProd(star, []);
          addProd(star, [...itemSyms, { kind: "nt", id: star }]);
          out.push({ kind: "nt", id: star });
        } else {
          for (let i = 0; i < node.max - node.min; i++) {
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

  for (const [name, node] of rules) {
    const lhs = internNt(name);
    if (node.kind === "alt") {
      for (const b of node.branches) addProd(lhs, lower(b));
    } else {
      addProd(lhs, lower(node));
    }
  }

  const nullable = new Array<boolean>(names.length).fill(false);
  let changed = true;
  while (changed) {
    changed = false;
    for (let lhs = 0; lhs < names.length; lhs++) {
      if (nullable[lhs]) continue;
      for (const prod of productionsByLhs[lhs]!) {
        if (prod.rhs.every((s) => s.kind === "nt" && nullable[s.id])) {
          nullable[lhs] = true;
          changed = true;
          break;
        }
      }
    }
  }

  const rootId = internNt("root");

  return {
    accepts(input: string): { accepted: boolean; ambiguous: boolean } {
      const cps: number[] = [];
      for (const ch of input) cps.push(ch.codePointAt(0)!);
      const n = cps.length;

      interface Item {
        lhs: number;
        prodIdx: number;
        dot: number;
        origin: number;
      }
      const chart: Item[][] = Array.from({ length: n + 1 }, () => []);
      const seen: Set<string>[] = Array.from({ length: n + 1 }, () => new Set());
      const predictedAt: Set<number>[] = Array.from({ length: n + 1 }, () => new Set());
      const completedCount = new Map<string, number>();
      let ambiguous = false;

      const addItem = (pos: number, lhs: number, prodIdx: number, dot: number, origin: number): void => {
        const key = `${lhs}:${prodIdx}:${dot}:${origin}`;
        if (!seen[pos]!.has(key)) {
          seen[pos]!.add(key);
          chart[pos]!.push({ lhs, prodIdx, dot, origin });
        }
      };

      for (let p = 0; p < productionsByLhs[rootId]!.length; p++) {
        addItem(0, rootId, p, 0, 0);
      }

      for (let i = 0; i <= n; i++) {
        const items = chart[i]!;
        for (let idx = 0; idx < items.length; idx++) {
          const item = items[idx]!;
          const prod = productionsByLhs[item.lhs]![item.prodIdx]!;
          if (item.dot < prod.rhs.length) {
            const sym = prod.rhs[item.dot]!;
            if (sym.kind === "nt") {
              if (!predictedAt[i]!.has(sym.id)) {
                predictedAt[i]!.add(sym.id);
                const prods = productionsByLhs[sym.id]!;
                for (let p = 0; p < prods.length; p++) addItem(i, sym.id, p, 0, i);
              }
              if (nullable[sym.id]) {
                addItem(i, item.lhs, item.prodIdx, item.dot + 1, item.origin);
              }
            } else if (i < n) {
              const cp = cps[i]!;
              let ok = false;
              if (sym.kind === "char") {
                ok = cp === sym.cp;
              } else {
                let matched = false;
                for (const [lo, hi] of sym.ranges) {
                  if (cp >= lo && cp <= hi) {
                    matched = true;
                    break;
                  }
                }
                ok = sym.negated ? !matched : matched;
              }
              if (ok) addItem(i + 1, item.lhs, item.prodIdx, item.dot + 1, item.origin);
            }
          } else {
            const ruleName = names[item.lhs]!;
            if (!ruleName.startsWith("__") && item.origin < i) {
              const spanKey = `${item.lhs}:${item.origin}:${i}`;
              const prev = completedCount.get(spanKey) ?? 0;
              completedCount.set(spanKey, prev + 1);
              if (prev >= 1) ambiguous = true;
            }
            const originItems = chart[item.origin]!;
            for (let oi = 0; oi < originItems.length; oi++) {
              const oItem = originItems[oi]!;
              const oProd = productionsByLhs[oItem.lhs]![oItem.prodIdx]!;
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
        if (item.lhs === rootId && item.origin === 0) {
          const prod = productionsByLhs[item.lhs]![item.prodIdx]!;
          if (item.dot === prod.rhs.length) rootMatches++;
        }
      }
      return { accepted: rootMatches > 0, ambiguous: ambiguous || rootMatches > 1 };
    },
  };
}
