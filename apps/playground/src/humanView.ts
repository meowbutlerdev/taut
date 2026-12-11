import type { JsonObject, JsonPrimitive, JsonValue } from "@taut-format/core";

const OMIT_MARKER = Symbol("OMIT");

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPlainObject(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isScalar(v: unknown): v is JsonPrimitive {
  return (
    v === null ||
    typeof v === "boolean" ||
    typeof v === "number" ||
    typeof v === "string"
  );
}

function analyzeTable(arr: JsonValue[]): string[] | null {
  const len = arr.length;
  if (len < 2) return null;

  const unionKeys = new Set<string>();

  for (const el of arr) {
    if (!isPlainObject(el)) return null;
    const keys = Object.keys(el);
    if (keys.length === 0) return null;
    for (const k of keys) {
      if (!isScalar(el[k])) return null;
      unionKeys.add(k);
    }
  }

  if (unionKeys.size === 0) {
    return null;
  }

  return Array.from(unionKeys).sort(compareCodePoints);
}

function parseInlineInput(raw: string, allowOmit: boolean): JsonPrimitive | typeof OMIT_MARKER {
  const trimmed = raw.trim();
  if (allowOmit && (trimmed === "~" || trimmed === "")) {
    return OMIT_MARKER;
  }
  if (trimmed === "null") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (typeof parsed === "string") return parsed;
    } catch {
      // Fall through as plain string
    }
  }
  if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n === 0 ? 0 : n;
  }
  return raw;
}

function formatEditableSeed(val: JsonPrimitive, isAbsent: boolean): string {
  if (isAbsent) return "";
  if (val === null) return "null";
  if (typeof val === "string") {
    if (
      val === "true" ||
      val === "false" ||
      val === "null" ||
      val === "~" ||
      /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(val)
    ) {
      return JSON.stringify(val);
    }
    return val;
  }
  return String(val);
}

function renderScalarChip(
  val: JsonPrimitive | undefined,
  isAbsent: boolean,
  allowOmit: boolean,
  onCommit: (next: JsonPrimitive | typeof OMIT_MARKER) => void,
): HTMLElement {
  if (!isAbsent && typeof val === "boolean") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `hv-chip hv-bool ${val ? "hv-bool-true" : "hv-bool-false"}`;
    btn.textContent = val ? "true" : "false";
    btn.title = "Click to toggle boolean";
    btn.addEventListener("click", () => onCommit(!val));
    return btn;
  }

  const span = document.createElement("button");
  span.type = "button";

  if (isAbsent) {
    span.className = "hv-chip hv-absent";
    span.textContent = "—";
    span.title = "Absent key (~). Click to add value";
  } else if (val === null) {
    span.className = "hv-chip hv-null";
    span.textContent = "null";
    span.title = allowOmit ? "Click to edit (type ~ to omit)" : "Click to edit";
  } else if (typeof val === "number") {
    span.className = "hv-chip hv-number";
    span.textContent = String(val);
    span.title = allowOmit ? "Click to edit (type ~ to omit)" : "Click to edit";
  } else {
    span.className = "hv-chip hv-string";
    span.textContent = val === "" ? '""' : String(val);
    span.title = allowOmit ? "Click to edit (type ~ to omit)" : "Click to edit";
  }

  span.addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "hv-inline-input";
    input.value = formatEditableSeed(val ?? null, isAbsent);
    input.placeholder = allowOmit ? "value or ~" : "value";

    let done = false;
    const finish = (apply: boolean): void => {
      if (done) return;
      done = true;
      if (apply) {
        const parsed = parseInlineInput(input.value, allowOmit);
        if (isAbsent && parsed === OMIT_MARKER) {
          input.replaceWith(span);
          return;
        }
        onCommit(parsed);
      } else {
        input.replaceWith(span);
      }
    };

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));

    span.replaceWith(input);
    input.focus();
    input.select();
  });

  return span;
}

function renderNode(
  value: JsonValue,
  onReplace: (next: JsonValue) => void,
  onMutate: () => void,
  depth: number,
): HTMLElement {
  if (isScalar(value)) {
    return renderScalarChip(value, false, false, (next) => {
      if (next !== OMIT_MARKER) {
        onReplace(next);
      }
    });
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      const empty = document.createElement("span");
      empty.className = "hv-empty";
      empty.textContent = "empty list []";
      return empty;
    }

    const columns = analyzeTable(value);
    if (columns !== null) {
      const wrap = document.createElement("div");
      wrap.className = "hv-table-wrap";

      const table = document.createElement("table");
      table.className = "hv-table";

      const thead = document.createElement("thead");
      const headRow = document.createElement("tr");
      for (const col of columns) {
        const th = document.createElement("th");
        th.textContent = col;
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement("tbody");
      for (const row of value as JsonObject[]) {
        const tr = document.createElement("tr");
        for (const col of columns) {
          const td = document.createElement("td");
          const hasOwn = Object.prototype.hasOwnProperty.call(row, col);
          const cellVal = hasOwn ? (row[col] as JsonPrimitive) : undefined;
          const chip = renderScalarChip(cellVal, !hasOwn, true, (next) => {
            if (next === OMIT_MARKER) {
              delete row[col];
            } else {
              Object.defineProperty(row, col, {
                value: next,
                enumerable: true,
                writable: true,
                configurable: true,
              });
            }
            onMutate();
          });
          td.appendChild(chip);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      return wrap;
    }

    const list = document.createElement("div");
    list.className = "hv-list";
    value.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "hv-list-item";

      const badge = document.createElement("span");
      badge.className = "hv-index";
      badge.textContent = String(idx);
      row.appendChild(badge);

      const content = document.createElement("div");
      content.className = "hv-list-val";
      content.appendChild(
        renderNode(
          item,
          (next) => {
            value[idx] = next;
            onMutate();
          },
          onMutate,
          depth + 1,
        ),
      );
      row.appendChild(content);
      list.appendChild(row);
    });
    return list;
  }

  const keys = Object.keys(value).sort(compareCodePoints);
  if (keys.length === 0) {
    const empty = document.createElement("span");
    empty.className = "hv-empty";
    empty.textContent = "empty object {}";
    return empty;
  }

  const card = document.createElement("div");
  card.className = depth === 0 ? "hv-object hv-root-object" : "hv-object";

  for (const key of keys) {
    const propVal = value[key]!;
    const isNested = !isScalar(propVal);

    if (isNested) {
      const details = document.createElement("details");
      details.className = "hv-group";
      details.open = true;

      const summary = document.createElement("summary");
      summary.className = "hv-group-summary";

      const keyEl = document.createElement("span");
      keyEl.className = "hv-key";
      keyEl.textContent = key === "" ? '""' : key;
      summary.appendChild(keyEl);

      const meta = document.createElement("span");
      meta.className = "hv-meta";
      if (Array.isArray(propVal)) {
        const cols = analyzeTable(propVal);
        meta.textContent = cols
          ? `table · ${propVal.length} rows × ${cols.length} cols`
          : `list · ${propVal.length} items`;
      } else {
        meta.textContent = `object · ${Object.keys(propVal).length} keys`;
      }
      summary.appendChild(meta);
      details.appendChild(summary);

      const body = document.createElement("div");
      body.className = "hv-group-body";
      body.appendChild(
        renderNode(
          propVal,
          (next) => {
            Object.defineProperty(value, key, {
              value: next,
              enumerable: true,
              writable: true,
              configurable: true,
            });
            onMutate();
          },
          onMutate,
          depth + 1,
        ),
      );
      details.appendChild(body);
      card.appendChild(details);
    } else {
      const row = document.createElement("div");
      row.className = "hv-kv";

      const keyEl = document.createElement("span");
      keyEl.className = "hv-key";
      keyEl.textContent = key === "" ? '""' : key;
      row.appendChild(keyEl);

      const valWrap = document.createElement("div");
      valWrap.className = "hv-val";
      valWrap.appendChild(
        renderNode(
          propVal,
          (next) => {
            Object.defineProperty(value, key, {
              value: next,
              enumerable: true,
              writable: true,
              configurable: true,
            });
            onMutate();
          },
          onMutate,
          depth + 1,
        ),
      );
      row.appendChild(valWrap);
      card.appendChild(row);
    }
  }

  return card;
}

export function renderHumanView(
  container: HTMLElement,
  rootValue: JsonValue,
  onChange: (updated: JsonValue) => void,
): void {
  container.innerHTML = "";
  const cloned = structuredClone(rootValue);
  const tree = renderNode(
    cloned,
    (nextRoot) => onChange(nextRoot),
    () => onChange(cloned),
    0,
  );
  container.appendChild(tree);
}
