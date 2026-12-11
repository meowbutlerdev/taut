import { recover, stringify as tautStringify, TautStreamParser, type JsonObject } from "@taut-format/core";
import { decode as toonDecode, encode as toonEncode } from "@toon-format/toon";
import yaml from "js-yaml";

export interface TruncationFormatResult {
  readonly format: string;
  readonly crashRatePct: number;
  readonly avgRecoveredPct: number;
  readonly newlineCutoffDetected: boolean;
  readonly midStreamErrorDetected: boolean;
  readonly ttfrUs10kRows: number | null;
}

let ttfrSink: unknown;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function buildRowDataset(n: number): JsonObject[] {
  const rows: JsonObject[] = [];
  for (let i = 1; i <= n; i++) {
    rows.push({
      id: i,
      user: `user_${i}`,
      role: i % 2 === 0 ? "admin" : "member",
      active: i % 3 !== 0,
    });
  }
  return rows;
}

function countRecoveredRows(val: unknown): number {
  if (Array.isArray(val)) return val.length;
  if (typeof val === "object" && val !== null) {
    const u = (val as Record<string, unknown>)["users"];
    if (Array.isArray(u)) return u.length;
  }
  return 0;
}

function parseJsonlTolerant(text: string): { rows: unknown[]; crashed: boolean } {
  const lines = text.split("\n");
  const rows: unknown[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim().length === 0) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      if (i < lines.length - 1) {
        return { rows, crashed: true };
      }
    }
  }
  return { rows, crashed: false };
}

function throwsOnParse(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

function measureTautTtfrUs(payload: string, chunkSize: number): number {
  let firstTimeUs: number | null = null;
  const t0 = process.hrtime.bigint();
  const stream = new TautStreamParser({
    retainBuffer: false,
    onRecord: (rec) => {
      if (firstTimeUs === null) {
        firstTimeUs = Number(process.hrtime.bigint() - t0) / 1000;
        ttfrSink = rec;
      }
    },
  });
  for (let i = 0; i < payload.length; i += chunkSize) {
    stream.push(payload.slice(i, i + chunkSize));
    if (firstTimeUs !== null) break;
  }
  return firstTimeUs ?? Number(process.hrtime.bigint() - t0) / 1000;
}

function measureJsonlTtfrUs(payload: string, chunkSize: number): number {
  let buf = "";
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < payload.length; i += chunkSize) {
    buf += payload.slice(i, i + chunkSize);
    const nl = buf.indexOf("\n");
    if (nl !== -1) {
      ttfrSink = JSON.parse(buf.slice(0, nl)) as unknown;
      return Number(process.hrtime.bigint() - t0) / 1000;
    }
  }
  return Number(process.hrtime.bigint() - t0) / 1000;
}

function sampleMedianTtfr(fn: () => number, warmup = 5, iters = 50): number {
  for (let i = 0; i < warmup; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < iters; i++) samples.push(fn());
  return median(samples);
}

export function runAxisTruncation(): TruncationFormatResult[] {
  const rows50 = buildRowDataset(50);
  const payload = { users: rows50 };

  const tautFull = tautStringify(payload);
  const jsonFull = JSON.stringify(payload);
  const jsonPrettyFull = `${JSON.stringify(payload, null, 2)}\n`;
  const yamlFull = yaml.dump(payload, { noRefs: true });
  const toonFull = toonEncode(payload);
  const jsonlFull = `${rows50.map((r) => JSON.stringify(r)).join("\n")}\n`;

  const cutFractions = [0.1, 0.25, 0.5, 0.75, 0.9];

  // Exact newline-boundary cutoffs (49 of 50 rows, ending cleanly on \n)
  const tautLines = tautFull.trimEnd().split("\n"); // [header, row1..row50, "@."]
  const tautNewlineCut = `${tautLines.slice(0, 50).join("\n")}\n`; // header + 49 rows, no @.
  const jsonlNewlineCut = `${jsonlFull.trimEnd().split("\n").slice(0, 49).join("\n")}\n`;
  const jsonNewlineCut = `${jsonPrettyFull.slice(0, jsonPrettyFull.lastIndexOf("},") + 1)}\n`;
  const yamlLines = yamlFull.trimEnd().split("\n");
  const yamlNewlineCut = `${yamlLines.slice(0, yamlLines.length - 4).join("\n")}\n`; // drops 50th 4-key item cleanly on \n
  const toonLines = toonFull.trimEnd().split("\n");
  const toonNewlineCut = `${toonLines.slice(0, toonLines.length - 1).join("\n")}\n`;

  // Genuine mid-stream syntax error samples for each format
  const tautSyntaxErr = `${tautLines[0]!}\n1 user_1 admin true EXTRA\n2 user_2 member false\n@.\n`;
  const jsonlSyntaxErr = `${JSON.stringify(rows50[0])}\n{"id": 2, BAD_TOKEN}\n${JSON.stringify(rows50[2])}\n`;
  const jsonSyntaxErr = `{"users":[{"id":1},{BAD_TOKEN},{"id":3}]}`;
  const yamlSyntaxErr = `users:\n  - id: 1\n  - [unclosed_bracket\n  - id: 3\n`;
  const toonSyntaxErr = `${toonLines[0]!}\n  1,"unterminated_quote,admin,true\n  2,user_2,member,false\n`;

  // 10,000-row stream for TTFR measurement (identical 4 KB chunking, warmed median over 50 runs)
  const rows10k = buildRowDataset(10_000);
  const taut10k = tautStringify({ users: rows10k });
  const jsonl10k = `${rows10k.map((r) => JSON.stringify(r)).join("\n")}\n`;
  const chunkSize = 4096;

  const tautTtfrUs = sampleMedianTtfr(() => measureTautTtfrUs(taut10k, chunkSize));
  const jsonlTtfrUs = sampleMedianTtfr(() => measureJsonlTtfrUs(jsonl10k, chunkSize));
  if (ttfrSink === undefined) {
    throw new Error("TTFR benchmark failed to emit a record");
  }

  interface NewlineProbe {
    readonly crashed: boolean;
    readonly recoveredRows: number;
    readonly signaledTruncation: boolean;
  }

  function passedNewlineRecovery(probe: NewlineProbe, expectedRows: number): boolean {
    return !probe.crashed && probe.signaledTruncation && probe.recoveredRows === expectedRows;
  }

  function probePlainParser(parseFn: () => unknown): NewlineProbe {
    try {
      const parsed = parseFn();
      // Standard parsers return a plain value with no truncation signal when parsing succeeds
      return {
        crashed: false,
        recoveredRows: countRecoveredRows(parsed),
        signaledTruncation: false,
      };
    } catch {
      return {
        crashed: true,
        recoveredRows: 0,
        signaledTruncation: false,
      };
    }
  }

  // 1. TAUT v1.0
  let tautCrashes = 0;
  let tautRecSum = 0;
  for (const frac of cutFractions) {
    const cut = tautFull.slice(0, Math.floor(tautFull.length * frac));
    const res = recover(cut);
    if (res.error !== null) tautCrashes++;
    tautRecSum += (countRecoveredRows(res.value) / 50) * 100;
  }
  const tautNlRes = recover(tautNewlineCut);
  const tautNlProbe: NewlineProbe = {
    crashed: tautNlRes.error !== null,
    recoveredRows: countRecoveredRows(tautNlRes.value),
    signaledTruncation: tautNlRes.truncated,
  };
  const tautErrRes = recover(tautSyntaxErr);

  // 2. JSONL (newline cutoff parses silently as a complete 49-row file without truncation metadata)
  let jsonlCrashes = 0;
  let jsonlRecSum = 0;
  for (const frac of cutFractions) {
    const cut = jsonlFull.slice(0, Math.floor(jsonlFull.length * frac));
    const res = parseJsonlTolerant(cut);
    if (res.crashed) jsonlCrashes++;
    jsonlRecSum += (res.rows.length / 50) * 100;
  }
  const jsonlNlRes = parseJsonlTolerant(jsonlNewlineCut);
  const jsonlNlProbe: NewlineProbe = {
    crashed: jsonlNlRes.crashed,
    recoveredRows: jsonlNlRes.rows.length,
    signaledTruncation: false,
  };
  const jsonlErrDetected = parseJsonlTolerant(jsonlSyntaxErr).crashed;

  // 3. JSON (min)
  let jsonCrashes = 0;
  for (const frac of cutFractions) {
    if (throwsOnParse(() => JSON.parse(jsonFull.slice(0, Math.floor(jsonFull.length * frac))))) {
      jsonCrashes++;
    }
  }
  const jsonNlProbe = probePlainParser(() => JSON.parse(jsonNewlineCut) as unknown);
  const jsonErrDetected = throwsOnParse(() => JSON.parse(jsonSyntaxErr));

  // 4. YAML
  let yamlCrashes = 0;
  let yamlRecSum = 0;
  for (const frac of cutFractions) {
    try {
      const parsed = yaml.load(yamlFull.slice(0, Math.floor(yamlFull.length * frac)));
      yamlRecSum += (countRecoveredRows(parsed) / 50) * 100;
    } catch {
      yamlCrashes++;
    }
  }
  const yamlNlProbe = probePlainParser(() => yaml.load(yamlNewlineCut));
  const yamlErrDetected = throwsOnParse(() => yaml.load(yamlSyntaxErr));

  // 5. TOON
  let toonCrashes = 0;
  let toonRecSum = 0;
  for (const frac of cutFractions) {
    try {
      const parsed = toonDecode(toonFull.slice(0, Math.floor(toonFull.length * frac)));
      toonRecSum += (countRecoveredRows(parsed) / 50) * 100;
    } catch {
      toonCrashes++;
    }
  }
  const toonNlProbe = probePlainParser(() => toonDecode(toonNewlineCut));
  const toonErrDetected = throwsOnParse(() => toonDecode(toonSyntaxErr));

  return [
    {
      format: "TAUT v1.0",
      crashRatePct: (tautCrashes / cutFractions.length) * 100,
      avgRecoveredPct: Number((tautRecSum / cutFractions.length).toFixed(1)),
      newlineCutoffDetected: passedNewlineRecovery(tautNlProbe, 49),
      midStreamErrorDetected: tautErrRes.error !== null && tautErrRes.truncated === false,
      ttfrUs10kRows: Number(tautTtfrUs.toFixed(1)),
    },
    {
      format: "JSONL",
      crashRatePct: (jsonlCrashes / cutFractions.length) * 100,
      avgRecoveredPct: Number((jsonlRecSum / cutFractions.length).toFixed(1)),
      newlineCutoffDetected: passedNewlineRecovery(jsonlNlProbe, 49),
      midStreamErrorDetected: jsonlErrDetected,
      ttfrUs10kRows: Number(jsonlTtfrUs.toFixed(1)),
    },
    {
      format: "JSON (min)",
      crashRatePct: (jsonCrashes / cutFractions.length) * 100,
      avgRecoveredPct: 0,
      newlineCutoffDetected: passedNewlineRecovery(jsonNlProbe, 49),
      midStreamErrorDetected: jsonErrDetected,
      ttfrUs10kRows: null,
    },
    {
      format: "YAML",
      crashRatePct: (yamlCrashes / cutFractions.length) * 100,
      avgRecoveredPct: Number((yamlRecSum / cutFractions.length).toFixed(1)),
      newlineCutoffDetected: passedNewlineRecovery(yamlNlProbe, 49),
      midStreamErrorDetected: yamlErrDetected,
      ttfrUs10kRows: null,
    },
    {
      format: "TOON",
      crashRatePct: (toonCrashes / cutFractions.length) * 100,
      avgRecoveredPct: Number((toonRecSum / cutFractions.length).toFixed(1)),
      newlineCutoffDetected: passedNewlineRecovery(toonNlProbe, 49),
      midStreamErrorDetected: toonErrDetected,
      ttfrUs10kRows: null,
    },
  ];
}
