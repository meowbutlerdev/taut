package taut

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
)

const minInlineObjectPathLen = 16

func isReservedWord(s string) bool {
	return s == "true" || s == "false" || s == "null"
}

func isBareKey(s string) bool {
	if len(s) == 0 || !isIdentStart(s[0]) {
		return false
	}
	for i := 1; i < len(s); i++ {
		if !isKeyCont(s[i]) {
			return false
		}
	}
	return true
}

func isBareValue(s string) bool {
	if len(s) == 0 || !isIdentStart(s[0]) {
		return false
	}
	for i := 1; i < len(s); i++ {
		if !isValCont(s[i]) {
			return false
		}
	}
	return true
}

func canUseMultiline(s string) bool {
	if !strings.ContainsRune(s, '\n') {
		return false
	}
	for i := 0; i < len(s); i++ {
		b := s[i]
		if b == '\r' {
			return false
		}
		if b < 0x20 && b != '\n' && b != '\t' {
			return false
		}
	}
	return true
}

// QuoteJSONString encodes a string as a canonical RFC 8259 quoted string
// without HTML-escaping `<`, `>`, or `&`.
func QuoteJSONString(s string) string {
	var b strings.Builder
	b.Grow(len(s) + 2)
	b.WriteByte('"')
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch c {
		case '"':
			b.WriteString(`\"`)
		case '\\':
			b.WriteString(`\\`)
		case '\b':
			b.WriteString(`\b`)
		case '\f':
			b.WriteString(`\f`)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '\t':
			b.WriteString(`\t`)
		default:
			if c < 0x20 {
				fmt.Fprintf(&b, `\u%04x`, c)
			} else {
				b.WriteByte(c)
			}
		}
	}
	b.WriteByte('"')
	return b.String()
}

func formatKey(key string) string {
	if isBareKey(key) && !isReservedWord(key) {
		return key
	}
	return QuoteJSONString(key)
}

func formatJSNumber(n float64) (string, *Error) {
	if !isFiniteFloat(n) {
		return "", newError(ErrInvalidNumber, fmt.Sprintf("TAUT cannot serialize non-finite number: %v", n), 0, 1, 1)
	}
	n = normalizeNumber(n)
	if n == 0 {
		return "0", nil
	}
	abs := math.Abs(n)
	if abs >= 1e-6 && abs < 1e21 {
		return strconv.FormatFloat(n, 'f', -1, 64), nil
	}
	s := strconv.FormatFloat(n, 'e', -1, 64)
	// Normalize Go's e+07 / e-07 to JS e+7 / e-7
	if idx := strings.IndexByte(s, 'e'); idx >= 0 {
		mantissa := s[:idx]
		expSign := s[idx+1 : idx+2]
		expDigits := strings.TrimLeft(s[idx+2:], "0")
		if expDigits == "" {
			expDigits = "0"
		}
		return mantissa + "e" + expSign + expDigits, nil
	}
	return s, nil
}

func sortedMapKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func formatScalarValue(v any, dict map[string]string) (string, *Error) {
	if v == nil {
		return "null", nil
	}
	if n, ok := toFloat64(v); ok {
		return formatJSNumber(n)
	}
	switch x := v.(type) {
	case bool:
		if x {
			return "true", nil
		}
		return "false", nil
	case string:
		if alias, ok := dict[x]; ok {
			return "$" + alias, nil
		}
		if isBareValue(x) && !isReservedWord(x) {
			return x, nil
		}
		return QuoteJSONString(x), nil
	case BlobRef:
		var b strings.Builder
		b.WriteByte('&')
		b.WriteString(x.Scheme)
		b.WriteByte(':')
		b.WriteString(x.ID)
		if len(x.Params) > 0 {
			pkeys := make([]string, 0, len(x.Params))
			for k := range x.Params {
				pkeys = append(pkeys, k)
			}
			sort.Strings(pkeys)
			for _, k := range pkeys {
				b.WriteByte(';')
				b.WriteString(k)
				b.WriteByte('=')
				b.WriteString(x.Params[k])
			}
		}
		return b.String(), nil
	case *BlobRef:
		if x == nil {
			return "null", nil
		}
		return formatScalarValue(*x, dict)
	case []any:
		if len(x) == 0 {
			return "[]", nil
		}
		parts := make([]string, len(x))
		for i, el := range x {
			s, err := formatScalarValue(el, dict)
			if err != nil {
				return "", err
			}
			parts[i] = s
		}
		return "[" + strings.Join(parts, " ") + "]", nil
	case map[string]any:
		if len(x) == 0 {
			return "{}", nil
		}
		keys := sortedMapKeys(x)
		parts := make([]string, len(keys))
		for i, k := range keys {
			s, err := formatScalarValue(x[k], dict)
			if err != nil {
				return "", err
			}
			parts[i] = formatKey(k) + " " + s
		}
		return "{" + strings.Join(parts, " ") + "}", nil
	default:
		return "", newError(ErrUnexpectedToken, fmt.Sprintf("Unsupported Go value type %T for TAUT serialization", v), 0, 1, 1)
	}
}

func formatMultiline(s string) string {
	var b strings.Builder
	b.WriteString("|\n")
	for _, line := range strings.Split(s, "\n") {
		b.WriteByte('|')
		b.WriteString(line)
		b.WriteByte('\n')
	}
	return b.String()
}

func isPrimitive(v any) bool {
	switch v.(type) {
	case []any, map[string]any:
		return false
	default:
		return true
	}
}

func isCompactInlineValue(v any) bool {
	switch x := v.(type) {
	case string:
		return !canUseMultiline(x)
	case []any:
		for _, el := range x {
			if !isPrimitive(el) {
				return false
			}
			if s, ok := el.(string); ok && canUseMultiline(s) {
				return false
			}
		}
		return true
	case map[string]any:
		if len(x) > 4 {
			return false
		}
		for _, child := range x {
			if !isPrimitive(child) {
				return false
			}
			if s, ok := child.(string); ok && canUseMultiline(s) {
				return false
			}
		}
		return true
	default:
		return true
	}
}

func isObjectArray(arr []any) bool {
	if len(arr) == 0 {
		return false
	}
	for _, el := range arr {
		if _, ok := el.(map[string]any); !ok {
			return false
		}
	}
	return true
}

func isTableEligible(arr []any) bool {
	if len(arr) < 2 {
		return false
	}
	colCount := 0
	for _, el := range arr {
		m, ok := el.(map[string]any)
		if !ok || len(m) == 0 {
			return false
		}
		for _, val := range m {
			colCount++
			if !isCompactInlineValue(val) {
				return false
			}
		}
	}
	return colCount > 0
}

func collectStringFrequencies(v any, counts map[string]int) *Error {
	if n, ok := toFloat64(v); ok {
		if !isFiniteFloat(n) {
			return newError(ErrInvalidNumber, fmt.Sprintf("TAUT cannot serialize non-finite number: %v", n), 0, 1, 1)
		}
		return nil
	}
	switch x := v.(type) {
	case string:
		if !canUseMultiline(x) {
			counts[x]++
		}
	case []any:
		for _, el := range x {
			if err := collectStringFrequencies(el, counts); err != nil {
				return err
			}
		}
	case map[string]any:
		for _, val := range x {
			if err := collectStringFrequencies(val, counts); err != nil {
				return err
			}
		}
	}
	return nil
}

func selectInternedStrings(v any) (map[string]string, []dictEntry, *Error) {
	counts := make(map[string]int)
	if err := collectStringFrequencies(v, counts); err != nil {
		return nil, nil, err
	}
	var candidates []string
	for s, freq := range counts {
		if freq < 2 {
			continue
		}
		bytes := len(s)
		if (bytes-14)*freq > bytes+18 {
			candidates = append(candidates, s)
		}
	}
	s2id, entries := buildInternDictionary(candidates)
	return s2id, entries, nil
}

func emitEnvelope(meta *Meta, out *strings.Builder) *Error {
	if meta.V != nil {
		s, err := formatJSNumber(*meta.V)
		if err != nil {
			return err
		}
		out.WriteString("%v ")
		out.WriteString(s)
		out.WriteByte('\n')
	}
	if meta.Mode != "" {
		out.WriteString("%mode ")
		out.WriteString(meta.Mode)
		out.WriteByte('\n')
	}
	if len(meta.Count) > 0 {
		keys := make([]string, 0, len(meta.Count))
		for k := range meta.Count {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			s, err := formatJSNumber(meta.Count[k])
			if err != nil {
				return err
			}
			out.WriteString("%count ")
			out.WriteString(k)
			out.WriteByte('=')
			out.WriteString(s)
			out.WriteByte('\n')
		}
	}
	if meta.Schema != "" {
		out.WriteString("%schema ")
		out.WriteString(QuoteJSONString(meta.Schema))
		out.WriteByte('\n')
	}
	if meta.Src != "" {
		out.WriteString("%src ")
		out.WriteString(QuoteJSONString(meta.Src))
		out.WriteByte('\n')
	}
	return nil
}

func emitTable(headerPrefix string, rows []any, dict map[string]string, out *strings.Builder) *Error {
	colSet := make(map[string]bool)
	for _, r := range rows {
		m := r.(map[string]any)
		for k := range m {
			colSet[k] = true
		}
	}
	cols := make([]string, 0, len(colSet))
	for k := range colSet {
		cols = append(cols, k)
	}
	sort.Strings(cols)

	headerCols := make([]string, len(cols))
	for i, c := range cols {
		headerCols[i] = formatKey(c)
	}
	out.WriteString(headerPrefix)
	out.WriteByte('[')
	out.WriteString(strings.Join(headerCols, " "))
	out.WriteString("]\n")

	for _, r := range rows {
		m := r.(map[string]any)
		cells := make([]string, len(cols))
		for i, col := range cols {
			val, exists := m[col]
			if !exists {
				cells[i] = "~"
			} else {
				s, err := formatScalarValue(val, dict)
				if err != nil {
					return err
				}
				cells[i] = s
			}
		}
		out.WriteString(strings.Join(cells, " "))
		out.WriteByte('\n')
	}
	return nil
}

func shouldInlineCompactObject(val map[string]any, childPath string) bool {
	return len(childPath) >= minInlineObjectPathLen && len(val) > 0 && isCompactInlineValue(val)
}

func selectHybridTableColumns(arr []any, pathLen int) []string {
	if len(arr) < 2 {
		return nil
	}
	allKeysMap := make(map[string]bool)
	freq := make(map[string]int)
	allCompact := make(map[string]bool)

	for _, el := range arr {
		m, ok := el.(map[string]any)
		if !ok {
			return nil
		}
		for k, v := range m {
			allKeysMap[k] = true
			freq[k]++
			prev, seen := allCompact[k]
			if !seen {
				allCompact[k] = isCompactInlineValue(v)
			} else if prev {
				allCompact[k] = isCompactInlineValue(v)
			}
		}
	}

	minFreq := (len(arr) + 1) / 2
	var hoisted []string
	for k := range allKeysMap {
		if allCompact[k] && freq[k] >= minFreq {
			hoisted = append(hoisted, k)
		}
	}
	if len(hoisted) < 3 {
		return nil
	}
	sort.Strings(hoisted)

	colSet := make(map[string]bool, len(hoisted))
	for _, k := range hoisted {
		colSet[k] = true
	}

	savedChars := 0
	absentCount := 0
	resumeCount := 0

	for i, el := range arr {
		m := el.(map[string]any)
		for _, k := range hoisted {
			if _, exists := m[k]; exists {
				if i > 0 {
					savedChars += len(formatKey(k)) + 1
				}
			} else {
				absentCount++
			}
		}
		hasTail := false
		for k := range m {
			if !colSet[k] {
				hasTail = true
				break
			}
		}
		if hasTail && i+1 < len(arr) {
			resumeCount++
		}
	}

	overheadChars := resumeCount*(pathLen+5) + absentCount*2
	if savedChars <= overheadChars+16 {
		return nil
	}
	return hoisted
}

func emitHybridTable(headerPrefix, cursorPath string, rows []any, cols []string, dict map[string]string, out *strings.Builder) *Error {
	colSet := make(map[string]bool, len(cols))
	headerCols := make([]string, len(cols))
	for i, c := range cols {
		colSet[c] = true
		headerCols[i] = formatKey(c)
	}

	out.WriteString(headerPrefix)
	out.WriteByte('[')
	out.WriteString(strings.Join(headerCols, " "))
	out.WriteString("]\n")

	inTableMode := true

	for _, row := range rows {
		if !inTableMode {
			out.WriteString(headerPrefix)
			out.WriteString("[+]\n")
			inTableMode = true
		}
		m := row.(map[string]any)
		cells := make([]string, len(cols))
		for i, col := range cols {
			val, exists := m[col]
			if !exists {
				cells[i] = "~"
			} else {
				s, err := formatScalarValue(val, dict)
				if err != nil {
					return err
				}
				cells[i] = s
			}
		}
		out.WriteString(strings.Join(cells, " "))
		out.WriteByte('\n')

		var tailKeys []string
		for _, k := range sortedMapKeys(m) {
			if !colSet[k] {
				tailKeys = append(tailKeys, k)
			}
		}
		if len(tailKeys) == 0 {
			continue
		}

		var extraDirectKeys []string
		var sectionKeys []string

		for _, k := range tailKeys {
			val := m[k]
			childPath := cursorPath + "." + formatKey(k)
			if subObj, ok := val.(map[string]any); ok {
				if len(subObj) > 0 && !shouldInlineCompactObject(subObj, childPath) {
					sectionKeys = append(sectionKeys, k)
					continue
				}
			} else if subArr, ok := val.([]any); ok {
				if isObjectArray(subArr) {
					sectionKeys = append(sectionKeys, k)
					continue
				}
			}
			extraDirectKeys = append(extraDirectKeys, k)
		}

		if len(extraDirectKeys) > 0 {
			out.WriteString(headerPrefix)
			out.WriteString("[.]\n")
			for _, k := range extraDirectKeys {
				if err := emitKVLine(k, m[k], dict, out); err != nil {
					return err
				}
			}
			inTableMode = false
		}

		if len(sectionKeys) > 0 {
			for _, k := range sectionKeys {
				childPath := cursorPath + "." + formatKey(k)
				if err := emitSectionValue(m[k], childPath, dict, out); err != nil {
					return err
				}
			}
			inTableMode = false
		}
	}
	return nil
}

func emitKVLine(k string, val any, dict map[string]string, out *strings.Builder) *Error {
	out.WriteString(formatKey(k))
	out.WriteByte(' ')
	if s, ok := val.(string); ok && canUseMultiline(s) {
		out.WriteString(formatMultiline(s))
		return nil
	}
	sv, err := formatScalarValue(val, dict)
	if err != nil {
		return err
	}
	out.WriteString(sv)
	out.WriteByte('\n')
	return nil
}

func emitSectionValue(val any, childPath string, dict map[string]string, out *strings.Builder) *Error {
	if subObj, ok := val.(map[string]any); ok {
		return emitObjectBody(subObj, childPath, dict, out)
	}
	if subArr, ok := val.([]any); ok {
		if isTableEligible(subArr) {
			return emitTable("@"+childPath, subArr, dict, out)
		}
		if isObjectArray(subArr) {
			if cols := selectHybridTableColumns(subArr, len(childPath)); cols != nil {
				return emitHybridTable("@"+childPath, childPath+"[]", subArr, cols, dict, out)
			}
			for _, subElem := range subArr {
				out.WriteByte('@')
				out.WriteString(childPath)
				out.WriteString("[]\n")
				if err := emitCursorElement(subElem.(map[string]any), childPath+"[]", dict, out); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func emitObjectBody(obj map[string]any, pathPrefix string, dict map[string]string, out *strings.Builder) *Error {
	keys := sortedMapKeys(obj)
	var directKeys []string
	var sectionKeys []string
	var inlinableCompactKeys []string

	for _, k := range keys {
		val := obj[k]
		seg := formatKey(k)
		childPath := seg
		if pathPrefix != "" {
			childPath = pathPrefix + "." + seg
		}
		if subObj, ok := val.(map[string]any); ok {
			if len(subObj) > 0 {
				if shouldInlineCompactObject(subObj, childPath) {
					inlinableCompactKeys = append(inlinableCompactKeys, k)
				} else {
					sectionKeys = append(sectionKeys, k)
				}
				continue
			}
		} else if subArr, ok := val.([]any); ok {
			if isObjectArray(subArr) {
				sectionKeys = append(sectionKeys, k)
				continue
			}
		}
		directKeys = append(directKeys, k)
	}

	canInlineChildren := pathPrefix == "" || len(directKeys) > 0 || len(inlinableCompactKeys) >= 2
	if canInlineChildren {
		if len(inlinableCompactKeys) > 0 {
			directKeys = append(directKeys, inlinableCompactKeys...)
			sort.Strings(directKeys)
		}
	} else if len(inlinableCompactKeys) > 0 {
		sectionKeys = append(sectionKeys, inlinableCompactKeys...)
		sort.Strings(sectionKeys)
	}

	if pathPrefix != "" && len(directKeys) > 0 {
		out.WriteByte('@')
		out.WriteString(pathPrefix)
		out.WriteByte('\n')
	}

	for _, k := range directKeys {
		if err := emitKVLine(k, obj[k], dict, out); err != nil {
			return err
		}
	}

	for _, k := range sectionKeys {
		seg := formatKey(k)
		childPath := seg
		if pathPrefix != "" {
			childPath = pathPrefix + "." + seg
		}
		if err := emitSectionValue(obj[k], childPath, dict, out); err != nil {
			return err
		}
	}
	return nil
}

func emitCursorElement(elem map[string]any, cursorPath string, dict map[string]string, out *strings.Builder) *Error {
	keys := sortedMapKeys(elem)
	var directKeys []string
	var sectionKeys []string

	for _, k := range keys {
		val := elem[k]
		childPath := cursorPath + "." + formatKey(k)
		if subObj, ok := val.(map[string]any); ok {
			if len(subObj) > 0 && !shouldInlineCompactObject(subObj, childPath) {
				sectionKeys = append(sectionKeys, k)
				continue
			}
		} else if subArr, ok := val.([]any); ok {
			if isObjectArray(subArr) {
				sectionKeys = append(sectionKeys, k)
				continue
			}
		}
		directKeys = append(directKeys, k)
	}

	for _, k := range directKeys {
		if err := emitKVLine(k, elem[k], dict, out); err != nil {
			return err
		}
	}
	for _, k := range sectionKeys {
		childPath := cursorPath + "." + formatKey(k)
		if err := emitSectionValue(elem[k], childPath, dict, out); err != nil {
			return err
		}
	}
	return nil
}

// Stringify serializes any JSON-compatible Go value into deterministic TAUT Canonical Form.
func Stringify(value any, opts *StringifyOptions) (string, error) {
	if opts == nil {
		opts = DefaultStringifyOptions()
	}

	var stringToID map[string]string
	var entries []dictEntry
	if opts.Intern {
		var err *Error
		stringToID, entries, err = selectInternedStrings(value)
		if err != nil {
			return "", err
		}
	} else {
		stringToID = map[string]string{}
	}

	var out strings.Builder

	if opts.Meta != nil {
		if err := emitEnvelope(opts.Meta, &out); err != nil {
			return "", err
		}
	}

	for _, e := range entries {
		out.WriteByte('$')
		out.WriteString(e.id)
		out.WriteByte(' ')
		out.WriteString(QuoteJSONString(e.val))
		out.WriteByte('\n')
	}

	switch x := value.(type) {
	case map[string]any:
		if len(x) == 0 {
			out.WriteString("@= {}\n")
		} else {
			if err := emitObjectBody(x, "", stringToID, &out); err != nil {
				return "", err
			}
		}
	case []any:
		if len(x) == 0 {
			out.WriteString("@= []\n")
		} else if isTableEligible(x) {
			if err := emitTable("@", x, stringToID, &out); err != nil {
				return "", err
			}
		} else if isObjectArray(x) {
			if cols := selectHybridTableColumns(x, 0); cols != nil {
				if err := emitHybridTable("@", "[]", x, cols, stringToID, &out); err != nil {
					return "", err
				}
			} else {
				for _, elem := range x {
					out.WriteString("@[]\n")
					if err := emitCursorElement(elem.(map[string]any), "[]", stringToID, &out); err != nil {
						return "", err
					}
				}
			}
		} else {
			sv, err := formatScalarValue(value, stringToID)
			if err != nil {
				return "", err
			}
			out.WriteString("@= ")
			out.WriteString(sv)
			out.WriteByte('\n')
		}
	case string:
		if canUseMultiline(x) {
			out.WriteString("@= ")
			out.WriteString(formatMultiline(x))
		} else {
			sv, err := formatScalarValue(value, stringToID)
			if err != nil {
				return "", err
			}
			out.WriteString("@= ")
			out.WriteString(sv)
			out.WriteByte('\n')
		}
	default:
		sv, err := formatScalarValue(value, stringToID)
		if err != nil {
			return "", err
		}
		out.WriteString("@= ")
		out.WriteString(sv)
		out.WriteByte('\n')
	}

	out.WriteString("@.\n")
	return out.String(), nil
}

// Format parses a Layer 1 Core TAUT document and formats it into Canonical Form.
func Format(input string, opts *StringifyOptions) (string, error) {
	val, err := ParseCore(input)
	if err != nil {
		return "", err
	}
	return Stringify(val, opts)
}

// FromJSON converts an RFC 8259 JSON string into Canonical TAUT.
func FromJSON(jsonInput string, opts *StringifyOptions) (string, error) {
	var val any
	if err := json.Unmarshal([]byte(jsonInput), &val); err != nil {
		return "", newError(ErrUnexpectedToken, fmt.Sprintf("JSON parse error: %v", err), 0, 1, 1)
	}
	return Stringify(val, opts)
}

// ToJSON converts a Layer 1 Core TAUT document into compact RFC 8259 JSON.
func ToJSON(tautInput string) (string, error) {
	val, err := ParseCore(tautInput)
	if err != nil {
		return "", err
	}
	var buf strings.Builder
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(val); err != nil {
		return "", err
	}
	return strings.TrimSuffix(buf.String(), "\n"), nil
}
