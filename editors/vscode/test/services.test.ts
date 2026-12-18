import { describe, expect, it } from "vitest";
import { convertJsonToTaut, convertTautToJson, estimateTokens } from "../src/services/converter.js";
import { analyzeDiagnostics } from "../src/services/diagnostics.js";
import { formatTautDocument } from "../src/services/formatter.js";
import { buildPreviewModel, extractDictEntries } from "../src/services/previewModel.js";

const SAMPLE_TAUT = `%v 1
$ab12 "engineering@example.com"
name TAUT
version 1.7
@users[id!:i name:s email:s? active:b]
1 Alice $ab12 true
2 Bob ~ false
3 Carol null true
@users[.]
notes |
|First line
|Second line
@users[+]
4 Dave $ab12 true
@.
`;

describe("diagnostics service", () => {
  it("returns no errors for a valid TAUT v1.1 hybrid table document", () => {
    const diags = analyzeDiagnostics(SAMPLE_TAUT);
    expect(diags).toEqual([]);
  });

  it("returns empty diagnostics for empty or whitespace-only documents", () => {
    expect(analyzeDiagnostics("")).toEqual([]);
    expect(analyzeDiagnostics("   \n\t\n")).toEqual([]);
  });

  it("reports MISSING_EOF_SENTINEL with recovery hint when @. is omitted", () => {
    const truncated = `@users[id name]\n1 Alice\n2 Bob\n`;
    const diags = analyzeDiagnostics(truncated);
    expect(diags).toHaveLength(1);
    expect(diags[0]?.code).toBe("MISSING_EOF_SENTINEL");
    expect(diags[0]?.severity).toBe("error");
    expect(diags[0]?.message).toContain("@.");
  });

  it("maps TABLE_CELL_COUNT_MISMATCH to accurate 0-based line and column", () => {
    const bad = `@users[id name]\n1 Alice extra\n@.\n`;
    const diags = analyzeDiagnostics(bad);
    expect(diags).toHaveLength(1);
    expect(diags[0]?.code).toBe("TABLE_CELL_COUNT_MISMATCH");
    expect(diags[0]?.startLine).toBe(1);
    expect(diags[0]?.severity).toBe("error");
  });

  it("flags Layer 2 syntax when coreOnly is enabled", () => {
    const layer2Doc = `blob &sha256:abc123\n@.\n`;
    expect(analyzeDiagnostics(layer2Doc, { coreOnly: false })).toEqual([]);
    const strictDiags = analyzeDiagnostics(layer2Doc, { coreOnly: true });
    expect(strictDiags).toHaveLength(1);
    expect(strictDiags[0]?.code).toBe("LAYER2_IN_CORE_MODE");
  });
});

describe("formatter service", () => {
  it("canonicalizes key order and spacing idempotently", () => {
    const messy = `  z   2\n  a   1\n@.\n`;
    const first = formatTautDocument(messy);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.changed).toBe(true);
    expect(first.formatted).toBe("a 1\nz 2\n@.\n");

    const second = formatTautDocument(first.formatted);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.changed).toBe(false);
  });

  it("safely skips formatting without throwing on invalid syntax", () => {
    const broken = `@users[id name]\n1\n@.\n`;
    const res = formatTautDocument(broken);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.code).toBe("TABLE_CELL_COUNT_MISMATCH");
  });
});

describe("converter service", () => {
  it("round-trips JSON -> TAUT -> JSON losslessly and computes token stats", () => {
    const original = {
      project: "TAUT",
      users: [
        { id: 1, name: "Alice", role: "engineer", active: true },
        { id: 2, name: "Bob", role: "engineer", active: false },
        { id: 3, name: "Carol", role: "engineer", active: true },
      ],
    };
    const toTaut = convertJsonToTaut(JSON.stringify(original));
    expect(toTaut.ok).toBe(true);
    if (!toTaut.ok) return;
    expect(toTaut.output).toContain("@users[");
    expect(toTaut.output.trimEnd().endsWith("@.")).toBe(true);
    expect(toTaut.stats.tautTokens).toBeGreaterThan(0);
    expect(toTaut.stats.tautTokens).toBeLessThan(toTaut.stats.jsonMinTokens);

    const toJson = convertTautToJson(toTaut.output);
    expect(toJson.ok).toBe(true);
    if (!toJson.ok) return;
    expect(JSON.parse(toJson.output)).toEqual(original);
  });

  it("returns structured error for invalid JSON input", () => {
    const res = convertJsonToTaut("{ broken json");
    expect(res.ok).toBe(false);
  });

  it("estimates zero tokens for empty string", () => {
    expect(estimateTokens("")).toBe(0);
  });
});

describe("previewModel service", () => {
  it("extracts $hash dictionary entries and distinguishes absent (~) vs explicit null in tables", () => {
    const dict = extractDictEntries(SAMPLE_TAUT);
    expect(dict).toEqual([{ id: "$ab12", value: "engineering@example.com" }]);

    const model = buildPreviewModel(SAMPLE_TAUT);
    expect(model.status).toBe("valid");
    expect(model.error).toBeNull();
    expect(model.tables).toHaveLength(1);

    const usersTable = model.tables[0]!;
    expect(usersTable.path).toBe("@users");
    expect(usersTable.rows).toHaveLength(4);

    const emailIdx = usersTable.columns.indexOf("email");
    expect(emailIdx).toBeGreaterThanOrEqual(0);
    // Row 0: Alice -> resolved $ab12
    expect(usersTable.rows[0]?.[emailIdx]).toEqual({
      kind: "string",
      display: "engineering@example.com",
    });
    // Row 1: Bob -> absent (~)
    expect(usersTable.rows[1]?.[emailIdx]).toEqual({
      kind: "absent",
      display: "~",
    });
    // Row 2: Carol -> explicit null
    expect(usersTable.rows[2]?.[emailIdx]).toEqual({
      kind: "null",
      display: "null",
    });
  });

  it("produces partial recovered preview when document is truncated without @.", () => {
    const truncated = `@users[id name]\n1 Alice\n2 Bob\n`;
    const model = buildPreviewModel(truncated);
    expect(model.status).toBe("truncated");
    expect(model.data).not.toBeNull();
    expect(model.tables).toHaveLength(1);
    expect(model.tables[0]?.rows).toHaveLength(2);
    expect(model.error?.code).toBe("MISSING_EOF_SENTINEL");
  });

  it("returns empty status for blank documents", () => {
    const model = buildPreviewModel("   ");
    expect(model.status).toBe("empty");
    expect(model.data).toBeNull();
  });
});

describe("shared @taut-format/lsp intelligence integration", () => {
  it("provides hover, go-to-definition, document symbols, and $hash completions on SAMPLE_TAUT", async () => {
    const {
      computeCompletion,
      computeDefinition,
      computeDocumentSymbols,
      computeHover,
    } = await import("@taut-format/lsp");

    // Hover on $ab12 reference on line 5 ("1 Alice $ab12 true")
    const hover = computeHover(SAMPLE_TAUT, { line: 5, character: 10 });
    expect(hover).not.toBeNull();
    expect(hover?.contents.value).toContain("engineering@example.com");

    // Go-to-definition from $ab12 reference -> line 1 ($ab12 definition)
    const def = computeDefinition(SAMPLE_TAUT, "file:///sample.taut", { line: 5, character: 10 });
    expect(def?.range.start.line).toBe(1);

    // Document symbols include %v, $ab12, and @users[...]
    const symbols = computeDocumentSymbols(SAMPLE_TAUT);
    expect(symbols.map((s) => s.name)).toContain("$ab12");
    expect(symbols.map((s) => s.name)).toContain("@users[id!:i name:s email:s? active:b]");

    // Completion on "$a" prefix
    const withPrefix = SAMPLE_TAUT.replace("1 Alice $ab12 true", "1 Alice $a");
    const completions = computeCompletion(withPrefix, { line: 5, character: 10 });
    expect(completions.some((c) => c.label === "$ab12")).toBe(true);
  });
});
