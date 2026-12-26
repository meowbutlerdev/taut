package taut_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"

	taut "github.com/meowbutlerdev/taut/packages/go"
)

type fixtureFile struct {
	name  string
	cases []map[string]any
}

func loadFixtureFiles(t *testing.T, subdir string) []fixtureFile {
	t.Helper()
	dir := filepath.Join("..", "..", "spec", "conformance", subdir)
	if _, err := os.Stat(dir); os.IsNotExist(err) {
		t.Skipf("skipping monorepo conformance fixtures (%s not present)", dir)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("failed to read %s: %v", dir, err)
	}
	var names []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)

	files := make([]fixtureFile, 0, len(names))
	for _, name := range names {
		raw, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatalf("failed to read %s: %v", name, err)
		}
		var doc struct {
			Cases []map[string]any `json:"cases"`
		}
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatalf("failed to parse %s: %v", name, err)
		}
		files = append(files, fixtureFile{name: name, cases: doc.Cases})
	}
	return files
}

func metaToMap(m taut.Meta) map[string]any {
	out := map[string]any{}
	if m.V != nil {
		out["v"] = *m.V
	}
	if m.Mode != "" {
		out["mode"] = m.Mode
	}
	if len(m.Count) > 0 {
		cm := map[string]any{}
		for k, v := range m.Count {
			cm[k] = v
		}
		out["count"] = cm
	}
	if m.Schema != "" {
		out["schema"] = m.Schema
	}
	if m.Src != "" {
		out["src"] = m.Src
	}
	for k, v := range m.Extra {
		out[k] = v
	}
	return out
}

func convertExpectedBlobs(val any) any {
	switch x := val.(type) {
	case []any:
		out := make([]any, len(x))
		for i, el := range x {
			out[i] = convertExpectedBlobs(el)
		}
		return out
	case map[string]any:
		if k, ok := x["kind"].(string); ok && k == "blob_ref" {
			scheme, _ := x["scheme"].(string)
			id, _ := x["id"].(string)
			params := map[string]string{}
			if pm, ok := x["params"].(map[string]any); ok {
				for pk, pv := range pm {
					if ps, ok := pv.(string); ok {
						params[pk] = ps
					}
				}
			}
			return taut.BlobRef{Scheme: scheme, ID: id, Params: params}
		}
		out := make(map[string]any, len(x))
		for k, v := range x {
			out[k] = convertExpectedBlobs(v)
		}
		return out
	default:
		return val
	}
}

func TestConformanceValidSuite(t *testing.T) {
	count := 0
	for _, f := range loadFixtureFiles(t, "valid") {
		for _, c := range f.cases {
			id := c["id"].(string)
			input := c["input"].(string)
			expected := c["expected"]

			actual, err := taut.ParseCore(input)
			if err != nil {
				t.Fatalf("[%s/%s] ParseCore failed: %v", f.name, id, err)
			}
			if !reflect.DeepEqual(actual, expected) {
				t.Fatalf("[%s/%s] mismatch\nactual:   %#v\nexpected: %#v", f.name, id, actual, expected)
			}
			count++
		}
	}
	if count < 40 {
		t.Fatalf("Expected at least 40 valid cases, got %d", count)
	}
}

func TestConformanceInvalidSuite(t *testing.T) {
	count := 0
	for _, f := range loadFixtureFiles(t, "invalid") {
		for _, c := range f.cases {
			id := c["id"].(string)
			input := c["input"].(string)

			val, err := taut.ParseCore(input)
			if err == nil {
				t.Fatalf("[%s/%s] expected error, got %#v", f.name, id, val)
			}
			count++
		}
	}
	if count < 20 {
		t.Fatalf("Expected at least 20 invalid cases, got %d", count)
	}
}

func TestConformanceRoundtripSuite(t *testing.T) {
	count := 0
	opts := taut.DefaultStringifyOptions()
	for _, f := range loadFixtureFiles(t, "roundtrip") {
		for _, c := range f.cases {
			id := c["id"].(string)
			jsonVal := c["json"]

			serialized, err := taut.Stringify(jsonVal, opts)
			if err != nil {
				t.Fatalf("[%s/%s] Stringify failed: %v", f.name, id, err)
			}

			if canonical, ok := c["canonical"].(string); ok {
				if serialized != canonical {
					t.Fatalf("[%s/%s] canonical mismatch\nactual:\n%s\nexpected:\n%s", f.name, id, serialized, canonical)
				}
			}

			if expectIntern, ok := c["expectInterning"].(bool); ok && expectIntern {
				if strs, ok := c["internedStrings"].([]any); ok {
					for _, sv := range strs {
						s := sv.(string)
						h := taut.FNV1a64Base36(s)[1:5]
						needle := fmt.Sprintf("$%s %s\n", h, taut.QuoteJSONString(s))
						if !strings.Contains(serialized, needle) {
							t.Fatalf("[%s/%s] missing expected dict entry %q", f.name, id, needle)
						}
					}
				}
			}

			reparsed, err := taut.ParseCore(serialized)
			if err != nil {
				t.Fatalf("[%s/%s] reparse failed: %v", f.name, id, err)
			}
			if !reflect.DeepEqual(reparsed, jsonVal) {
				t.Fatalf("[%s/%s] roundtrip mismatch\nactual:   %#v\nexpected: %#v", f.name, id, reparsed, jsonVal)
			}

			reserialized, err := taut.Stringify(reparsed, opts)
			if err != nil {
				t.Fatalf("[%s/%s] reserialize failed: %v", f.name, id, err)
			}
			if reserialized != serialized {
				t.Fatalf("[%s/%s] idempotence mismatch", f.name, id)
			}

			if nonCanon, ok1 := c["nonCanonicalInput"].(string); ok1 {
				if canonical, ok2 := c["canonical"].(string); ok2 {
					formatted, err := taut.Format(nonCanon, opts)
					if err != nil {
						t.Fatalf("[%s/%s] Format failed: %v", f.name, id, err)
					}
					if formatted != canonical {
						t.Fatalf("[%s/%s] Format mismatch", f.name, id)
					}
				}
			}
			count++
		}
	}
	if count < 25 {
		t.Fatalf("Expected at least 25 roundtrip cases, got %d", count)
	}
}

func TestConformanceTruncationSuite(t *testing.T) {
	count := 0
	for _, f := range loadFixtureFiles(t, "truncation") {
		for _, c := range f.cases {
			id := c["id"].(string)
			input := c["input"].(string)
			exp := c["expected"].(map[string]any)

			res := taut.Recover(input, nil)
			expectError := exp["expectError"].(bool)
			if expectError {
				if res.Error == nil {
					t.Fatalf("[%s/%s] expected error in recovery, got %#v", f.name, id, res)
				}
				if res.Truncated {
					t.Fatalf("[%s/%s] expected truncated=false on error", f.name, id)
				}
			} else {
				if res.Error != nil {
					t.Fatalf("[%s/%s] unexpected error: %v", f.name, id, res.Error)
				}
				expTrunc := exp["truncated"].(bool)
				if res.Truncated != expTrunc {
					t.Fatalf("[%s/%s] truncated mismatch: got %v want %v", f.name, id, res.Truncated, expTrunc)
				}
				expSec, hasExpSec := exp["activeSection"].(string)
				if hasExpSec {
					if res.ActiveSection == nil || *res.ActiveSection != expSec {
						t.Fatalf("[%s/%s] activeSection mismatch: got %v want %q", f.name, id, res.ActiveSection, expSec)
					}
				} else if res.ActiveSection != nil {
					t.Fatalf("[%s/%s] activeSection mismatch: got %q want nil", f.name, id, *res.ActiveSection)
				}

				expVal := exp["value"]
				if expVal == nil {
					if res.Value != nil {
						t.Fatalf("[%s/%s] expected nil value, got %#v", f.name, id, res.Value)
					}
				} else if !reflect.DeepEqual(res.Value, expVal) {
					t.Fatalf("[%s/%s] recovered value mismatch\nactual:   %#v\nexpected: %#v", f.name, id, res.Value, expVal)
				}
			}
			count++
		}
	}
	if count < 7 {
		t.Fatalf("Expected at least 7 truncation cases, got %d", count)
	}
}

func TestConformanceLayer2Suite(t *testing.T) {
	count := 0
	for _, f := range loadFixtureFiles(t, "layer2") {
		for _, c := range f.cases {
			id := c["id"].(string)
			kind := c["kind"].(string)

			switch kind {
			case "envelope":
				input := c["input"].(string)
				res, err := taut.Parse(input, &taut.ParseOptions{CoreOnly: false})
				if err != nil {
					t.Fatalf("[%s/%s] Parse failed: %v", f.name, id, err)
				}
				if res.Truncated != c["expectedTruncated"].(bool) {
					t.Fatalf("[%s/%s] truncated mismatch", f.name, id)
				}
				if !reflect.DeepEqual(metaToMap(res.Meta), c["expectedMeta"]) {
					t.Fatalf("[%s/%s] meta mismatch\nactual:   %#v\nexpected: %#v", f.name, id, metaToMap(res.Meta), c["expectedMeta"])
				}
				if !reflect.DeepEqual(res.Data, c["expectedData"]) {
					t.Fatalf("[%s/%s] data mismatch\nactual:   %#v\nexpected: %#v", f.name, id, res.Data, c["expectedData"])
				}
			case "patch":
				base := c["base"]
				patchStr := c["patch"].(string)
				expected := c["expected"]
				patched, err := taut.ApplyPatch(base, patchStr)
				if err != nil {
					t.Fatalf("[%s/%s] ApplyPatch failed: %v", f.name, id, err)
				}
				if !reflect.DeepEqual(patched, expected) {
					t.Fatalf("[%s/%s] patch mismatch\nactual:   %#v\nexpected: %#v", f.name, id, patched, expected)
				}
			case "blob":
				input := c["input"].(string)
				expected := convertExpectedBlobs(c["expectedData"])
				res, err := taut.Parse(input, &taut.ParseOptions{CoreOnly: false})
				if err != nil {
					t.Fatalf("[%s/%s] blob Parse failed: %v", f.name, id, err)
				}
				if !reflect.DeepEqual(res.Data, expected) {
					t.Fatalf("[%s/%s] blob data mismatch\nactual:   %#v\nexpected: %#v", f.name, id, res.Data, expected)
				}
				if _, err := taut.ParseCore(input); err == nil {
					t.Fatalf("[%s/%s] blob must fail in core_only mode", f.name, id)
				}
			default:
				t.Fatalf("unknown layer2 kind: %s", kind)
			}
			count++
		}
	}
	if count < 4 {
		t.Fatalf("Expected at least 4 layer2 cases, got %d", count)
	}
}

func TestStreamingParserEmitsRowsIncrementally(t *testing.T) {
	doc := "@users[id!:i name:s]\n1 Alice\n2 Bob\n3 Carol\n@.\n"
	stream := taut.NewStreamParser(nil, true)
	var emitted []taut.StreamRecord
	for i := 0; i < len(doc); i += 7 {
		end := i + 7
		if end > len(doc) {
			end = len(doc)
		}
		emitted = append(emitted, stream.Push(doc[i:end])...)
	}
	finalRes := stream.Finish()
	if finalRes.Truncated {
		t.Fatalf("expected non-truncated final result")
	}
	if !stream.IsComplete() {
		t.Fatalf("expected stream.IsComplete() == true")
	}
	if len(emitted) != 3 {
		t.Fatalf("expected 3 emitted rows, got %d", len(emitted))
	}
	if emitted[0].Kind != taut.StreamRecordRow {
		t.Fatalf("expected StreamRecordRow, got %v", emitted[0].Kind)
	}
	if emitted[0].Section == nil || *emitted[0].Section != "users" {
		t.Fatalf("expected section 'users', got %v", emitted[0].Section)
	}
}

func TestJSONBridgeAndDeterministicFuzzRoundtrip(t *testing.T) {
	rawJSON := `{"users":[{"id":1,"name":"Alice","active":true},{"id":2,"name":"Bob","active":false}]}`
	tautStr, err := taut.FromJSON(rawJSON, nil)
	if err != nil {
		t.Fatalf("FromJSON failed: %v", err)
	}
	backJSON, err := taut.ToJSON(tautStr)
	if err != nil {
		t.Fatalf("ToJSON failed: %v", err)
	}
	var orig, round any
	_ = json.Unmarshal([]byte(rawJSON), &orig)
	_ = json.Unmarshal([]byte(backJSON), &round)
	if !reflect.DeepEqual(orig, round) {
		t.Fatalf("JSON bridge roundtrip mismatch\norig:  %#v\nround: %#v", orig, round)
	}

	var seed uint64 = 0x9e3779b97f4a7c15
	nextU64 := func() uint64 {
		seed ^= seed << 13
		seed ^= seed >> 7
		seed ^= seed << 17
		return seed
	}

	opts := taut.DefaultStringifyOptions()
	for i := 0; i < 1500; i++ {
		rowsN := int(nextU64() % 6)
		rows := make([]any, 0, rowsN)
		for r := 0; r < rowsN; r++ {
			row := map[string]any{
				"id": float64(r + 1),
			}
			if nextU64()%3 != 0 {
				var s string
				switch nextU64() % 5 {
				case 0:
					s = "true"
				case 1:
					s = "0123"
				case 2:
					s = "line1\nline2"
				case 3:
					s = "shared/engineering/platform/service/endpoint"
				default:
					s = fmt.Sprintf("user_%d_%d", i, r)
				}
				row["label"] = s
			}
			if nextU64()%2 == 0 {
				row["flag"] = nextU64()%2 == 0
			} else {
				row["flag"] = nil
			}
			rows = append(rows, row)
		}
		val := map[string]any{
			"items": rows,
			"count": float64(i),
		}

		serialized, err := taut.Stringify(val, opts)
		if err != nil {
			t.Fatalf("fuzz %d Stringify failed: %v", i, err)
		}
		reparsed, err := taut.ParseCore(serialized)
		if err != nil {
			t.Fatalf("fuzz %d ParseCore failed: %v\ninput:\n%s", i, err, serialized)
		}
		if !reflect.DeepEqual(reparsed, val) {
			t.Fatalf("fuzz %d roundtrip mismatch\nactual:   %#v\nexpected: %#v", i, reparsed, val)
		}
	}
}

func TestMaxNestingDepthRejected(t *testing.T) {
	cases := []struct {
		name  string
		input string
	}{
		{"nested arrays", "@= " + strings.Repeat("[", 2000) + strings.Repeat("]", 2000)},
		{"nested objects", "@= " + strings.Repeat("{a ", 2000) + "1" + strings.Repeat("}", 2000)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := taut.ParseCore(tc.input)
			if err == nil {
				t.Fatalf("expected MAX_DEPTH_EXCEEDED error, got nil")
			}
			var te *taut.Error
			if !errors.As(err, &te) {
				t.Fatalf("expected *taut.Error, got %T: %v", err, err)
			}
			if te.Code != taut.ErrMaxDepthExceeded {
				t.Fatalf("expected code %q, got %q", taut.ErrMaxDepthExceeded, te.Code)
			}
		})
	}
}
