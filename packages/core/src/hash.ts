const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

const utf8Encoder = new TextEncoder();

/**
 * Computes the deterministic 13-character zero-padded lowercase Base36
 * representation of FNV-1a 64-bit over the UTF-8 bytes of `input`.
 */
export function fnv1a64Base36(input: string): string {
  const bytes = utf8Encoder.encode(input);
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]!;
    hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & MASK_64;
  }
  return hash.toString(36).padStart(13, "0");
}

/**
 * Returns the UTF-8 byte length of a string.
 */
export function utf8ByteLength(input: string): number {
  return utf8Encoder.encode(input).length;
}

/**
 * Deterministically assigns collision-free hash IDs (`slice(1, 5)`, extending
 * to `slice(1, 6)` / `slice(1, 7)` on collision) for a set of interned strings.
 * Returns maps: `stringToId` and sorted `entries` (`[id, value][]`).
 */
export function buildInternDictionary(strings: readonly string[]): {
  readonly stringToId: Map<string, string>;
  readonly entries: Array<readonly [string, string]>;
} {
  if (strings.length === 0) {
    return { stringToId: new Map(), entries: [] };
  }

  const fullHashes = new Map<string, string>();
  for (const s of strings) {
    fullHashes.set(s, fnv1a64Base36(s));
  }

  const assigned = new Map<string, number>();
  for (const s of strings) {
    assigned.set(s, 4);
  }

  // Deterministically resolve any prefix collisions by extending colliding entries
  let hasCollision = true;
  while (hasCollision) {
    hasCollision = false;
    const buckets = new Map<string, string[]>();
    for (const s of strings) {
      const len = assigned.get(s)!;
      const full = fullHashes.get(s)!;
      const id = full.slice(1, 1 + len);
      const bucket = buckets.get(id);
      if (bucket !== undefined) {
        bucket.push(s);
      } else {
        buckets.set(id, [s]);
      }
    }

    for (const group of buckets.values()) {
      if (group.length > 1) {
        hasCollision = true;
        for (const s of group) {
          const cur = assigned.get(s)!;
          if (cur < 12) {
            assigned.set(s, cur + 1);
          } else {
            // Practically unreachable for 64-bit FNV-1a in a single document
            hasCollision = false;
          }
        }
      }
    }
  }

  const stringToId = new Map<string, string>();
  const entries: Array<readonly [string, string]> = [];
  for (const s of strings) {
    const len = assigned.get(s)!;
    const id = fullHashes.get(s)!.slice(1, 1 + len);
    stringToId.set(s, id);
    entries.push([id, s]);
  }

  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { stringToId, entries };
}
