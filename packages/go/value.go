package taut

import (
	"fmt"
	"math"
)

// BlobRef represents a Layer 2 external blob reference (`&scheme:id;k=v`).
type BlobRef struct {
	Scheme string            `json:"scheme"`
	ID     string            `json:"id"`
	Params map[string]string `json:"params,omitempty"`
}

// Meta holds Layer 2 `%` envelope metadata parsed from a TAUT document.
type Meta struct {
	V      *float64           `json:"v,omitempty"`
	Mode   string             `json:"mode,omitempty"`
	Count  map[string]float64 `json:"count,omitempty"`
	Schema string             `json:"schema,omitempty"`
	Src    string             `json:"src,omitempty"`
	Extra  map[string]any     `json:"extra,omitempty"`
}

// TypeCode represents a TAUT table column type hint (`:i`, `:n`, `:s`, `:b`, `:a`, `:o`).
type TypeCode string

const (
	TypeInt    TypeCode = "i"
	TypeNumber TypeCode = "n"
	TypeString TypeCode = "s"
	TypeBool   TypeCode = "b"
	TypeArray  TypeCode = "a"
	TypeObject TypeCode = "o"
)

// ColumnDef describes a single column in a TAUT table header.
type ColumnDef struct {
	Name         string
	IsPrimaryKey bool
	TypeCode     TypeCode
	Nullable     bool
}

// ParseOptions configures TAUT parsing behavior.
type ParseOptions struct {
	// CoreOnly rejects Layer 2 features (`%` envelope, `%mode patch`, `&blob`).
	CoreOnly bool
}

// StringifyOptions configures TAUT canonical serialization.
type StringifyOptions struct {
	// Intern enables FNV-1a `$hash` value interning. Default is true when using DefaultStringifyOptions.
	Intern bool
	// Meta optionally prepends Layer 2 `%` envelope directives.
	Meta *Meta
}

// DefaultStringifyOptions returns the canonical default options (Intern: true).
func DefaultStringifyOptions() *StringifyOptions {
	return &StringifyOptions{Intern: true}
}

// ParseResult is returned by Parse().
type ParseResult struct {
	Data      any
	Meta      Meta
	Truncated bool
	Warnings  []string
}

// RecoveryResult is returned by ParseWithRecovery() and Recover().
type RecoveryResult struct {
	Value         any
	Meta          Meta
	Truncated     bool
	TruncatedAt   *int
	ActiveSection *string
	Error         *Error
}

// StreamRecordKind identifies the kind of record emitted by StreamParser.
type StreamRecordKind string

const (
	StreamRecordSection StreamRecordKind = "section"
	StreamRecordKV      StreamRecordKind = "kv"
	StreamRecordRow     StreamRecordKind = "row"
)

// StreamRecord represents an incrementally parsed record from StreamParser.
type StreamRecord struct {
	Kind    StreamRecordKind
	Section *string
	Key     *string
	Value   any
}

// normalizeNumber converts -0.0 to 0.0 per TAUT Spec v1.1.
func normalizeNumber(n float64) float64 {
	if n == 0 {
		return 0
	}
	return n
}

// toFloat64 converts Go integer/float types to float64 for canonical JSON-model parity.
func toFloat64(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return normalizeNumber(n), true
	case float32:
		return normalizeNumber(float64(n)), true
	case int:
		return float64(n), true
	case int8:
		return float64(n), true
	case int16:
		return float64(n), true
	case int32:
		return float64(n), true
	case int64:
		return float64(n), true
	case uint:
		return float64(n), true
	case uint8:
		return float64(n), true
	case uint16:
		return float64(n), true
	case uint32:
		return float64(n), true
	case uint64:
		return float64(n), true
	default:
		return 0, false
	}
}

func isFiniteFloat(n float64) bool {
	return !math.IsNaN(n) && !math.IsInf(n, 0)
}

func deepCloneValue(v any) any {
	switch x := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, val := range x {
			out[k] = deepCloneValue(val)
		}
		return out
	case []any:
		out := make([]any, len(x))
		for i, el := range x {
			out[i] = deepCloneValue(el)
		}
		return out
	case BlobRef:
		params := make(map[string]string, len(x.Params))
		for k, val := range x.Params {
			params[k] = val
		}
		return BlobRef{Scheme: x.Scheme, ID: x.ID, Params: params}
	case *BlobRef:
		if x == nil {
			return nil
		}
		params := make(map[string]string, len(x.Params))
		for k, val := range x.Params {
			params[k] = val
		}
		return BlobRef{Scheme: x.Scheme, ID: x.ID, Params: params}
	default:
		return v
	}
}

// valuesEqual compares two TAUT values with canonical numeric normalization.
func valuesEqual(a, b any) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	if fa, okA := toFloat64(a); okA {
		if fb, okB := toFloat64(b); okB {
			return fa == fb
		}
		return false
	}
	switch va := a.(type) {
	case bool:
		vb, ok := b.(bool)
		return ok && va == vb
	case string:
		vb, ok := b.(string)
		return ok && va == vb
	case BlobRef:
		vb, ok := b.(BlobRef)
		if !ok || va.Scheme != vb.Scheme || va.ID != vb.ID || len(va.Params) != len(vb.Params) {
			return false
		}
		for k, v := range va.Params {
			if vb.Params[k] != v {
				return false
			}
		}
		return true
	case []any:
		vb, ok := b.([]any)
		if !ok || len(va) != len(vb) {
			return false
		}
		for i := range va {
			if !valuesEqual(va[i], vb[i]) {
				return false
			}
		}
		return true
	case map[string]any:
		vb, ok := b.(map[string]any)
		if !ok || len(va) != len(vb) {
			return false
		}
		for k, valA := range va {
			valB, exists := vb[k]
			if !exists || !valuesEqual(valA, valB) {
				return false
			}
		}
		return true
	default:
		return fmt.Sprintf("%#v", a) == fmt.Sprintf("%#v", b)
	}
}
