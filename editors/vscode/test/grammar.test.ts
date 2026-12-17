import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GRAMMAR_PATH = path.resolve(__dirname, "../syntaxes/taut.tmLanguage.json");
const LANG_CONFIG_PATH = path.resolve(__dirname, "../language-configuration.json");

interface TmRule {
  name?: string;
  match?: string;
  begin?: string;
  end?: string;
  patterns?: TmRule[];
  captures?: Record<string, TmRule>;
  beginCaptures?: Record<string, TmRule>;
  endCaptures?: Record<string, TmRule>;
}

interface TmGrammar {
  name: string;
  scopeName: string;
  patterns: TmRule[];
  repository: Record<string, TmRule>;
}

function collectRegexStrings(rule: TmRule, out: string[]): void {
  if (rule.match) out.push(rule.match);
  if (rule.begin) out.push(rule.begin);
  if (rule.end) out.push(rule.end);
  if (rule.patterns) {
    for (const child of rule.patterns) collectRegexStrings(child, out);
  }
  for (const capMap of [rule.captures, rule.beginCaptures, rule.endCaptures]) {
    if (!capMap) continue;
    for (const cap of Object.values(capMap)) collectRegexStrings(cap, out);
  }
}

describe("TextMate grammar & language configuration", () => {
  const grammar = JSON.parse(fs.readFileSync(GRAMMAR_PATH, "utf8")) as TmGrammar;
  const langConfig = JSON.parse(fs.readFileSync(LANG_CONFIG_PATH, "utf8")) as Record<
    string,
    unknown
  >;

  it("declares scopeName source.taut and compiles all regexes cleanly", () => {
    expect(grammar.scopeName).toBe("source.taut");
    const regexes: string[] = [];
    for (const rule of grammar.patterns) collectRegexStrings(rule, regexes);
    for (const rule of Object.values(grammar.repository)) {
      collectRegexStrings(rule, regexes);
    }
    expect(regexes.length).toBeGreaterThan(10);
    for (const pattern of regexes) {
      expect(() => new RegExp(pattern)).not.toThrow();
    }
  });

  it("matches TAUT v1.1 headers accurately without misclassifying tail sub-sections", () => {
    const tableBegin = new RegExp(grammar.repository["table-section"]!.begin!);
    const sectionHeader = new RegExp(grammar.repository["section-header"]!.match!);
    const eofSentinel = new RegExp(grammar.repository["eof-sentinel"]!.match!);

    expect(tableBegin.test("@users[id!:i name:s active:b]")).toBe(true);
    expect(tableBegin.test("@users[+]")).toBe(true);
    expect(tableBegin.test("@[id name]")).toBe(true);

    // Tail sub-sections (@path[.]) and array cursors (@path[]) must NOT match table-section
    expect(tableBegin.test("@users[.]")).toBe(false);
    expect(tableBegin.test("@users[]")).toBe(false);

    expect(sectionHeader.test("@users[.]")).toBe(true);
    expect(sectionHeader.test("@users[]")).toBe(true);
    expect(sectionHeader.test("@config.db")).toBe(true);
    expect(sectionHeader.test("@obsolete ~")).toBe(true);

    expect(eofSentinel.test("@.")).toBe(true);
    expect(eofSentinel.test("@. extra")).toBe(false);
  });

  it("enforces ADR-0003 (Zero Comments in Core Format) in language-configuration.json", () => {
    expect(langConfig["comments"]).toBeUndefined();
  });
});
