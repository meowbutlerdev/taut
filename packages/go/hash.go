package taut

import "sort"

const (
	fnvOffsetBasis uint64 = 0xcbf29ce484222325
	fnvPrime       uint64 = 0x100000001b3
	base36Chars           = "0123456789abcdefghijklmnopqrstuvwxyz"
)

// FNV1a64Base36 computes the deterministic 13-character zero-padded lowercase Base36
// representation of FNV-1a 64-bit over the UTF-8 bytes of input.
func FNV1a64Base36(input string) string {
	hash := fnvOffsetBasis
	for i := 0; i < len(input); i++ {
		hash ^= uint64(input[i])
		hash *= fnvPrime
	}

	var buf [13]byte
	for i := 0; i < 13; i++ {
		buf[i] = '0'
	}
	n := hash
	for i := 12; i >= 0; i-- {
		buf[i] = base36Chars[n%36]
		n /= 36
		if n == 0 {
			break
		}
	}
	return string(buf[:])
}

type dictEntry struct {
	id  string
	val string
}

// buildInternDictionary deterministically assigns collision-free hash IDs
// ([1:5], extending up to [1:13] on collision) for a set of interned strings.
func buildInternDictionary(strings []string) (map[string]string, []dictEntry) {
	if len(strings) == 0 {
		return map[string]string{}, nil
	}

	fullHashes := make(map[string]string, len(strings))
	assigned := make(map[string]int, len(strings))
	for _, s := range strings {
		fullHashes[s] = FNV1a64Base36(s)
		assigned[s] = 4
	}

	for {
		hasCollision := false
		buckets := make(map[string][]string, len(strings))
		for _, s := range strings {
			l := assigned[s]
			id := fullHashes[s][1 : 1+l]
			buckets[id] = append(buckets[id], s)
		}

		for _, group := range buckets {
			if len(group) > 1 {
				extendedAny := false
				for _, s := range group {
					if assigned[s] < 12 {
						assigned[s]++
						extendedAny = true
					}
				}
				if extendedAny {
					hasCollision = true
				}
			}
		}

		if !hasCollision {
			break
		}
	}

	stringToID := make(map[string]string, len(strings))
	entries := make([]dictEntry, 0, len(strings))
	for _, s := range strings {
		l := assigned[s]
		id := fullHashes[s][1 : 1+l]
		stringToID[s] = id
		entries = append(entries, dictEntry{id: id, val: s})
	}

	sort.Slice(entries, func(i, j int) bool {
		return entries[i].id < entries[j].id
	})
	return stringToID, entries
}
