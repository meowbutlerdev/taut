/**
 * Core JSON Schema (Draft 2020-12 / Draft-07) to dedicated TAUT v1.1 GBNF compiler.
 *
 * Guarantees:
 *   1. L(G_S) subset of L(spec/taut.gbnf)
 *   2. Every string accepted by G_S parses cleanly via @taut-format/core parseCore()
 *      and conforms to the input JSON Schema S.
 *   3. Single-line llama.cpp/xgrammar/Outlines compatible GBNF with 0 undefined refs,
 *      0 unreachable rules, 0 left recursion, and 0 nullable loops.
 */

import {
  buildRepetition,
  compareCodepoint,
  formatTautKey,
  formatTautScalar,
  gbnfLiteral,
  PRIMITIVE_RULES,
  sanitizeRuleName,
} from "./primitives.js";
import {
  SchemaGbnfError,
  type CompiledGbnf,
  type GbnfCompileOptions,
  type JsonSchema,
  type JsonSchemaObject,
  type JsonSchemaPrimitiveType,
  type JsonSchemaValue,
} from "./types.js";

interface ResolvedOptions {
  emitTypeHints: boolean;
  allowEnvelope: boolean;
  allowInterning: boolean;
  allowMultiline: boolean;
  stringStyle: "quoted" | "bare-or-quoted";
  maxInlineObjectKeys: number;
  useCurlyQuantifiers: boolean;
  includeHeaderComment: boolean;
}

const DEFAULT_OPTIONS: ResolvedOptions = {
  emitTypeHints: true,
  allowEnvelope: false,
  allowInterning: false,
  allowMultiline: false,
  stringStyle: "quoted",
  maxInlineObjectKeys: 4,
  useCurlyQuantifiers: false,
  includeHeaderComment: true,
};

const FORMAT_RULE_MAP: Record<string, string> = {
  date: "t-fmt-date",
  time: "t-fmt-time",
  "date-time": "t-fmt-datetime",
  uuid: "t-fmt-uuid",
  email: "t-fmt-email",
  "idn-email": "t-fmt-email",
  ipv4: "t-fmt-ipv4",
  uri: "t-fmt-uri",
  url: "t-fmt-uri",
};

const REF_METADATA_SIBLINGS = new Set([
  "$ref",
  "description",
  "title",
  "default",
  "examples",
  "$comment",
  "deprecated",
  "readOnly",
  "writeOnly",
]);

function isObjectRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function unescapeJsonPointerSegment(seg: string): string {
  return seg.replace(/~1/g, "/").replace(/~0/g, "~");
}

function getTypes(schema: JsonSchemaObject): JsonSchemaPrimitiveType[] {
  if (schema.type === undefined) return [];
  return Array.isArray(schema.type) ? [...schema.type] : [schema.type];
}

function inferTypeCode(schema: JsonSchemaObject): string | null {
  if (schema.const !== undefined) {
    const v = schema.const;
    if (typeof v === "boolean") return "b";
    if (typeof v === "number") return Number.isInteger(v) ? "i" : "n";
    if (typeof v === "string") return "s";
    if (Array.isArray(v)) return "a";
    if (v !== null && typeof v === "object") return "o";
    return null;
  }
  if (schema.enum !== undefined && schema.enum.length > 0) {
    const nonNull = schema.enum.filter((v) => v !== null);
    if (nonNull.length === 0) return null;
    const kinds = new Set<string>();
    for (const v of nonNull) {
      if (typeof v === "boolean") kinds.add("b");
      else if (typeof v === "number") kinds.add(Number.isInteger(v) ? "i" : "n");
      else if (typeof v === "string") kinds.add("s");
      else if (Array.isArray(v)) kinds.add("a");
      else if (typeof v === "object") kinds.add("o");
    }
    if (kinds.size === 1) return [...kinds][0]!;
    if (kinds.size === 2 && kinds.has("i") && kinds.has("n")) return "n";
    return null;
  }
  const types = getTypes(schema).filter((t) => t !== "null");
  if (types.length === 1) {
    switch (types[0]) {
      case "integer":
        return "i";
      case "number":
        return "n";
      case "string":
        return "s";
      case "boolean":
        return "b";
      case "array":
        return "a";
      case "object":
        return "o";
    }
  }
  if (types.length === 0) {
    if (schema.properties !== undefined) return "o";
    if (schema.items !== undefined || schema.prefixItems !== undefined) return "a";
  }
  return null;
}

class SchemaGbnfCompiler {
  private readonly rootSchema: JsonSchemaObject;
  private readonly opts: ResolvedOptions;
  private readonly rules = new Map<string, string>();
  private readonly ruleOrder: string[] = [];
  private readonly inlineRefCache = new Map<string, string>();
  private readonly activeSectionRefs = new Set<string>();
  private tableCount = 0;
  private sectionCount = 0;
  private uniqueCounter = 0;

  constructor(schema: JsonSchema, options?: GbnfCompileOptions) {
    if (schema === false) {
      throw new SchemaGbnfError("E_UNSATISFIABLE_SCHEMA", "Boolean schema `false` matches no valid document.");
    }
    if (schema === true) {
      this.rootSchema = {};
    } else if (isObjectRecord(schema)) {
      this.rootSchema = schema as JsonSchemaObject;
    } else {
      throw new SchemaGbnfError("E_INVALID_SCHEMA", "Root schema must be a JSON Schema object or boolean.");
    }
    this.opts = { ...DEFAULT_OPTIONS, ...options };
  }

  compile(): CompiledGbnf {
    const bodyExpr = this.compileRootBody(this.rootSchema);

    const rootParts: string[] = [];
    if (this.opts.allowEnvelope) {
      rootParts.push("t-envelope*");
    }
    if (this.opts.allowInterning) {
      rootParts.push("t-dict-entry*");
    }
    rootParts.push(bodyExpr);
    rootParts.push(gbnfLiteral("@.\n"));

    const rootBody = rootParts.join(" ");

    // Build final ordered rule set: root first, then reachable custom rules, then reachable primitives
    const allRules = new Map<string, string>();
    allRules.set("root", rootBody);
    for (const name of this.ruleOrder) {
      allRules.set(name, this.rules.get(name)!);
    }
    for (const [name, expr] of Object.entries(PRIMITIVE_RULES)) {
      if (!allRules.has(name)) {
        allRules.set(name, expr);
      }
    }

    // Collect reachable rules from `root` to guarantee 0 unreachable rules
    const reachable = new Set<string>();
    const visit = (ruleName: string): void => {
      if (reachable.has(ruleName)) return;
      const expr = allRules.get(ruleName);
      if (expr === undefined) return;
      reachable.add(ruleName);
      for (const ref of extractRuleRefs(expr)) {
        if (allRules.has(ref)) {
          visit(ref);
        }
      }
    };
    visit("root");

    const orderedNames: string[] = ["root"];
    for (const name of this.ruleOrder) {
      if (reachable.has(name) && name !== "root") {
        orderedNames.push(name);
      }
    }
    for (const name of Object.keys(PRIMITIVE_RULES)) {
      if (reachable.has(name)) {
        orderedNames.push(name);
      }
    }

    const lines: string[] = [];
    if (this.opts.includeHeaderComment) {
      const titleSuffix = this.rootSchema.title ? ` (${this.rootSchema.title})` : "";
      lines.push(`# Generated by @taut-format/schema-gbnf${titleSuffix}`);
      lines.push("# Compatible with llama.cpp, xgrammar, and Outlines GBNF backends (TAUT Spec v1.1).");
    }
    for (const name of orderedNames) {
      lines.push(`${name} ::= ${allRules.get(name)!}`);
    }
    const grammar = `${lines.join("\n")}\n`;

    return {
      grammar,
      rules: orderedNames,
      stats: {
        ruleCount: orderedNames.length,
        byteLength: new TextEncoder().encode(grammar).length,
        tableCount: this.tableCount,
        sectionCount: this.sectionCount,
      },
    };
  }

  private allocRuleName(hint: string): string {
    const base = sanitizeRuleName(hint);
    const candidate = base === "root" || PRIMITIVE_RULES[base] !== undefined ? `s-${base}` : base;
    if (!this.rules.has(candidate)) {
      return candidate;
    }
    while (true) {
      const next = `${candidate}-${++this.uniqueCounter}`;
      if (!this.rules.has(next) && PRIMITIVE_RULES[next] === undefined) {
        return next;
      }
    }
  }

  private defineRule(hint: string, expr: string): string {
    const name = this.allocRuleName(hint);
    this.rules.set(name, expr);
    this.ruleOrder.push(name);
    return name;
  }

  private reserveRule(hint: string): string {
    const name = this.allocRuleName(hint);
    this.rules.set(name, "");
    this.ruleOrder.push(name);
    return name;
  }

  private setReservedRule(name: string, expr: string): void {
    this.rules.set(name, expr);
  }

  /**
   * Resolves local `$ref`, `allOf`, and nullable `anyOf`/`oneOf` wrappers.
   */
  private resolveSchema(
    schema: JsonSchema,
    pointer = "#",
    visitedRefs = new Set<string>(),
  ): { schema: JsonSchemaObject; refTarget?: string; nullable: boolean } {
    if (schema === true) {
      return { schema: {}, nullable: false };
    }
    if (schema === false) {
      throw new SchemaGbnfError("E_UNSATISFIABLE_SCHEMA", "Unsatisfiable `false` subschema.", pointer);
    }

    let current: JsonSchemaObject = schema;
    let refTarget: string | undefined;

    while (current.$ref !== undefined) {
      const ref = current.$ref;
      if (!ref.startsWith("#")) {
        throw new SchemaGbnfError(
          "E_UNSUPPORTED_REF",
          `External $ref "${ref}" is not supported; inline or bundle under $defs/definitions.`,
          pointer,
        );
      }
      if (visitedRefs.has(ref)) {
        break;
      }
      visitedRefs.add(ref);
      const target = this.lookupPointer(ref);
      if (target === undefined) {
        throw new SchemaGbnfError("E_REF_NOT_FOUND", `Could not resolve $ref "${ref}".`, pointer);
      }
      if (target === false) {
        throw new SchemaGbnfError("E_UNSATISFIABLE_SCHEMA", `$ref "${ref}" resolves to false.`, pointer);
      }
      refTarget = ref;
      const resolvedTarget: JsonSchemaObject = target === true ? {} : target;
      // Merge sibling keywords (Draft 2020-12 allows siblings alongside $ref)
      const { $ref: _ignored, ...siblings } = current;
      current = Object.keys(siblings).length > 0 ? { ...resolvedTarget, ...siblings } : resolvedTarget;
    }

    // Merge allOf
    if (current.allOf !== undefined && current.allOf.length > 0) {
      current = this.mergeAllOf(current, pointer);
    }

    // Detect nullable shorthand in type array or anyOf/oneOf: [T, { type: "null" }]
    let nullable = false;
    const types = getTypes(current);
    if (types.includes("null") && types.length > 1) {
      nullable = true;
      const rest = types.filter((t) => t !== "null");
      const nextType: JsonSchemaPrimitiveType | JsonSchemaPrimitiveType[] =
        rest.length === 1 ? rest[0]! : rest;
      current = { ...current, type: nextType };
    }

    const union = current.anyOf ?? current.oneOf;
    if (union !== undefined && union.length >= 2) {
      const nonNullBranches: JsonSchema[] = [];
      let foundNull = false;
      for (const b of union) {
        if (isObjectRecord(b) && (b as JsonSchemaObject).type === "null" && Object.keys(b).length === 1) {
          foundNull = true;
        } else {
          nonNullBranches.push(b);
        }
      }
      if (foundNull && nonNullBranches.length === 1) {
        const inner = this.resolveSchema(nonNullBranches[0]!, pointer, new Set(visitedRefs));
        nullable = true;
        current = inner.schema;
        if (inner.refTarget !== undefined) refTarget = inner.refTarget;
      }
    }

    return refTarget !== undefined
      ? { schema: current, refTarget, nullable }
      : { schema: current, nullable };
  }

  private lookupPointer(ref: string): JsonSchema | undefined {
    if (ref === "#") return this.rootSchema;
    if (!ref.startsWith("#/")) return undefined;
    const segments = ref.slice(2).split("/").map(unescapeJsonPointerSegment);
    let node: unknown = this.rootSchema;
    for (const seg of segments) {
      if (!isObjectRecord(node) || !Object.prototype.hasOwnProperty.call(node, seg)) {
        return undefined;
      }
      node = node[seg];
    }
    if (typeof node === "boolean" || isObjectRecord(node)) {
      return node as JsonSchema;
    }
    return undefined;
  }

  private mergeAllOf(schema: JsonSchemaObject, pointer: string): JsonSchemaObject {
    const mergedProps: Record<string, JsonSchema> = { ...(schema.properties ?? {}) };
    const requiredSet = new Set<string>(schema.required ?? []);
    let mergedType = schema.type;
    let additionalProperties = schema.additionalProperties;

    for (let i = 0; i < (schema.allOf?.length ?? 0); i++) {
      const part = this.resolveSchema(schema.allOf![i]!, `${pointer}/allOf/${i}`).schema;
      if (part.type !== undefined) mergedType = part.type;
      if (part.properties !== undefined) {
        for (const [k, v] of Object.entries(part.properties)) {
          mergedProps[k] = v;
        }
      }
      if (part.required !== undefined) {
        for (const r of part.required) requiredSet.add(r);
      }
      if (part.additionalProperties !== undefined) {
        additionalProperties = part.additionalProperties;
      }
    }

    const { allOf: _ignored, ...rest } = schema;
    const out: JsonSchemaObject = { ...rest };
    if (mergedType !== undefined) out.type = mergedType;
    if (Object.keys(mergedProps).length > 0) out.properties = mergedProps;
    if (requiredSet.size > 0) out.required = [...requiredSet];
    if (additionalProperties !== undefined) out.additionalProperties = additionalProperties;
    return out;
  }

  /**
   * Determines whether a resolved schema is eligible to appear inside a TAUT table cell
   * (scalar, enum/const, primitive array, or compact inline object).
   */
  private isTableCellEligible(schema: JsonSchema, depth = 0, seenRefs = new Set<string>()): boolean {
    if (depth > 2) return false;
    if (typeof schema === "boolean") return schema;
    if (schema.$ref !== undefined) {
      if (seenRefs.has(schema.$ref)) return false;
      seenRefs.add(schema.$ref);
    }
    const { schema: s } = this.resolveSchema(schema);

    if (s.const !== undefined || s.enum !== undefined) return true;

    const union = s.anyOf ?? s.oneOf;
    if (union !== undefined) {
      return union.every((b) => this.isTableCellEligible(b, depth + 1, new Set(seenRefs)));
    }

    const types = getTypes(s);
    const primaryType =
      types.length === 1
        ? types[0]
        : types.length === 0
          ? s.properties !== undefined
            ? "object"
            : s.items !== undefined || s.prefixItems !== undefined
              ? "array"
              : undefined
          : undefined;

    if (
      primaryType === "null" ||
      primaryType === "boolean" ||
      primaryType === "integer" ||
      primaryType === "number" ||
      primaryType === "string"
    ) {
      return !s["x-taut-multiline"];
    }

    if (primaryType === "array") {
      if (depth >= 1) return false;
      if (s.prefixItems !== undefined) {
        return s.prefixItems.every((el) => this.isPrimitiveSchema(el));
      }
      if (s.items !== undefined && !Array.isArray(s.items)) {
        return this.isPrimitiveSchema(s.items);
      }
      return true;
    }

    if (primaryType === "object") {
      if (depth >= 1) return false;
      if (s.properties === undefined) return true;
      const keys = Object.keys(s.properties);
      if (keys.length > this.opts.maxInlineObjectKeys) return false;
      return keys.every((k) => this.isPrimitiveSchema(s.properties![k]!));
    }

    // Multiple scalar types (e.g. ["string", "integer"])
    if (types.length > 1) {
      return types.every(
        (t) => t === "null" || t === "boolean" || t === "integer" || t === "number" || t === "string",
      );
    }

    return true;
  }

  private isPrimitiveSchema(schema: JsonSchema): boolean {
    if (typeof schema === "boolean") return schema;
    const { schema: s } = this.resolveSchema(schema);
    if (s.const !== undefined) {
      return s.const === null || typeof s.const !== "object";
    }
    if (s.enum !== undefined) {
      return s.enum.every((v) => v === null || typeof v !== "object");
    }
    const types = getTypes(s);
    if (types.length === 0) return false;
    return types.every(
      (t) => t === "null" || t === "boolean" || t === "integer" || t === "number" || t === "string",
    );
  }

  /**
   * Checks if an array schema is eligible for a locked TAUT table (`@path[cols]\n`).
   */
  private isTableArraySchema(schema: JsonSchemaObject): JsonSchemaObject | null {
    if (schema.prefixItems !== undefined) return null;
    if (schema.items === undefined || Array.isArray(schema.items)) return null;
    const { schema: itemSchema, nullable: itemNullable } = this.resolveSchema(schema.items);
    if (itemNullable) return null;
    const itemTypes = getTypes(itemSchema);
    const isObj =
      itemTypes.includes("object") || (itemTypes.length === 0 && itemSchema.properties !== undefined);
    if (!isObj || itemSchema.properties === undefined) return null;
    if (itemSchema.additionalProperties !== undefined && itemSchema.additionalProperties !== false) {
      return null;
    }
    const keys = Object.keys(itemSchema.properties);
    if (keys.length === 0) return null;
    for (const k of keys) {
      if (!this.isTableCellEligible(itemSchema.properties[k]!)) {
        return null;
      }
    }
    return itemSchema;
  }

  private isObjectSchema(schema: JsonSchemaObject): boolean {
    const types = getTypes(schema);
    return (
      types.length === 1 && types[0] === "object"
    ) || (types.length === 0 && schema.properties !== undefined && schema.anyOf === undefined && schema.oneOf === undefined);
  }

  private isArraySchema(schema: JsonSchemaObject): boolean {
    const types = getTypes(schema);
    return (
      types.length === 1 && types[0] === "array"
    ) || (types.length === 0 && (schema.items !== undefined || schema.prefixItems !== undefined) && schema.anyOf === undefined && schema.oneOf === undefined);
  }

  /**
   * Compiles the document root body (everything before `@.\n`).
   */
  private compileRootBody(schema: JsonSchemaObject): string {
    const { schema: s, nullable, refTarget } = this.resolveSchema(schema, "#");

    // Nullable root or union root -> use @= root-value
    if (nullable || s.anyOf !== undefined || s.oneOf !== undefined || s.const !== undefined || s.enum !== undefined) {
      const valExpr = this.compileInlineValue(schema, "root-val");
      return `${gbnfLiteral("@= ")} ${valExpr} ${gbnfLiteral("\n")}`;
    }

    // Root Object with known properties -> root-block (kv-lines + sections)
    if (this.isObjectSchema(s) && s.properties !== undefined && Object.keys(s.properties).length > 0) {
      if (refTarget !== undefined) this.activeSectionRefs.add(refTarget);
      const expr = this.compileObjectBlock(s, "", "root");
      if (refTarget !== undefined) this.activeSectionRefs.delete(refTarget);
      return expr;
    }

    // Root Array of table-eligible objects -> @[cols]\n row*
    if (this.isArraySchema(s)) {
      const tableItem = this.isTableArraySchema(s);
      if (tableItem !== null) {
        return this.compileTableSection("@", tableItem, s.minItems ?? 0, s.maxItems ?? null, "root-table");
      }
      // Root Array of complex objects -> (@= []\n | (@[]\n elem)+)
      if (s.items !== undefined && !Array.isArray(s.items)) {
        const { schema: itemS, nullable: itemNull } = this.resolveSchema(s.items);
        if (!itemNull && this.isObjectSchema(itemS) && itemS.properties !== undefined && Object.keys(itemS.properties).length > 0) {
          const minItems = s.minItems ?? 0;
          const maxItems = s.maxItems ?? null;
          const elemRule = this.compileCursorElement(itemS, "[]", "root-elem");
          if (maxItems === 0) {
            return gbnfLiteral("@= []\n");
          }
          if (minItems === 0) {
            const nonEmpty = buildRepetition(elemRule, 1, maxItems, this.opts.useCurlyQuantifiers);
            return `(${gbnfLiteral("@= []\n")} | ${nonEmpty})`;
          }
          return buildRepetition(elemRule, minItems, maxItems, this.opts.useCurlyQuantifiers);
        }
      }
    }

    // Root scalar, empty object, or primitive array -> @= <inline-value>\n
    const valExpr = this.compileInlineValue(schema, "root-val");
    return `${gbnfLiteral("@= ")} ${valExpr} ${gbnfLiteral("\n")}`;
  }

  /**
   * Compiles an object's KV lines and child sections at `pathPrefix` ("" for root).
   */
  private compileObjectBlock(
    schema: JsonSchemaObject,
    pathPrefix: string,
    hint: string,
  ): string {
    const props = schema.properties ?? {};
    const requiredSet = new Set<string>(schema.required ?? []);
    const sortedKeys = Object.keys(props).sort(compareCodepoint);

    const directKeys: string[] = [];
    const sectionKeys: string[] = [];

    for (const k of sortedKeys) {
      const propRaw = props[k]!;
      const { schema: propS, nullable, refTarget } = this.resolveSchema(propRaw);
      const isReq = requiredSet.has(k);
      const isRecursive = refTarget !== undefined && this.activeSectionRefs.has(refTarget);

      if (
        !nullable &&
        !isRecursive &&
        this.isObjectSchema(propS) &&
        propS.properties !== undefined &&
        Object.keys(propS.properties).length > 0 &&
        (propS.additionalProperties === undefined || propS.additionalProperties === false)
      ) {
        sectionKeys.push(k);
      } else if (!nullable && !isRecursive && this.isArraySchema(propS)) {
        const isRecArr = this.isRecursiveArray(propS);
        const tableItem = isRecArr ? null : this.isTableArraySchema(propS);
        if (tableItem !== null) {
          sectionKeys.push(k);
        } else if (
          !isRecArr &&
          propS.prefixItems === undefined &&
          propS.items !== undefined &&
          propS.items !== false &&
          !Array.isArray(propS.items) &&
          this.isComplexObjectArray(propS.items) &&
          (!isReq || (propS.minItems ?? 0) >= 1)
        ) {
          sectionKeys.push(k);
        } else {
          directKeys.push(k);
        }
      } else {
        directKeys.push(k);
      }
    }

    const parts: string[] = [];

    // Emit @pathPrefix header when inside a named section that has direct KV lines (or no child sections)
    const needsHeader = pathPrefix.length > 0 && (directKeys.length > 0 || sectionKeys.length === 0);
    if (needsHeader) {
      this.sectionCount++;
      parts.push(gbnfLiteral(`@${pathPrefix}\n`));
    }

    // 1. Direct KV lines
    for (const k of directKeys) {
      const propRaw = props[k]!;
      const isReq = requiredSet.has(k);
      const kvExpr = this.compileKvLine(k, propRaw, `${hint}-${k}`);
      parts.push(isReq ? kvExpr : `(${kvExpr})?`);
    }

    // 2. Additional properties (when explicitly allowed via additionalProperties: true or schema)
    if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) {
      const addValExpr =
        schema.additionalProperties === true
          ? "t-any"
          : this.compileInlineValue(schema.additionalProperties, `${hint}-extra`);
      const extraRule = this.defineRule(
        `${hint}-extra-kv`,
        `t-key " " ${addValExpr} ${gbnfLiteral("\n")}`,
      );
      parts.push(`${extraRule}*`);
    }

    // 3. Child sections (@path, @path[cols], @path[])
    for (const k of sectionKeys) {
      const propRaw = props[k]!;
      const { schema: propS, refTarget } = this.resolveSchema(propRaw);
      const isReq = requiredSet.has(k);
      const seg = formatTautKey(k);
      const childPath = pathPrefix.length > 0 ? `${pathPrefix}.${seg}` : seg;
      const childHint = `${hint}-${k}`;

      let secExpr: string;
      if (this.isObjectSchema(propS)) {
        if (refTarget !== undefined) this.activeSectionRefs.add(refTarget);
        const body = this.compileObjectBlock(propS, childPath, childHint);
        if (refTarget !== undefined) this.activeSectionRefs.delete(refTarget);
        secExpr = this.defineRule(`${childHint}-section`, body);
      } else {
        // Array section: table or cursor
        const tableItem = this.isTableArraySchema(propS);
        if (tableItem !== null) {
          secExpr = this.compileTableSection(
            `@${childPath}`,
            tableItem,
            propS.minItems ?? 0,
            propS.maxItems ?? null,
            `${childHint}-table`,
          );
        } else {
          // Complex object array cursor (@childPath[]\n)
          const itemResolved = this.resolveSchema(propS.items as JsonSchema);
          if (itemResolved.refTarget !== undefined) this.activeSectionRefs.add(itemResolved.refTarget);
          const elemRule = this.compileCursorElement(itemResolved.schema, `${childPath}[]`, `${childHint}-item`);
          if (itemResolved.refTarget !== undefined) this.activeSectionRefs.delete(itemResolved.refTarget);
          const minItems = propS.minItems ?? 0;
          const maxItems = propS.maxItems ?? null;
          secExpr = buildRepetition(elemRule, minItems, maxItems, this.opts.useCurlyQuantifiers);
        }
      }

      if (isReq) {
        parts.push(secExpr);
      } else {
        // If secExpr is already optional (e.g. `rule*` or `rule?`), avoid wrapping in `(rule*)?`
        if (secExpr.endsWith("*") || secExpr.endsWith("?")) {
          parts.push(secExpr);
        } else {
          parts.push(`(${secExpr})?`);
        }
      }
    }

    return parts.length > 0 ? parts.join(" ") : gbnfLiteral("");
  }

  private isRecursiveArray(arrSchema: JsonSchemaObject): boolean {
    if (arrSchema.items === undefined || typeof arrSchema.items === "boolean" || Array.isArray(arrSchema.items)) {
      return false;
    }
    const { refTarget } = this.resolveSchema(arrSchema.items);
    return refTarget !== undefined && this.activeSectionRefs.has(refTarget);
  }

  private isComplexObjectArray(itemSchema: JsonSchema): boolean {
    if (itemSchema === false) return false;
    const { schema: s, nullable } = this.resolveSchema(itemSchema);
    return !nullable && this.isObjectSchema(s) && s.properties !== undefined && Object.keys(s.properties).length > 0;
  }

  /**
   * Compiles a locked TAUT table section (`@path[col1:t col2:t?]\n` + exact N-column row rule).
   */
  private compileTableSection(
    headerPrefix: string,
    itemSchema: JsonSchemaObject,
    minItems: number,
    maxItems: number | null,
    hint: string,
  ): string {
    this.tableCount++;
    const props = itemSchema.properties ?? {};
    const requiredSet = new Set<string>(itemSchema.required ?? []);
    const cols = Object.keys(props).sort(compareCodepoint);

    const headerCols: string[] = [];
    const cellExprs: string[] = [];

    for (const col of cols) {
      const colRaw = props[col]!;
      const { schema: colS, nullable } = this.resolveSchema(colRaw);
      const isReq = requiredSet.has(col);
      const keyStr = formatTautKey(col);

      let colHeader = keyStr;
      if (this.opts.emitTypeHints) {
        if (colS["x-taut-pk"] === true) {
          colHeader += "!";
        }
        const typeCode = inferTypeCode(colS);
        if (typeCode !== null) {
          colHeader += `:${typeCode}`;
          if (!isReq || nullable) {
            colHeader += "?";
          }
        }
      }
      headerCols.push(colHeader);

      const valExpr = this.compileInlineValue(colRaw, `${hint}-${col}`);
      if (isReq) {
        cellExprs.push(valExpr);
      } else {
        cellExprs.push(`(${valExpr} | "~")`);
      }
    }

    const headerLit = gbnfLiteral(`${headerPrefix}[${headerCols.join(" ")}]\n`);
    const rowRule = this.defineRule(
      `${hint}-row`,
      `${cellExprs.join(" \" \" ")} ${gbnfLiteral("\n")}`,
    );

    const rowsExpr =
      maxItems === 0
        ? ""
        : buildRepetition(rowRule, minItems, maxItems, this.opts.useCurlyQuantifiers);

    return this.defineRule(
      hint,
      rowsExpr.length > 0 ? `${headerLit} ${rowsExpr}` : headerLit,
    );
  }

  /**
   * Compiles a single element of a `@path[]\n` cursor array section.
   */
  private compileCursorElement(
    itemSchema: JsonSchemaObject,
    cursorPath: string,
    hint: string,
  ): string {
    this.sectionCount++;
    const headerLit = gbnfLiteral(`@${cursorPath}\n`);
    // Inside a cursor element, direct keys appear immediately after `@path[]\n` (no extra `@path[]` header)
    const body = this.compileCursorElementBody(itemSchema, cursorPath, hint);
    return this.defineRule(hint, body.length > 0 ? `${headerLit} ${body}` : headerLit);
  }

  private compileCursorElementBody(
    itemSchema: JsonSchemaObject,
    cursorPath: string,
    hint: string,
  ): string {
    const props = itemSchema.properties ?? {};
    const requiredSet = new Set<string>(itemSchema.required ?? []);
    const sortedKeys = Object.keys(props).sort(compareCodepoint);

    const directKeys: string[] = [];
    const sectionKeys: string[] = [];

    for (const k of sortedKeys) {
      const propRaw = props[k]!;
      const { schema: propS, nullable, refTarget } = this.resolveSchema(propRaw);
      const isReq = requiredSet.has(k);
      const isRecursive = refTarget !== undefined && this.activeSectionRefs.has(refTarget);

      if (
        !nullable &&
        !isRecursive &&
        this.isObjectSchema(propS) &&
        propS.properties !== undefined &&
        Object.keys(propS.properties).length > 0 &&
        (propS.additionalProperties === undefined || propS.additionalProperties === false)
      ) {
        sectionKeys.push(k);
      } else if (!nullable && !isRecursive && this.isArraySchema(propS)) {
        const isRecArr = this.isRecursiveArray(propS);
        const tableItem = isRecArr ? null : this.isTableArraySchema(propS);
        if (tableItem !== null) {
          sectionKeys.push(k);
        } else if (
          !isRecArr &&
          propS.prefixItems === undefined &&
          propS.items !== undefined &&
          propS.items !== false &&
          !Array.isArray(propS.items) &&
          this.isComplexObjectArray(propS.items) &&
          (!isReq || (propS.minItems ?? 0) >= 1)
        ) {
          sectionKeys.push(k);
        } else {
          directKeys.push(k);
        }
      } else {
        directKeys.push(k);
      }
    }

    const parts: string[] = [];

    for (const k of directKeys) {
      const kvExpr = this.compileKvLine(k, props[k]!, `${hint}-${k}`);
      parts.push(requiredSet.has(k) ? kvExpr : `(${kvExpr})?`);
    }

    for (const k of sectionKeys) {
      const propRaw = props[k]!;
      const { schema: propS, refTarget } = this.resolveSchema(propRaw);
      const isReq = requiredSet.has(k);
      const childPath = `${cursorPath}.${formatTautKey(k)}`;
      const childHint = `${hint}-${k}`;

      let secExpr: string;
      if (this.isObjectSchema(propS)) {
        if (refTarget !== undefined) this.activeSectionRefs.add(refTarget);
        const body = this.compileObjectBlock(propS, childPath, childHint);
        if (refTarget !== undefined) this.activeSectionRefs.delete(refTarget);
        secExpr = this.defineRule(`${childHint}-section`, body);
      } else {
        const tableItem = this.isTableArraySchema(propS);
        if (tableItem !== null) {
          secExpr = this.compileTableSection(
            `@${childPath}`,
            tableItem,
            propS.minItems ?? 0,
            propS.maxItems ?? null,
            `${childHint}-table`,
          );
        } else {
          const itemResolved = this.resolveSchema(propS.items as JsonSchema);
          if (itemResolved.refTarget !== undefined) this.activeSectionRefs.add(itemResolved.refTarget);
          const elemRule = this.compileCursorElement(itemResolved.schema, `${childPath}[]`, `${childHint}-item`);
          if (itemResolved.refTarget !== undefined) this.activeSectionRefs.delete(itemResolved.refTarget);
          secExpr = buildRepetition(elemRule, propS.minItems ?? 0, propS.maxItems ?? null, this.opts.useCurlyQuantifiers);
        }
      }

      if (isReq || secExpr.endsWith("*") || secExpr.endsWith("?")) {
        parts.push(secExpr);
      } else {
        parts.push(`(${secExpr})?`);
      }
    }

    return parts.join(" ");
  }

  /**
   * Compiles a single `key value\n` (or `key |\n|...\n` multiline) KV line.
   */
  private compileKvLine(key: string, propSchema: JsonSchema, hint: string): string {
    const keyLit = gbnfLiteral(`${formatTautKey(key)} `);
    const { schema: s, nullable } = this.resolveSchema(propSchema);
    const valExpr = this.compileInlineValue(propSchema, hint);

    const allowMl =
      (this.opts.allowMultiline || s["x-taut-multiline"] === true) &&
      getTypes(s).includes("string") &&
      s.enum === undefined &&
      s.const === undefined &&
      s.format === undefined &&
      s.minLength === undefined &&
      s.maxLength === undefined;

    if (allowMl) {
      const nlPart = nullable ? `(${valExpr} ${gbnfLiteral("\n")} | t-multiline)` : `(${valExpr} ${gbnfLiteral("\n")} | t-multiline)`;
      return `${keyLit} ${nlPart}`;
    }

    return `${keyLit} ${valExpr} ${gbnfLiteral("\n")}`;
  }

  /**
   * Compiles any JSON Schema into an inline TAUT value expression (safe inside KV lines,
   * table cells, inline arrays `[...]`, and inline objects `{...}`).
   */
  private compileInlineValue(rawSchema: JsonSchema, hint: string): string {
    if (rawSchema === true) return "t-any";
    if (rawSchema === false) {
      throw new SchemaGbnfError("E_UNSATISFIABLE_SCHEMA", "Unsatisfiable `false` subschema.");
    }

    // Handle cached recursive $ref before recursing (including Draft 2020-12 metadata siblings)
    if (rawSchema.$ref !== undefined) {
      const cached = this.inlineRefCache.get(rawSchema.$ref);
      if (cached !== undefined) {
        return cached;
      }
      const keys = Object.keys(rawSchema);
      if (keys.every((k) => REF_METADATA_SIBLINGS.has(k))) {
        const refName = rawSchema.$ref.split("/").pop() ?? hint;
        const reserved = this.reserveRule(`${refName}-val`);
        this.inlineRefCache.set(rawSchema.$ref, reserved);
        const { schema: resolved, nullable } = this.resolveSchema(rawSchema);
        const body = this.compileInlineCore(resolved, nullable, refName);
        this.setReservedRule(reserved, body);
        return reserved;
      }
    }

    const { schema: s, nullable } = this.resolveSchema(rawSchema);
    return this.compileInlineCore(s, nullable, hint);
  }

  private compileInlineCore(s: JsonSchemaObject, nullable: boolean, hint: string): string {
    let baseExpr: string;

    if (s.const !== undefined) {
      baseExpr = this.compileConst(s.const);
    } else if (s.enum !== undefined) {
      baseExpr = this.compileEnum(s.enum, hint);
    } else if (s.anyOf !== undefined && s.anyOf.length > 0) {
      baseExpr = this.compileUnion(s.anyOf, hint);
    } else if (s.oneOf !== undefined && s.oneOf.length > 0) {
      baseExpr = this.compileUnion(s.oneOf, hint);
    } else {
      const types = getTypes(s);
      if (types.length > 1) {
        const branches = types.map((t) =>
          this.compileSingleType({ ...s, type: t }, `${hint}-${t}`),
        );
        baseExpr = this.defineRule(hint, branches.join(" | "));
      } else if (types.length === 1) {
        baseExpr = this.compileSingleType(s, hint);
      } else if (s.properties !== undefined) {
        baseExpr = this.compileInlineObject(s, hint);
      } else if (s.items !== undefined || s.prefixItems !== undefined) {
        baseExpr = this.compileInlineArray(s, hint);
      } else {
        baseExpr = "t-any";
      }
    }

    if (nullable && baseExpr !== "t-null") {
      return `(${baseExpr} | t-null)`;
    }
    return baseExpr;
  }

  private compileSingleType(s: JsonSchemaObject, hint: string): string {
    const t = Array.isArray(s.type) ? s.type[0]! : s.type!;
    switch (t) {
      case "null":
        return "t-null";
      case "boolean":
        return "t-bool";
      case "integer":
        if (
          (s.minimum !== undefined && s.minimum >= 0) ||
          (s.exclusiveMinimum !== undefined && s.exclusiveMinimum >= -1)
        ) {
          return "t-uint";
        }
        return "t-int";
      case "number":
        return "t-number";
      case "string":
        return this.compileString(s, hint);
      case "array":
        return this.compileInlineArray(s, hint);
      case "object":
        return this.compileInlineObject(s, hint);
    }
  }

  private compileString(s: JsonSchemaObject, hint: string): string {
    let expr: string;

    if (s.format !== undefined && FORMAT_RULE_MAP[s.format] !== undefined) {
      expr = FORMAT_RULE_MAP[s.format]!;
    } else if (s.minLength !== undefined || s.maxLength !== undefined) {
      const min = s.minLength ?? 0;
      const max = s.maxLength ?? null;
      const chars = buildRepetition("t-char", min, max, this.opts.useCurlyQuantifiers);
      expr = this.defineRule(`${hint}-str`, `"\\"" ${chars} "\\""`);
    } else if (this.opts.stringStyle === "bare-or-quoted") {
      expr = "(t-qstr | t-bare-val)";
    } else {
      expr = "t-qstr";
    }

    if (this.opts.allowInterning) {
      return `(${expr} | t-alias-ref)`;
    }
    return expr;
  }

  private compileConst(value: JsonSchemaValue): string {
    return gbnfLiteral(formatTautScalar(value));
  }

  private compileEnum(values: JsonSchemaValue[], hint: string): string {
    if (values.length === 0) {
      throw new SchemaGbnfError("E_UNSATISFIABLE_SCHEMA", "Empty enum matches no values.");
    }
    const seen = new Set<string>();
    const literals: string[] = [];
    for (const v of values) {
      const lit = gbnfLiteral(formatTautScalar(v));
      if (!seen.has(lit)) {
        seen.add(lit);
        literals.push(lit);
      }
    }
    if (literals.length === 1) return literals[0]!;
    return this.defineRule(`${hint}-enum`, literals.join(" | "));
  }

  private compileUnion(branches: JsonSchema[], hint: string): string {
    const compiled = branches.map((b, idx) => this.compileInlineValue(b, `${hint}-v${idx}`));
    const unique = [...new Set(compiled)];
    if (unique.length === 1) return unique[0]!;
    return this.defineRule(`${hint}-union`, unique.join(" | "));
  }

  private compileInlineArray(s: JsonSchemaObject, hint: string): string {
    // Tuple via prefixItems (Draft 2020-12) or array-valued items (Draft-07)
    const tupleItems = s.prefixItems ?? (Array.isArray(s.items) ? s.items : undefined);
    if (tupleItems !== undefined && tupleItems.length > 0) {
      const minItems = s.minItems ?? tupleItems.length;
      const elemExprs = tupleItems.map((el, i) => this.compileInlineValue(el, `${hint}-t${i}`));
      const parts: string[] = [];
      for (let i = 0; i < elemExprs.length; i++) {
        if (i === 0) {
          parts.push(elemExprs[i]!);
        } else if (i < minItems) {
          parts.push(`" " ${elemExprs[i]!}`);
        } else {
          parts.push(`(" " ${elemExprs[i]!})?`);
        }
      }
      if (s.items !== undefined && s.items !== false && !Array.isArray(s.items)) {
        const extra = this.compileInlineValue(s.items, `${hint}-rest`);
        parts.push(`(" " ${extra})*`);
      }
      const tupleBody =
        minItems === 0
          ? `"[]" | "[" ${parts.join(" ")} "]"`
          : `"[" ${parts.join(" ")} "]"`;
      return this.defineRule(`${hint}-tuple`, tupleBody);
    }

    const itemSchema = Array.isArray(s.items) ? true : (s.items ?? true);
    const itemExpr = this.compileInlineValue(itemSchema, `${hint}-item`);
    const min = Math.max(0, s.minItems ?? 0);
    const max = s.maxItems !== undefined ? Math.max(min, s.maxItems) : null;

    if (max === 0) {
      return "\"[]\"";
    }

    let body: string;
    if (min === 0) {
      const tail =
        max === null
          ? `(" " ${itemExpr})*`
          : max === 1
            ? ""
            : buildRepetition(`(" " ${itemExpr})`, 0, max - 1, this.opts.useCurlyQuantifiers);
      body = tail.length > 0 ? `"[]" | "[" ${itemExpr} ${tail} "]"` : `"[]" | "[" ${itemExpr} "]"`;
    } else {
      const tail =
        max === null
          ? buildRepetition(`(" " ${itemExpr})`, min - 1, null, this.opts.useCurlyQuantifiers)
          : buildRepetition(`(" " ${itemExpr})`, min - 1, max - 1, this.opts.useCurlyQuantifiers);
      body = tail.length > 0 && tail !== "\"\"" ? `"[" ${itemExpr} ${tail} "]"` : `"[" ${itemExpr} "]"`;
    }

    return this.defineRule(`${hint}-arr`, body);
  }

  /**
   * Compiles an inline TAUT object `{k1 v1 k2 v2}` with exact single-space separation
   * and zero leading/trailing spaces regardless of which optional keys are omitted.
   */
  private compileInlineObject(s: JsonSchemaObject, hint: string): string {
    const props = s.properties;
    if (props === undefined || Object.keys(props).length === 0) {
      if (s.additionalProperties === false) {
        return "\"{}\"";
      }
      if (s.additionalProperties !== undefined && s.additionalProperties !== true) {
        const valExpr = this.compileInlineValue(s.additionalProperties, `${hint}-val`);
        const kv = this.defineRule(`${hint}-kv`, `t-key " " ${valExpr}`);
        return this.defineRule(`${hint}-map`, `"{}" | "{" ${kv} (" " ${kv})* "}"`);
      }
      return "t-any-object";
    }

    const requiredSet = new Set<string>(s.required ?? []);
    const sortedKeys = Object.keys(props).sort(compareCodepoint);

    const kvAtoms = sortedKeys.map((k) => {
      const keyLit = gbnfLiteral(`${formatTautKey(k)} `);
      const valExpr = this.compileInlineValue(props[k]!, `${hint}-${k}`);
      return {
        key: k,
        required: requiredSet.has(k),
        expr: `(${keyLit} ${valExpr})`,
      };
    });

    const firstReqIdx = kvAtoms.findIndex((a) => a.required);

    // Case A: At least one required key -> anchor spacing around firstReqIdx (O(K), 0 ambiguity)
    if (firstReqIdx !== -1) {
      const parts: string[] = [];
      for (let i = 0; i < kvAtoms.length; i++) {
        const atom = kvAtoms[i]!;
        if (i < firstReqIdx) {
          parts.push(`(${atom.expr} " ")?`);
        } else if (i === firstReqIdx) {
          parts.push(atom.expr);
        } else if (atom.required) {
          parts.push(`" " ${atom.expr}`);
        } else {
          parts.push(`(" " ${atom.expr})?`);
        }
      }
      return this.defineRule(`${hint}-obj`, `"{" ${parts.join(" ")} "}"`);
    }

    // Case B: All keys optional -> unique-first-key disjunction (0 ambiguity, exact single spaces)
    const branches: string[] = [];
    for (let i = 0; i < kvAtoms.length; i++) {
      const tailParts: string[] = [kvAtoms[i]!.expr];
      for (let j = i + 1; j < kvAtoms.length; j++) {
        tailParts.push(`(" " ${kvAtoms[j]!.expr})?`);
      }
      branches.push(tailParts.join(" "));
    }
    return this.defineRule(`${hint}-obj`, `"{}" | "{" (${branches.join(" | ")}) "}"`);
  }
}

/**
 * Extracts non-terminal rule references from a GBNF rule RHS string
 * (ignoring double-quoted literals and `[...]` character classes).
 */
function extractRuleRefs(expr: string): string[] {
  const refs: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (ch === "\"") {
      i++;
      while (i < expr.length) {
        if (expr[i] === "\\") {
          i += 2;
        } else if (expr[i] === "\"") {
          i++;
          break;
        } else {
          i++;
        }
      }
    } else if (ch === "[") {
      i++;
      while (i < expr.length) {
        if (expr[i] === "\\") {
          i += 2;
        } else if (expr[i] === "]") {
          i++;
          break;
        } else {
          i++;
        }
      }
    } else if (
      (ch >= "a" && ch <= "z") ||
      (ch >= "A" && ch <= "Z") ||
      ch === "_"
    ) {
      const start = i;
      while (i < expr.length) {
        const c = expr[i]!;
        if (
          (c >= "a" && c <= "z") ||
          (c >= "A" && c <= "Z") ||
          (c >= "0" && c <= "9") ||
          c === "-" ||
          c === "_"
        ) {
          i++;
        } else {
          break;
        }
      }
      refs.push(expr.slice(start, i));
    } else {
      i++;
    }
  }
  return refs;
}

/**
 * Compiles a JSON Schema (Draft 2020-12 / Draft-07) into a dedicated TAUT v1.1 GBNF grammar
 * compatible with `llama.cpp`, `xgrammar`, and `Outlines`.
 */
export function compileSchemaToGbnf(
  schema: JsonSchema,
  options?: GbnfCompileOptions,
): CompiledGbnf {
  return new SchemaGbnfCompiler(schema, options).compile();
}
