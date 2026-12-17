package taut

import "strings"

// Recover parses a potentially truncated TAUT document with heuristic-free recovery.
func Recover(input string, opts *ParseOptions) RecoveryResult {
	return ParseWithRecovery(input, opts)
}

// StreamParser incrementally consumes chunks of a TAUT document and emits
// committed records (table rows, sections, key-value pairs) as lines arrive.
type StreamParser struct {
	options           ParseOptions
	emitRecords       bool
	buffer            strings.Builder
	processedLines    int
	emittedRowCounts  map[string]int
	complete          bool
}

// NewStreamParser creates a new incremental TAUT stream parser.
func NewStreamParser(opts *ParseOptions, emitRecords bool) *StreamParser {
	var o ParseOptions
	if opts != nil {
		o = *opts
	}
	return &StreamParser{
		options:          o,
		emitRecords:      emitRecords,
		emittedRowCounts: make(map[string]int),
	}
}

// IsComplete reports whether the `@.` EOF sentinel has been observed.
func (s *StreamParser) IsComplete() bool {
	return s.complete
}

// Push appends a text chunk and returns any newly committed StreamRecords.
func (s *StreamParser) Push(chunk string) []StreamRecord {
	if s.complete || len(chunk) == 0 {
		return nil
	}
	s.buffer.WriteString(chunk)

	if !s.emitRecords {
		if strings.Contains(s.buffer.String(), "\n@.") || strings.HasPrefix(strings.TrimSpace(s.buffer.String()), "@.") {
			res := ParseWithRecovery(s.buffer.String(), &s.options)
			if !res.Truncated && res.Error == nil {
				s.complete = true
			}
		}
		return nil
	}

	bufStr := s.buffer.String()
	lastNL := strings.LastIndexByte(bufStr, '\n')
	if lastNL < 0 {
		return nil
	}
	completePrefix := bufStr[:lastNL+1]
	res := ParseWithRecovery(completePrefix, &s.options)
	if !res.Truncated && res.Error == nil {
		s.complete = true
	}

	var emitted []StreamRecord
	if res.Value != nil {
		s.collectNewRows(res.Value, "", &emitted)
	}
	return emitted
}

func (s *StreamParser) collectNewRows(val any, path string, out *[]StreamRecord) {
	switch v := val.(type) {
	case []any:
		secKey := path
		if secKey == "" {
			secKey = "[]"
		}
		prev := s.emittedRowCounts[secKey]
		if len(v) > prev {
			for i := prev; i < len(v); i++ {
				sec := secKey
				*out = append(*out, StreamRecord{
					Kind:    StreamRecordRow,
					Section: &sec,
					Value:   v[i],
				})
			}
			s.emittedRowCounts[secKey] = len(v)
		}
	case map[string]any:
		for k, child := range v {
			childPath := k
			if path != "" {
				childPath = path + "." + k
			}
			s.collectNewRows(child, childPath, out)
		}
	}
}

// Finish finalizes the stream and returns the RecoveryResult of all buffered input.
func (s *StreamParser) Finish() RecoveryResult {
	res := ParseWithRecovery(s.buffer.String(), &s.options)
	if !res.Truncated && res.Error == nil {
		s.complete = true
	}
	return res
}
