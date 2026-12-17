use std::collections::{BTreeMap, HashMap};

const FNV_OFFSET_BASIS: u64 = 0xcbf29ce484222325;
const FNV_PRIME: u64 = 0x100000001b3;
const BASE36_CHARS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";

/// Computes the deterministic 13-character zero-padded lowercase Base36
/// representation of FNV-1a 64-bit over the UTF-8 bytes of `input`.
pub fn fnv1a64_base36(input: &str) -> String {
    let mut hash = FNV_OFFSET_BASIS;
    for &b in input.as_bytes() {
        hash ^= b as u64;
        hash = hash.wrapping_mul(FNV_PRIME);
    }

    let mut buf = [b'0'; 13];
    let mut n = hash;
    for i in (0..13).rev() {
        buf[i] = BASE36_CHARS[(n % 36) as usize];
        n /= 36;
        if n == 0 {
            break;
        }
    }
    String::from_utf8(buf.to_vec()).expect("base36 ASCII is valid UTF-8")
}

/// Returns the UTF-8 byte length of a string.
pub fn utf8_byte_length(input: &str) -> usize {
    input.len()
}

/// Deterministically assigns collision-free hash IDs (`[1..5]`, extending up to
/// `[1..13]` on collision) for a set of interned strings.
/// Returns `(string_to_id, sorted_entries)`.
pub fn build_intern_dictionary(
    strings: &[String],
) -> (HashMap<String, String>, Vec<(String, String)>) {
    if strings.is_empty() {
        return (HashMap::new(), Vec::new());
    }

    let mut full_hashes: HashMap<&str, String> = HashMap::with_capacity(strings.len());
    let mut assigned: HashMap<&str, usize> = HashMap::with_capacity(strings.len());

    for s in strings {
        full_hashes.insert(s.as_str(), fnv1a64_base36(s));
        assigned.insert(s.as_str(), 4);
    }

    loop {
        let mut has_collision = false;
        let mut buckets: BTreeMap<&str, Vec<&str>> = BTreeMap::new();

        for s in strings {
            let len = assigned[s.as_str()];
            let full = &full_hashes[s.as_str()];
            let id = &full[1..1 + len];
            buckets.entry(id).or_default().push(s.as_str());
        }

        for group in buckets.values() {
            if group.len() > 1 {
                let mut extended_any = false;
                for &s in group {
                    let cur = assigned.get_mut(s).expect("assigned entry");
                    if *cur < 12 {
                        *cur += 1;
                        extended_any = true;
                    }
                }
                if extended_any {
                    has_collision = true;
                }
            }
        }

        if !has_collision {
            break;
        }
    }

    let mut string_to_id = HashMap::with_capacity(strings.len());
    let mut entries = Vec::with_capacity(strings.len());

    for s in strings {
        let len = assigned[s.as_str()];
        let id = full_hashes[s.as_str()][1..1 + len].to_string();
        string_to_id.insert(s.clone(), id.clone());
        entries.push((id, s.clone()));
    }

    entries.sort_by(|a, b| a.0.cmp(&b.0));
    (string_to_id, entries)
}
