package taut

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

type pathSegment struct {
	key    string
	cursor bool
}

type tableCell struct {
	absent bool
	value  any
}

type patchOpKind int

const (
	patchSetKV patchOpKind = iota
	patchDelKey
	patchDelSection
	patchUpsertRow
	patchDelRow
)

type patchOp struct {
	kind      patchOpKind
	path      []pathSegment
	key       string
	value     any
	columns   []ColumnDef
	cells     []tableCell
	pkColumns []string
	pkValues  []any
}

type internalParseOutput struct {
	value         any
	hasValue      bool
	meta          Meta
	truncated     bool
	truncatedAt   *int
	activeSection *string
	warnings      []string
	err           *Error
	patchOps      []patchOp
}

type sectionKind int

const (
	secRootBlock sectionKind = iota
	secObjectPath
	secRootArrayExt
	secTable
	secRootValueDone
)

type sectionMode struct {
	kind    sectionKind
	path    []pathSegment
	isRoot  bool
	columns []ColumnDef
}

// Parse parses a TAUT document (Layer 1 Core + Layer 2 Envelope/Blob/Patch unless CoreOnly is set).
func Parse(input string, opts *ParseOptions) (*ParseResult, error) {
	coreOnly := false
	if opts != nil {
		coreOnly = opts.CoreOnly
	}
	out := internalParse(input, coreOnly, false)
	if out.err != nil {
		return nil, out.err
	}
	var data any = map[string]any{}
	if out.hasValue {
		data = out.value
	}
	return &ParseResult{
		Data:      data,
		Meta:      out.meta,
		Truncated: out.truncated,
		Warnings:  out.warnings,
	}, nil
}

// ParseCore parses a strict Layer 1 Core TAUT document into pure JSON-compatible Go values.
func ParseCore(input string) (any, error) {
	res, err := Parse(input, &ParseOptions{CoreOnly: true})
	if err != nil {
		return nil, err
	}
	return res.Data, nil
}

// ParseWithRecovery parses a TAUT document with heuristic-free truncation recovery.
func ParseWithRecovery(input string, opts *ParseOptions) RecoveryResult {
	coreOnly := false
	if opts != nil {
		coreOnly = opts.CoreOnly
	}
	out := internalParse(input, coreOnly, true)
	var val any
	if out.hasValue {
		val = out.value
	}
	return RecoveryResult{
		Value:         val,
		Meta:          out.meta,
		Truncated:     out.truncated,
		TruncatedAt:   out.truncatedAt,
		ActiveSection: out.activeSection,
		Error:         out.err,
	}
}

func internalParse(input string, coreOnly, recoveryMode bool) internalParseOutput {
	p := &parser{
		input:         input,
		pos:           0,
		line:          1,
		col:           1,
		coreOnly:      coreOnly,
		recoveryMode:  recoveryMode,
		dict:          make(map[string]string),
		section:       sectionMode{kind: secRootBlock},
		tableRegistry: make(map[string][]ColumnDef),
	}
	return p.run()
}

const maxNestingDepth = 128

type parser struct {
	input        string
	pos          int
	line         int
	col          int
	inlineDepth  int
	coreOnly     bool
	recoveryMode bool

	meta          Meta
	dict          map[string]string
	inDictOrBody  bool
	inBody        bool
	sawEOF        bool
	root          any
	hasRoot       bool
	section       sectionMode
	activeSection *string
	tableRegistry map[string][]ColumnDef
	warnings      []string
	patchOps      []patchOp
}

func (p *parser) isPatchMode() bool {
	return p.meta.Mode == "patch"
}

func (p *parser) peek() (byte, bool) {
	if p.pos >= len(p.input) {
		return 0, false
	}
	return p.input[p.pos], true
}

func (p *parser) peekAt(delta int) (byte, bool) {
	idx := p.pos + delta
	if idx >= len(p.input) {
		return 0, false
	}
	return p.input[idx], true
}

func (p *parser) advanceByte() (byte, bool) {
	if p.pos >= len(p.input) {
		return 0, false
	}
	b := p.input[p.pos]
	p.pos++
	if b == '\n' {
		p.line++
		p.col = 1
	} else {
		p.col++
	}
	return b, true
}

func (p *parser) skipHWS() int {
	count := 0
	for {
		b, ok := p.peek()
		if !ok || (b != ' ' && b != '\t') {
			break
		}
		p.advanceByte()
		count++
	}
	return count
}

func (p *parser) atEOLOrEOF() bool {
	b, ok := p.peek()
	return !ok || b == '\n' || b == '\r'
}

func (p *parser) consumeEOLOrEOF() (bool, *Error) {
	b, ok := p.peek()
	if !ok {
		return false, nil
	}
	if b == '\n' {
		p.advanceByte()
		return true, nil
	}
	if b == '\r' {
		p.advanceByte()
		if nb, ok2 := p.peek(); ok2 && nb == '\n' {
			p.advanceByte()
		}
		return true, nil
	}
	return false, p.err(ErrUnexpectedToken, fmt.Sprintf("Unexpected trailing character '%c'", b))
}

func (p *parser) err(code ErrorCode, msg string) *Error {
	return newError(code, msg, p.pos, p.line, p.col)
}

func (p *parser) errAt(code ErrorCode, msg string, offset, line, col int) *Error {
	return newError(code, msg, offset, line, col)
}

func (p *parser) lineHasNewlineAhead(from int) bool {
	for i := from; i < len(p.input); i++ {
		if p.input[i] == '\n' || p.input[i] == '\r' {
			return true
		}
	}
	return false
}

func (p *parser) isTruncationCandidate(lineStart int, err *Error) bool {
	if !p.recoveryMode {
		return false
	}
	if err.Code == ErrEmptyMultiline {
		if p.lineHasNewlineAhead(p.pos) {
			return false
		}
	} else if p.lineHasNewlineAhead(lineStart) {
		return false
	}
	switch err.Code {
	case ErrUnterminatedString,
		ErrUnclosedContainer,
		ErrUnexpectedToken,
		ErrTableCellCountMismatch,
		ErrInvalidNumber,
		ErrInvalidEscape,
		ErrEmptyMultiline,
		ErrInvalidTableHeader,
		ErrInvalidPath,
		ErrInvalidHashID,
		ErrInvalidBlobRef:
		return true
	default:
		return false
	}
}

func (p *parser) run() internalParseOutput {
	for {
		lineStart := p.pos
		p.skipHWS()

		b, ok := p.peek()
		if !ok {
			break
		}
		if b == '\n' || b == '\r' {
			_, _ = p.consumeEOLOrEOF()
			continue
		}
		if b == '#' {
			return p.finishError(p.err(ErrCommentsForbidden, "Comments are forbidden in TAUT"))
		}
		if b == '/' {
			if nb, ok2 := p.peekAt(1); ok2 && (nb == '/' || nb == '*') {
				return p.finishError(p.err(ErrCommentsForbidden, "Comments are forbidden in TAUT"))
			}
		}

		done, err := p.parseLine(b, lineStart)
		if err != nil {
			if p.isTruncationCandidate(lineStart, err) {
				return p.finishTruncated(lineStart)
			}
			return p.finishError(err)
		}
		if done {
			break
		}
	}

	if !p.sawEOF {
		if p.recoveryMode {
			return p.finishTruncated(p.pos)
		}
		return p.finishError(p.err(ErrMissingEofSentinel, "Missing required '@.' EOF sentinel"))
	}

	p.skipHWS()
	if b, ok := p.peek(); ok && (b == '\n' || b == '\r') {
		_, _ = p.consumeEOLOrEOF()
	}
	for {
		b, ok := p.peek()
		if !ok || (b != ' ' && b != '\t' && b != '\n' && b != '\r') {
			break
		}
		p.advanceByte()
	}
	if _, ok := p.peek(); ok {
		return p.finishError(p.err(ErrTrailingContentAfter, "Unexpected content after '@.' EOF sentinel"))
	}

	p.checkCountMeta()

	var finalVal any = map[string]any{}
	if p.hasRoot {
		finalVal = p.root
	}

	return internalParseOutput{
		value:         finalVal,
		hasValue:      true,
		meta:          p.meta,
		truncated:     false,
		truncatedAt:   nil,
		activeSection: nil,
		warnings:      p.warnings,
		err:           nil,
		patchOps:      p.patchOps,
	}
}

func (p *parser) finishTruncated(truncatedAt int) internalParseOutput {
	pos := truncatedAt
	var sec *string
	if p.activeSection != nil {
		s := *p.activeSection
		sec = &s
	}
	return internalParseOutput{
		value:         p.root,
		hasValue:      p.hasRoot,
		meta:          p.meta,
		truncated:     true,
		truncatedAt:   &pos,
		activeSection: sec,
		warnings:      p.warnings,
		err:           nil,
		patchOps:      p.patchOps,
	}
}

func (p *parser) finishError(err *Error) internalParseOutput {
	var sec *string
	if p.activeSection != nil {
		s := *p.activeSection
		sec = &s
	}
	return internalParseOutput{
		value:         nil,
		hasValue:      false,
		meta:          p.meta,
		truncated:     false,
		truncatedAt:   nil,
		activeSection: sec,
		warnings:      nil,
		err:           err,
		patchOps:      nil,
	}
}

func (p *parser) checkCountMeta() {
	if len(p.meta.Count) == 0 || !p.hasRoot {
		return
	}
	for pathStr, expected := range p.meta.Count {
		cur := p.root
		for _, seg := range strings.Split(pathStr, ".") {
			obj, ok := cur.(map[string]any)
			if !ok {
				cur = nil
				break
			}
			cur = obj[seg]
		}
		if arr, ok := cur.([]any); ok {
			if float64(len(arr)) != expected {
				p.warnings = append(p.warnings, fmt.Sprintf("%%count mismatch for '%s': expected %v, got %d", pathStr, expected, len(arr)))
			}
		}
	}
}

func (p *parser) parseLine(first byte, lineStart int) (bool, *Error) {
	switch first {
	case '%':
		if p.coreOnly {
			return false, p.err(ErrLayer2InCoreMode, "Envelope directives (%) are not allowed in Layer 1 Core mode")
		}
		if p.inDictOrBody || p.inBody {
			return false, p.err(ErrEnvelopeOutOfOrder, "Envelope directives (%) must appear before dictionary and body")
		}
		if err := p.parseEnvelopeLine(); err != nil {
			return false, err
		}
		return false, nil

	case '$':
		if p.section.kind == secTable {
			p.inDictOrBody = true
			p.inBody = true
			if err := p.parseTableBodyLine(p.section.path, p.section.isRoot, p.section.columns, lineStart); err != nil {
				return false, err
			}
			return false, nil
		}
		if p.inBody {
			return false, p.err(ErrDictAfterBody, "Dictionary entries ($hash) must appear before document body")
		}
		p.inDictOrBody = true
		if err := p.parseDictLine(); err != nil {
			return false, err
		}
		return false, nil

	case '@':
		p.inDictOrBody = true
		p.inBody = true
		return p.parseAtDirective()

	default:
		p.inDictOrBody = true
		p.inBody = true
		if p.section.kind == secRootValueDone {
			return false, p.err(ErrUnexpectedToken, "Unexpected content after '@=' root value")
		}
		switch p.section.kind {
		case secTable:
			if err := p.parseTableBodyLine(p.section.path, p.section.isRoot, p.section.columns, lineStart); err != nil {
				return false, err
			}
		case secRootBlock:
			if err := p.parseKVOrPatchLine(nil, false); err != nil {
				return false, err
			}
		case secObjectPath:
			if err := p.parseKVOrPatchLine(p.section.path, false); err != nil {
				return false, err
			}
		case secRootArrayExt:
			if err := p.parseKVOrPatchLine(nil, true); err != nil {
				return false, err
			}
		}
		return false, nil
	}
}

func (p *parser) parseEnvelopeLine() *Error {
	p.advanceByte() // '%'
	key, err := p.parseBareKey()
	if err != nil {
		return err
	}
	if p.skipHWS() == 0 {
		return p.err(ErrUnexpectedToken, "Expected whitespace after envelope directive key")
	}

	if key == "count" {
		pathStr, err := p.parseCountPath()
		if err != nil {
			return err
		}
		if b, ok := p.peek(); !ok || b != '=' {
			return p.err(ErrUnexpectedToken, "Expected '=' in %count directive")
		}
		p.advanceByte()
		numVal, err := p.parseNumber()
		if err != nil {
			return err
		}
		n := numVal.(float64)
		if n < 0 || math.Trunc(n) != n {
			return p.err(ErrInvalidNumber, "%count value must be a non-negative integer")
		}
		if p.meta.Count == nil {
			p.meta.Count = make(map[string]float64)
		}
		p.meta.Count[pathStr] = n
	} else {
		val, err := p.parseInlineValue(false)
		if err != nil {
			return err
		}
		switch key {
		case "v":
			n, ok := val.(float64)
			if !ok {
				return p.err(ErrInvalidNumber, "%v directive requires a numeric version")
			}
			p.meta.V = &n
		case "mode":
			s, ok := val.(string)
			if !ok || (s != "full" && s != "patch") {
				return p.err(ErrUnexpectedToken, "%mode directive requires 'full' or 'patch'")
			}
			p.meta.Mode = s
		case "schema":
			if s, ok := val.(string); ok {
				p.meta.Schema = s
			} else {
				if p.meta.Extra == nil {
					p.meta.Extra = make(map[string]any)
				}
				p.meta.Extra[key] = val
			}
		case "src":
			if s, ok := val.(string); ok {
				p.meta.Src = s
			} else {
				if p.meta.Extra == nil {
					p.meta.Extra = make(map[string]any)
				}
				p.meta.Extra[key] = val
			}
		default:
			if p.meta.Extra == nil {
				p.meta.Extra = make(map[string]any)
			}
			p.meta.Extra[key] = val
		}
	}

	p.skipHWS()
	_, err = p.consumeEOLOrEOF()
	return err
}

func (p *parser) parseCountPath() (string, *Error) {
	start := p.pos
	for {
		b, ok := p.peek()
		if !ok {
			break
		}
		if isASCIIAlphaNum(b) || b == '_' || b == '-' || b == '.' {
			p.advanceByte()
		} else {
			break
		}
	}
	if p.pos == start {
		return "", p.err(ErrInvalidPath, "Empty path in %count directive")
	}
	return p.input[start:p.pos], nil
}

func (p *parser) parseDictLine() *Error {
	hashStart, hashLine, hashCol := p.pos, p.line, p.col
	p.advanceByte() // '$'
	id, err := p.parseHashID()
	if err != nil {
		return err
	}
	if p.skipHWS() == 0 {
		return p.err(ErrUnexpectedToken, "Expected whitespace after dictionary alias ID")
	}
	if b, ok := p.peek(); !ok || b != '"' {
		return p.err(ErrUnexpectedToken, "Dictionary entry value must be a quoted string")
	}
	val, err := p.parseQuotedString()
	if err != nil {
		return err
	}
	p.skipHWS()
	if _, err := p.consumeEOLOrEOF(); err != nil {
		return err
	}
	if _, exists := p.dict[id]; exists {
		return p.errAt(ErrDuplicateAlias, fmt.Sprintf("Duplicate dictionary alias '$%s'", id), hashStart, hashLine, hashCol)
	}
	p.dict[id] = val
	return nil
}

func (p *parser) parseAtDirective() (bool, *Error) {
	p.advanceByte() // '@'
	next, ok := p.peek()
	if !ok {
		return false, p.err(ErrUnexpectedToken, "Unexpected end after '@'")
	}

	// @. EOF sentinel
	if next == '.' {
		p.advanceByte()
		p.skipHWS()
		if !p.atEOLOrEOF() {
			return false, p.err(ErrTrailingContentAfter, "Unexpected characters after '@.' EOF sentinel")
		}
		p.sawEOF = true
		return true, nil
	}

	// @= root value
	if next == '=' {
		if p.hasRoot {
			return false, p.err(ErrPathConflict, "Cannot use '@=' root value after root keys or sections")
		}
		p.advanceByte()
		if p.skipHWS() == 0 {
			return false, p.err(ErrUnexpectedToken, "Expected whitespace after '@='")
		}
		var val any
		var err *Error
		if b, ok2 := p.peek(); ok2 && b == '|' {
			val, _, err = p.parseMultiline()
			if err != nil {
				return false, err
			}
		} else {
			val, err = p.parseInlineValue(false)
			if err != nil {
				return false, err
			}
			p.skipHWS()
			if _, err = p.consumeEOLOrEOF(); err != nil {
				return false, err
			}
		}
		p.root = val
		p.hasRoot = true
		p.section = sectionMode{kind: secRootValueDone}
		s := "@="
		p.activeSection = &s
		return false, nil
	}

	// Root array directives
	if next == '[' {
		if err := p.parseRootBracketSection(); err != nil {
			return false, err
		}
		return false, nil
	}

	// Path section
	if err := p.parsePathSection(); err != nil {
		return false, err
	}
	return false, nil
}

func (p *parser) parseRootBracketSection() *Error {
	if !p.hasRoot {
		p.root = []any{}
		p.hasRoot = true
	} else if _, ok := p.root.([]any); !ok {
		return p.err(ErrPathConflict, "Root array directive conflicts with existing non-array root")
	}

	if b1, ok1 := p.peekAt(1); ok1 && b1 == ']' {
		p.advanceByte() // '['
		p.advanceByte() // ']'
		if b, ok := p.peek(); ok && b == '.' {
			p.advanceByte() // '.'
			restPath, err := p.parsePathSegments()
			if err != nil {
				return err
			}
			fullPath := make([]pathSegment, 0, len(restPath)+1)
			fullPath = append(fullPath, pathSegment{key: "", cursor: true})
			fullPath = append(fullPath, restPath...)
			return p.finishPathSectionTail(fullPath)
		}
		p.skipHWS()
		if _, err := p.consumeEOLOrEOF(); err != nil {
			return err
		}
		arr := p.root.([]any)
		arr = append(arr, map[string]any{})
		p.root = arr
		p.section = sectionMode{kind: secRootArrayExt}
		s := "[]"
		p.activeSection = &s
		return nil
	}

	if b1, ok1 := p.peekAt(1); ok1 && b1 == '+' {
		if b2, ok2 := p.peekAt(2); ok2 && b2 == ']' {
			p.advanceByte()
			p.advanceByte()
			p.advanceByte()
			p.skipHWS()
			if _, err := p.consumeEOLOrEOF(); err != nil {
				return err
			}
			cols, exists := p.tableRegistry["[]"]
			if !exists {
				return p.err(ErrInvalidTableHeader, "Cannot resume root table '@[+]' before declaring '@[cols]'")
			}
			p.section = sectionMode{kind: secTable, isRoot: true, columns: cols}
			s := "[]"
			p.activeSection = &s
			return nil
		}
	}

	if b1, ok1 := p.peekAt(1); ok1 && b1 == '.' {
		if b2, ok2 := p.peekAt(2); ok2 && b2 == ']' {
			p.advanceByte()
			p.advanceByte()
			p.advanceByte()
			p.skipHWS()
			if _, err := p.consumeEOLOrEOF(); err != nil {
				return err
			}
			arr := p.root.([]any)
			if len(arr) == 0 {
				return p.err(ErrEmptyCursorTarget, "Tail sub-section '@[.]' requires an existing root array object element")
			}
			if _, ok := arr[len(arr)-1].(map[string]any); !ok {
				return p.err(ErrEmptyCursorTarget, "Tail sub-section '@[.]' requires an existing root array object element")
			}
			p.section = sectionMode{kind: secRootArrayExt}
			s := "[]"
			p.activeSection = &s
			return nil
		}
	}

	cols, err := p.parseTableHeader()
	if err != nil {
		return err
	}
	p.skipHWS()
	if _, err := p.consumeEOLOrEOF(); err != nil {
		return err
	}
	p.tableRegistry["[]"] = cols
	p.section = sectionMode{kind: secTable, isRoot: true, columns: cols}
	s := "[]"
	p.activeSection = &s
	return nil
}

func (p *parser) parsePathSection() *Error {
	if !p.hasRoot {
		p.root = map[string]any{}
		p.hasRoot = true
	} else if _, ok := p.root.(map[string]any); !ok {
		return p.err(ErrPathConflict, "Path section conflicts with non-object root")
	}
	path, err := p.parsePathSegments()
	if err != nil {
		return err
	}
	return p.finishPathSectionTail(path)
}

func (p *parser) finishPathSectionTail(path []pathSegment) *Error {
	pathStr := formatPathDisplay(path)
	endedWithCursor := len(path) > 0 && path[len(path)-1].cursor

	if b, ok := p.peek(); ok && b == '[' {
		if endedWithCursor {
			return p.err(ErrInvalidPath, "Unexpected '[' immediately after '[]' cursor segment")
		}
		if b1, ok1 := p.peekAt(1); ok1 && b1 == '+' {
			if b2, ok2 := p.peekAt(2); ok2 && b2 == ']' {
				p.advanceByte()
				p.advanceByte()
				p.advanceByte()
				p.skipHWS()
				if _, err := p.consumeEOLOrEOF(); err != nil {
					return err
				}
				cols, exists := p.tableRegistry[pathStr]
				if !exists {
					return p.err(ErrInvalidTableHeader, fmt.Sprintf("Cannot resume table '@%s[+]' before declaring its header", pathStr))
				}
				p.section = sectionMode{kind: secTable, path: path, isRoot: false, columns: cols}
				s := pathStr
				p.activeSection = &s
				return nil
			}
		}
		if b1, ok1 := p.peekAt(1); ok1 && b1 == '.' {
			if b2, ok2 := p.peekAt(2); ok2 && b2 == ']' {
				p.advanceByte()
				p.advanceByte()
				p.advanceByte()
				p.skipHWS()
				if _, err := p.consumeEOLOrEOF(); err != nil {
					return err
				}
				path[len(path)-1].cursor = true
				if _, err := p.resolveObjectMut(path, false); err != nil {
					return err
				}
				p.section = sectionMode{kind: secObjectPath, path: path}
				s := pathStr
				p.activeSection = &s
				return nil
			}
		}

		cols, err := p.parseTableHeader()
		if err != nil {
			return err
		}
		p.skipHWS()
		if _, err := p.consumeEOLOrEOF(); err != nil {
			return err
		}
		if !p.isPatchMode() {
			if err := p.ensureArrayAtPath(path); err != nil {
				return err
			}
		}
		p.tableRegistry[pathStr] = cols
		p.section = sectionMode{kind: secTable, path: path, isRoot: false, columns: cols}
		s := pathStr
		p.activeSection = &s
		return nil
	}

	// Check Layer 2 patch section delete: `@path ~`
	hws := p.skipHWS()
	if b, ok := p.peek(); ok && b == '~' {
		if hws == 0 {
			return p.err(ErrUnexpectedToken, "Expected whitespace before '~' in patch section delete")
		}
		if p.coreOnly {
			return p.err(ErrLayer2InCoreMode, "Patch deletion (@path ~) is not allowed in Layer 1 Core mode")
		}
		if !p.isPatchMode() {
			return p.err(ErrPatchOpInFullMode, "Patch deletion (@path ~) requires '%mode patch'")
		}
		p.advanceByte() // '~'
		p.skipHWS()
		if _, err := p.consumeEOLOrEOF(); err != nil {
			return err
		}
		p.patchOps = append(p.patchOps, patchOp{kind: patchDelSection, path: path})
		p.section = sectionMode{kind: secRootBlock}
		s := pathStr
		p.activeSection = &s
		return nil
	}

	if _, err := p.consumeEOLOrEOF(); err != nil {
		return err
	}

	if endedWithCursor {
		if !p.isPatchMode() {
			arrPath := make([]pathSegment, len(path))
			copy(arrPath, path)
			arrPath[len(arrPath)-1].cursor = false
			if err := p.appendArrayAtPath(arrPath, map[string]any{}); err != nil {
				return err
			}
		}
		p.section = sectionMode{kind: secObjectPath, path: path}
		s := pathStr
		p.activeSection = &s
		return nil
	}

	if !p.isPatchMode() {
		if _, err := p.resolveObjectMut(path, true); err != nil {
			return err
		}
	}
	p.section = sectionMode{kind: secObjectPath, path: path}
	s := pathStr
	p.activeSection = &s
	return nil
}

func (p *parser) parsePathSegments() ([]pathSegment, *Error) {
	var segs []pathSegment
	for {
		key, err := p.parseKey()
		if err != nil {
			return nil, err
		}
		cursor := false
		if b0, ok0 := p.peek(); ok0 && b0 == '[' {
			if b1, ok1 := p.peekAt(1); ok1 && b1 == ']' {
				p.advanceByte()
				p.advanceByte()
				cursor = true
			}
		}
		segs = append(segs, pathSegment{key: key, cursor: cursor})
		if b, ok := p.peek(); ok && b == '.' {
			p.advanceByte()
			continue
		}
		break
	}
	if len(segs) == 0 {
		return nil, p.err(ErrInvalidPath, "Empty section path")
	}
	return segs, nil
}

func (p *parser) parseTableHeader() ([]ColumnDef, *Error) {
	if b, ok := p.peek(); !ok || b != '[' {
		return nil, p.err(ErrInvalidTableHeader, "Expected '[' to start table header")
	}
	p.advanceByte() // '['
	p.skipHWS()
	if b, ok := p.peek(); ok && b == ']' {
		return nil, p.err(ErrInvalidTableHeader, "Table header must define at least one column")
	}

	var cols []ColumnDef
	seen := make(map[string]bool)

	for {
		colStart, colLine, colCol := p.pos, p.line, p.col
		name, err := p.parseKey()
		if err != nil {
			return nil, err
		}
		if seen[name] {
			return nil, p.errAt(ErrDuplicateColumn, fmt.Sprintf("Duplicate table column '%s'", name), colStart, colLine, colCol)
		}
		seen[name] = true

		isPK := false
		if b, ok := p.peek(); ok && b == '!' {
			p.advanceByte()
			isPK = true
		}

		var tc TypeCode
		nullable := false
		if b, ok := p.peek(); ok && b == ':' {
			p.advanceByte()
			tb, ok2 := p.peek()
			if !ok2 {
				return nil, p.err(ErrInvalidTableHeader, "Invalid column type hint code")
			}
			switch tb {
			case 'i':
				tc = TypeInt
			case 'n':
				tc = TypeNumber
			case 's':
				tc = TypeString
			case 'b':
				tc = TypeBool
			case 'a':
				tc = TypeArray
			case 'o':
				tc = TypeObject
			default:
				return nil, p.err(ErrInvalidTableHeader, "Invalid column type hint code")
			}
			p.advanceByte()
			if qb, ok3 := p.peek(); ok3 && qb == '?' {
				p.advanceByte()
				nullable = true
			}
		}

		cols = append(cols, ColumnDef{
			Name:         name,
			IsPrimaryKey: isPK,
			TypeCode:     tc,
			Nullable:     nullable,
		})

		hws := p.skipHWS()
		if b, ok := p.peek(); ok && b == ']' {
			p.advanceByte()
			break
		}
		if hws == 0 {
			return nil, p.err(ErrInvalidTableHeader, "Expected whitespace or ']' in table header")
		}
	}

	return cols, nil
}

func (p *parser) parseTableBodyLine(path []pathSegment, isRoot bool, columns []ColumnDef, _ int) *Error {
	// Layer 2 patch delete row: ~pk
	if b, ok := p.peek(); ok && b == '~' {
		b1, ok1 := p.peekAt(1)
		if ok1 && b1 != ' ' && b1 != '\t' && b1 != '\n' && b1 != '\r' {
			if p.coreOnly {
				return p.err(ErrLayer2InCoreMode, "Patch row deletion (~pk) is not allowed in Layer 1 Core mode")
			}
			if !p.isPatchMode() {
				return p.err(ErrPatchOpInFullMode, "Patch row deletion (~pk) requires '%mode patch'")
			}
			p.advanceByte() // '~'
			var pkCols []string
			for _, c := range columns {
				if c.IsPrimaryKey {
					pkCols = append(pkCols, c.Name)
				}
			}
			if len(pkCols) == 0 {
				return p.err(ErrInvalidPatchTarget, "Patch row deletion requires at least one primary key (!) column")
			}
			var pkVals []any
			for {
				v, err := p.parseInlineValue(false)
				if err != nil {
					return err
				}
				pkVals = append(pkVals, v)
				p.skipHWS()
				if p.atEOLOrEOF() {
					break
				}
			}
			if _, err := p.consumeEOLOrEOF(); err != nil {
				return err
			}
			if len(pkVals) != len(pkCols) {
				return p.err(ErrTableCellCountMismatch, fmt.Sprintf("Patch delete row expected %d PK value(s), got %d", len(pkCols), len(pkVals)))
			}
			p.patchOps = append(p.patchOps, patchOp{
				kind:      patchDelRow,
				path:      path,
				pkColumns: pkCols,
				pkValues:  pkVals,
			})
			return nil
		}
	}

	rowOffset, rowLine, rowCol := p.pos, p.line, p.col
	cells := make([]tableCell, 0, len(columns))

	for {
		var cell tableCell
		b, ok := p.peek()
		b1, ok1 := p.peekAt(1)
		if ok && b == '~' && (!ok1 || b1 == ' ' || b1 == '\t' || b1 == '\n' || b1 == '\r') {
			p.advanceByte()
			cell = tableCell{absent: true}
		} else {
			v, err := p.parseInlineValue(false)
			if err != nil {
				return err
			}
			cell = tableCell{absent: false, value: v}
		}
		cells = append(cells, cell)

		hws := p.skipHWS()
		if p.atEOLOrEOF() {
			break
		}
		if hws == 0 {
			return p.err(ErrUnexpectedToken, "Expected whitespace between table cells")
		}
	}
	if _, err := p.consumeEOLOrEOF(); err != nil {
		return err
	}

	if len(cells) != len(columns) {
		return p.errAt(ErrTableCellCountMismatch, fmt.Sprintf("Table row has %d cell(s), expected %d", len(cells), len(columns)), rowOffset, rowLine, rowCol)
	}

	for i, colDef := range columns {
		if !cells[i].absent && colDef.TypeCode != "" {
			if msg := validateTypeHint(cells[i].value, colDef.TypeCode, colDef.Nullable); msg != "" {
				return p.errAt(ErrTypeHintMismatch, fmt.Sprintf("Column '%s': %s", colDef.Name, msg), rowOffset, rowLine, rowCol)
			}
		}
	}

	if p.isPatchMode() {
		p.patchOps = append(p.patchOps, patchOp{
			kind:    patchUpsertRow,
			path:    path,
			columns: columns,
			cells:   cells,
		})
		return nil
	}

	rowObj := make(map[string]any, len(columns))
	for i, colDef := range columns {
		if !cells[i].absent {
			rowObj[colDef.Name] = cells[i].value
		}
	}

	if isRoot {
		arr := p.root.([]any)
		arr = append(arr, rowObj)
		p.root = arr
		return nil
	}
	return p.appendArrayAtPath(path, rowObj)
}

func (p *parser) parseKVOrPatchLine(path []pathSegment, isRootArrayExt bool) *Error {
	if b, ok := p.peek(); ok && b == '~' {
		if p.coreOnly {
			return p.err(ErrLayer2InCoreMode, "Patch key deletion (~key) is not allowed in Layer 1 Core mode")
		}
		if !p.isPatchMode() {
			return p.err(ErrPatchOpInFullMode, "Patch key deletion (~key) requires '%mode patch'")
		}
		p.advanceByte() // '~'
		key, err := p.parseKey()
		if err != nil {
			return err
		}
		p.skipHWS()
		if _, err := p.consumeEOLOrEOF(); err != nil {
			return err
		}
		p.patchOps = append(p.patchOps, patchOp{kind: patchDelKey, path: path, key: key})
		return nil
	}

	keyOffset, keyLine, keyCol := p.pos, p.line, p.col
	key, err := p.parseKey()
	if err != nil {
		return err
	}
	if p.skipHWS() == 0 {
		return p.err(ErrUnexpectedToken, fmt.Sprintf("Expected whitespace after key '%s'", key))
	}

	var value any
	if b, ok := p.peek(); ok && b == '|' {
		prevSection := p.activeSection
		var ms string
		if prevSection != nil {
			ms = *prevSection + "." + key
		} else {
			ms = key
		}
		p.activeSection = &ms
		v, truncatedMidLine, err := p.parseMultiline()
		if err != nil {
			return err
		}
		if !truncatedMidLine {
			p.activeSection = prevSection
		}
		value = v
	} else {
		v, err := p.parseInlineValue(false)
		if err != nil {
			return err
		}
		p.skipHWS()
		if _, err := p.consumeEOLOrEOF(); err != nil {
			return err
		}
		value = v
	}

	if p.isPatchMode() {
		p.patchOps = append(p.patchOps, patchOp{kind: patchSetKV, path: path, key: key, value: value})
		return nil
	}

	if isRootArrayExt {
		arr, ok := p.root.([]any)
		if !ok {
			return p.err(ErrPathConflict, "Expected root array for root cursor extension")
		}
		if len(arr) == 0 {
			return p.err(ErrEmptyCursorTarget, "Root array cursor has no active object element")
		}
		obj, ok := arr[len(arr)-1].(map[string]any)
		if !ok {
			return p.err(ErrEmptyCursorTarget, "Root array cursor has no active object element")
		}
		if _, exists := obj[key]; exists {
			return p.errAt(ErrDuplicateKey, fmt.Sprintf("Duplicate key '%s'", key), keyOffset, keyLine, keyCol)
		}
		obj[key] = value
		return nil
	}

	if !p.hasRoot {
		p.root = map[string]any{}
		p.hasRoot = true
	}
	target, err := p.resolveObjectMut(path, true)
	if err != nil {
		return err
	}
	if _, exists := target[key]; exists {
		return p.errAt(ErrDuplicateKey, fmt.Sprintf("Duplicate key '%s'", key), keyOffset, keyLine, keyCol)
	}
	target[key] = value
	return nil
}

func (p *parser) parseMultiline() (string, bool, *Error) {
	startOffset, startLine, startCol := p.pos, p.line, p.col
	p.advanceByte() // '|'
	p.skipHWS()
	hadNL, err := p.consumeEOLOrEOF()
	if err != nil {
		return "", false, err
	}
	if !hadNL {
		return "", false, p.errAt(ErrEmptyMultiline, "Multiline block '|' must be followed by at least one '|...' line", startOffset, startLine, startCol)
	}

	var lines []string
	truncatedMidLine := false
	for {
		savePos, saveLine, saveCol := p.pos, p.line, p.col
		p.skipHWS()
		b, ok := p.peek()
		if !ok || b != '|' {
			p.pos, p.line, p.col = savePos, saveLine, saveCol
			break
		}
		p.advanceByte() // '|'
		contentStart := p.pos
		for {
			cb, ok2 := p.peek()
			if !ok2 || cb == '\n' || cb == '\r' {
				break
			}
			p.advanceByte()
		}
		lineContent := p.input[contentStart:p.pos]
		lineHadNL, err := p.consumeEOLOrEOF()
		if err != nil {
			return "", false, err
		}
		if !lineHadNL && p.recoveryMode {
			truncatedMidLine = true
			break
		}
		lines = append(lines, lineContent)
	}

	if len(lines) == 0 {
		return "", false, p.errAt(ErrEmptyMultiline, "Multiline block '|' must contain at least one '|...' line", startOffset, startLine, startCol)
	}

	return strings.Join(lines, "\n"), truncatedMidLine, nil
}

func (p *parser) parseInlineValue(insideContainer bool) (any, *Error) {
	b, ok := p.peek()
	if !ok {
		return nil, p.err(ErrUnexpectedToken, "Unexpected end of input while parsing value")
	}
	switch {
	case b == '"':
		return p.parseQuotedString()
	case b == '-' || (b >= '0' && b <= '9'):
		return p.parseNumber()
	case b == '[':
		return p.parseInlineArray()
	case b == '{':
		return p.parseInlineObject()
	case b == '$':
		return p.parseAliasRef()
	case b == '&':
		return p.parseBlobRef()
	case isIdentStart(b):
		return p.parseBareValue()
	case b == '#':
		return nil, p.err(ErrCommentsForbidden, "Comments are forbidden in TAUT")
	case b == '/':
		if nb, ok2 := p.peekAt(1); ok2 && (nb == '/' || nb == '*') {
			return nil, p.err(ErrCommentsForbidden, "Comments are forbidden in TAUT")
		}
	}
	if insideContainer {
		return nil, p.err(ErrUnexpectedToken, fmt.Sprintf("Unexpected character '%c' inside container", b))
	}
	return nil, p.err(ErrUnexpectedToken, fmt.Sprintf("Unexpected character '%c' while parsing value", b))
}

func (p *parser) parseInlineArray() ([]any, *Error) {
	if p.inlineDepth >= maxNestingDepth {
		return nil, p.err(ErrMaxDepthExceeded, fmt.Sprintf("Maximum inline nesting depth (%d) exceeded", maxNestingDepth))
	}
	p.inlineDepth++
	defer func() { p.inlineDepth-- }()
	openOffset, openLine, openCol := p.pos, p.line, p.col
	p.advanceByte() // '['
	items := []any{}
	p.skipHWS()
	if b, ok := p.peek(); ok && b == ']' {
		p.advanceByte()
		return items, nil
	}
	for {
		if p.atEOLOrEOF() {
			return nil, p.errAt(ErrUnclosedContainer, "Unclosed inline array '['", openOffset, openLine, openCol)
		}
		v, err := p.parseInlineValue(true)
		if err != nil {
			return nil, err
		}
		items = append(items, v)
		hws := p.skipHWS()
		if b, ok := p.peek(); ok && b == ']' {
			p.advanceByte()
			return items, nil
		}
		if p.atEOLOrEOF() {
			return nil, p.errAt(ErrUnclosedContainer, "Unclosed inline array '['", openOffset, openLine, openCol)
		}
		if hws == 0 {
			return nil, p.err(ErrUnexpectedToken, "Expected whitespace between inline array elements")
		}
	}
}

func (p *parser) parseInlineObject() (map[string]any, *Error) {
	if p.inlineDepth >= maxNestingDepth {
		return nil, p.err(ErrMaxDepthExceeded, fmt.Sprintf("Maximum inline nesting depth (%d) exceeded", maxNestingDepth))
	}
	p.inlineDepth++
	defer func() { p.inlineDepth-- }()
	openOffset, openLine, openCol := p.pos, p.line, p.col
	p.advanceByte() // '{'
	m := map[string]any{}
	p.skipHWS()
	if b, ok := p.peek(); ok && b == '}' {
		p.advanceByte()
		return m, nil
	}
	for {
		if p.atEOLOrEOF() {
			return nil, p.errAt(ErrUnclosedContainer, "Unclosed inline object '{'", openOffset, openLine, openCol)
		}
		keyOffset, keyLine, keyCol := p.pos, p.line, p.col
		key, err := p.parseKey()
		if err != nil {
			return nil, err
		}
		if p.skipHWS() == 0 {
			return nil, p.err(ErrUnexpectedToken, "Expected whitespace between inline object key and value")
		}
		val, err := p.parseInlineValue(true)
		if err != nil {
			return nil, err
		}
		if _, exists := m[key]; exists {
			return nil, p.errAt(ErrDuplicateKey, fmt.Sprintf("Duplicate key '%s' in inline object", key), keyOffset, keyLine, keyCol)
		}
		m[key] = val
		hws := p.skipHWS()
		if b, ok := p.peek(); ok && b == '}' {
			p.advanceByte()
			return m, nil
		}
		if p.atEOLOrEOF() {
			return nil, p.errAt(ErrUnclosedContainer, "Unclosed inline object '{'", openOffset, openLine, openCol)
		}
		if hws == 0 {
			return nil, p.err(ErrUnexpectedToken, "Expected whitespace between inline object entries")
		}
	}
}

func (p *parser) parseAliasRef() (string, *Error) {
	startOffset, startLine, startCol := p.pos, p.line, p.col
	p.advanceByte() // '$'
	id, err := p.parseHashID()
	if err != nil {
		return "", err
	}
	val, exists := p.dict[id]
	if !exists {
		return "", p.errAt(ErrUndefinedAlias, fmt.Sprintf("Undefined dictionary alias '$%s'", id), startOffset, startLine, startCol)
	}
	return val, nil
}

func (p *parser) parseBlobRef() (BlobRef, *Error) {
	startOffset, startLine, startCol := p.pos, p.line, p.col
	if p.coreOnly {
		return BlobRef{}, p.errAt(ErrLayer2InCoreMode, "Blob references (&scheme:id) are not allowed in Layer 1 Core mode", startOffset, startLine, startCol)
	}
	p.advanceByte() // '&'
	scheme, err := p.parseBareKey()
	if err != nil {
		return BlobRef{}, p.errAt(ErrInvalidBlobRef, "Invalid blob reference scheme", startOffset, startLine, startCol)
	}
	if b, ok := p.peek(); !ok || b != ':' {
		return BlobRef{}, p.errAt(ErrInvalidBlobRef, "Expected ':' in blob reference", startOffset, startLine, startCol)
	}
	p.advanceByte() // ':'
	idStart := p.pos
	for {
		b, ok := p.peek()
		if !ok || !isBlobIDChar(b) {
			break
		}
		p.advanceByte()
	}
	if p.pos == idStart {
		return BlobRef{}, p.errAt(ErrInvalidBlobRef, "Empty blob reference ID", startOffset, startLine, startCol)
	}
	id := p.input[idStart:p.pos]
	params := map[string]string{}
	for {
		b, ok := p.peek()
		if !ok || b != ';' {
			break
		}
		p.advanceByte()
		pk, err := p.parseBareKey()
		if err != nil {
			return BlobRef{}, p.err(ErrInvalidBlobRef, "Invalid blob parameter key")
		}
		if eb, ok2 := p.peek(); !ok2 || eb != '=' {
			return BlobRef{}, p.err(ErrInvalidBlobRef, "Expected '=' in blob parameter")
		}
		p.advanceByte()
		pvStart := p.pos
		for {
			vb, ok3 := p.peek()
			if !ok3 || !isBlobIDChar(vb) {
				break
			}
			p.advanceByte()
		}
		if p.pos == pvStart {
			return BlobRef{}, p.err(ErrInvalidBlobRef, "Empty blob parameter value")
		}
		params[pk] = p.input[pvStart:p.pos]
	}
	return BlobRef{Scheme: scheme, ID: id, Params: params}, nil
}

func (p *parser) parseHashID() (string, *Error) {
	start, line, col := p.pos, p.line, p.col
	for {
		b, ok := p.peek()
		if !ok || !((b >= '0' && b <= '9') || (b >= 'a' && b <= 'z')) {
			break
		}
		p.advanceByte()
	}
	if p.pos-start < 2 {
		return "", p.errAt(ErrInvalidHashID, "Hash alias ID must be at least 2 lowercase base36 characters", start, line, col)
	}
	if b, ok := p.peek(); ok && b != ' ' && b != '\t' && b != '\n' && b != '\r' && b != ']' && b != '}' {
		return "", p.errAt(ErrInvalidHashID, fmt.Sprintf("Invalid character '%c' in hash alias ID", b), p.pos, p.line, p.col)
	}
	return p.input[start:p.pos], nil
}

func (p *parser) parseKey() (string, *Error) {
	if b, ok := p.peek(); ok && b == '"' {
		return p.parseQuotedString()
	}
	return p.parseBareKey()
}

func (p *parser) parseBareKey() (string, *Error) {
	start := p.pos
	first, ok := p.peek()
	if !ok {
		return "", p.err(ErrUnexpectedToken, "Expected key")
	}
	if !isIdentStart(first) {
		return "", p.err(ErrUnexpectedToken, fmt.Sprintf("Invalid key start character '%c'", first))
	}
	p.advanceByte()
	for {
		b, ok := p.peek()
		if !ok || !isKeyCont(b) {
			break
		}
		p.advanceByte()
	}
	return p.input[start:p.pos], nil
}

func (p *parser) parseBareValue() (any, *Error) {
	start := p.pos
	p.advanceByte()
	for {
		b, ok := p.peek()
		if !ok || !isValCont(b) {
			break
		}
		p.advanceByte()
	}
	raw := p.input[start:p.pos]
	switch raw {
	case "true":
		return true, nil
	case "false":
		return false, nil
	case "null":
		return nil, nil
	default:
		return raw, nil
	}
}

func (p *parser) parseNumber() (any, *Error) {
	start, line, col := p.pos, p.line, p.col
	if b, ok := p.peek(); ok && b == '-' {
		p.advanceByte()
	}
	b, ok := p.peek()
	if !ok {
		return nil, p.errAt(ErrInvalidNumber, "Invalid number literal", start, line, col)
	}
	if b == '0' {
		p.advanceByte()
		if nb, ok2 := p.peek(); ok2 && nb >= '0' && nb <= '9' {
			return nil, p.errAt(ErrInvalidNumber, "Leading zeros are not allowed in numbers", start, line, col)
		}
	} else if b >= '1' && b <= '9' {
		for {
			nb, ok2 := p.peek()
			if !ok2 || nb < '0' || nb > '9' {
				break
			}
			p.advanceByte()
		}
	} else {
		return nil, p.errAt(ErrInvalidNumber, "Invalid number literal", start, line, col)
	}

	if db, ok2 := p.peek(); ok2 && db == '.' {
		p.advanceByte()
		nb, ok3 := p.peek()
		if !ok3 || nb < '0' || nb > '9' {
			return nil, p.errAt(ErrInvalidNumber, "Expected digit after decimal point", start, line, col)
		}
		for {
			nb2, ok4 := p.peek()
			if !ok4 || nb2 < '0' || nb2 > '9' {
				break
			}
			p.advanceByte()
		}
	}

	if eb, ok2 := p.peek(); ok2 && (eb == 'e' || eb == 'E') {
		p.advanceByte()
		if sb, ok3 := p.peek(); ok3 && (sb == '+' || sb == '-') {
			p.advanceByte()
		}
		nb, ok4 := p.peek()
		if !ok4 || nb < '0' || nb > '9' {
			return nil, p.errAt(ErrInvalidNumber, "Expected digit in number exponent", start, line, col)
		}
		for {
			nb2, ok5 := p.peek()
			if !ok5 || nb2 < '0' || nb2 > '9' {
				break
			}
			p.advanceByte()
		}
	}

	if tb, ok2 := p.peek(); ok2 && tb != ' ' && tb != '\t' && tb != '\n' && tb != '\r' && tb != ']' && tb != '}' {
		return nil, p.errAt(ErrInvalidNumber, fmt.Sprintf("Invalid trailing character '%c' in number", tb), p.pos, p.line, p.col)
	}

	slice := p.input[start:p.pos]
	n, err := strconv.ParseFloat(slice, 64)
	if err != nil || !isFiniteFloat(n) {
		return nil, p.errAt(ErrInvalidNumber, fmt.Sprintf("Invalid number '%s'", slice), start, line, col)
	}
	return normalizeNumber(n), nil
}

func (p *parser) parseQuotedString() (string, *Error) {
	startOffset, startLine, startCol := p.pos, p.line, p.col
	p.advanceByte() // '"'
	var out strings.Builder

	for {
		b, ok := p.peek()
		if !ok {
			return "", p.errAt(ErrUnterminatedString, "Unterminated quoted string", startOffset, startLine, startCol)
		}
		if b == '"' {
			p.advanceByte()
			return out.String(), nil
		}
		if b == '\n' || b == '\r' {
			return "", p.errAt(ErrUnterminatedString, "Unterminated quoted string", startOffset, startLine, startCol)
		}
		if b < 0x20 {
			return "", p.err(ErrUnescapedControlChar, fmt.Sprintf("Unescaped control character 0x%02X in string", b))
		}
		if b == '\\' {
			p.advanceByte()
			esc, ok2 := p.advanceByte()
			if !ok2 {
				return "", p.errAt(ErrUnterminatedString, "Unterminated escape sequence", startOffset, startLine, startCol)
			}
			switch esc {
			case '"':
				out.WriteByte('"')
			case '\\':
				out.WriteByte('\\')
			case '/':
				out.WriteByte('/')
			case 'b':
				out.WriteByte('\b')
			case 'f':
				out.WriteByte('\f')
			case 'n':
				out.WriteByte('\n')
			case 'r':
				out.WriteByte('\r')
			case 't':
				out.WriteByte('\t')
			case 'u':
				code, err := p.parseHex4()
				if err != nil {
					return "", err
				}
				if code >= 0xD800 && code <= 0xDBFF {
					b0, ok0 := p.peek()
					b1, ok1 := p.peekAt(1)
					if !ok0 || !ok1 || b0 != '\\' || b1 != 'u' {
						return "", p.err(ErrInvalidEscape, "Unpaired high surrogate in \\u escape")
					}
					p.advanceByte()
					p.advanceByte()
					low, err := p.parseHex4()
					if err != nil {
						return "", err
					}
					if low < 0xDC00 || low > 0xDFFF {
						return "", p.err(ErrInvalidEscape, "Invalid low surrogate in \\u escape")
					}
					r := utf16.DecodeRune(rune(code), rune(low))
					out.WriteRune(r)
				} else if code >= 0xDC00 && code <= 0xDFFF {
					return "", p.err(ErrInvalidEscape, "Unexpected low surrogate in \\u escape")
				} else {
					out.WriteRune(rune(code))
				}
			default:
				return "", p.err(ErrInvalidEscape, fmt.Sprintf("Invalid string escape '\\%c'", esc))
			}
		} else {
			r, size := utf8.DecodeRuneInString(p.input[p.pos:])
			out.WriteRune(r)
			p.pos += size
			p.col++
		}
	}
}

func (p *parser) parseHex4() (uint16, *Error) {
	if p.pos+4 > len(p.input) {
		return 0, p.err(ErrInvalidEscape, "Incomplete \\uXXXX escape sequence")
	}
	slice := p.input[p.pos : p.pos+4]
	v, err := strconv.ParseUint(slice, 16, 16)
	if err != nil {
		return 0, p.err(ErrInvalidEscape, fmt.Sprintf("Invalid hex escape '\\u%s'", slice))
	}
	for i := 0; i < 4; i++ {
		p.advanceByte()
	}
	return uint16(v), nil
}

func (p *parser) resolveObjectMut(path []pathSegment, createMissing bool) (map[string]any, *Error) {
	if !p.hasRoot {
		return nil, p.err(ErrPathConflict, "Missing root value")
	}
	cur := p.root
	for _, seg := range path {
		if seg.key == "" && seg.cursor {
			arr, ok := cur.([]any)
			if !ok {
				return nil, p.err(ErrPathConflict, "Expected root array for cursor segment")
			}
			if len(arr) == 0 {
				return nil, p.err(ErrEmptyCursorTarget, "Root array cursor has no elements")
			}
			cur = arr[len(arr)-1]
			continue
		}

		obj, ok := cur.(map[string]any)
		if !ok {
			return nil, p.err(ErrPathConflict, fmt.Sprintf("Path segment '%s' conflicts with non-object", seg.key))
		}

		if seg.cursor {
			entry, exists := obj[seg.key]
			if !exists {
				return nil, p.err(ErrEmptyCursorTarget, fmt.Sprintf("Cursor target '%s' does not exist", seg.key))
			}
			arr, ok := entry.([]any)
			if !ok {
				return nil, p.err(ErrPathConflict, fmt.Sprintf("Cursor target '%s' is not an array", seg.key))
			}
			if len(arr) == 0 {
				return nil, p.err(ErrEmptyCursorTarget, fmt.Sprintf("Cursor target '%s[]' is empty", seg.key))
			}
			cur = arr[len(arr)-1]
		} else {
			entry, exists := obj[seg.key]
			if !exists {
				if !createMissing {
					return nil, p.err(ErrEmptyCursorTarget, fmt.Sprintf("Path segment '%s' does not exist", seg.key))
				}
				next := map[string]any{}
				obj[seg.key] = next
				cur = next
			} else {
				cur = entry
			}
		}
	}

	obj, ok := cur.(map[string]any)
	if !ok {
		return nil, p.err(ErrPathConflict, "Target path resolves to a non-object value")
	}
	return obj, nil
}

func (p *parser) ensureArrayAtPath(path []pathSegment) *Error {
	if len(path) == 0 {
		if _, ok := p.root.([]any); !ok {
			return p.err(ErrPathConflict, "Root is not an array")
		}
		return nil
	}
	parentPath := path[:len(path)-1]
	last := path[len(path)-1]
	parent, err := p.resolveObjectMut(parentPath, true)
	if err != nil {
		return err
	}
	existing, exists := parent[last.key]
	if !exists {
		parent[last.key] = []any{}
		return nil
	}
	if _, ok := existing.([]any); !ok {
		return p.err(ErrPathConflict, fmt.Sprintf("Path '%s' conflicts with existing non-array value", last.key))
	}
	return nil
}

func (p *parser) appendArrayAtPath(path []pathSegment, elem any) *Error {
	if len(path) == 0 {
		arr, ok := p.root.([]any)
		if !ok {
			return p.err(ErrPathConflict, "Root is not an array")
		}
		arr = append(arr, elem)
		p.root = arr
		return nil
	}
	parentPath := path[:len(path)-1]
	last := path[len(path)-1]
	parent, err := p.resolveObjectMut(parentPath, true)
	if err != nil {
		return err
	}
	existing, exists := parent[last.key]
	if !exists {
		parent[last.key] = []any{elem}
		return nil
	}
	arr, ok := existing.([]any)
	if !ok {
		return p.err(ErrPathConflict, fmt.Sprintf("Path '%s' conflicts with existing non-array value", last.key))
	}
	arr = append(arr, elem)
	parent[last.key] = arr
	return nil
}

func validateTypeHint(val any, tc TypeCode, nullable bool) string {
	if val == nil {
		if nullable {
			return ""
		}
		return "null is not allowed for non-nullable column"
	}
	var ok bool
	switch tc {
	case TypeInt:
		n, isNum := val.(float64)
		ok = isNum && math.Trunc(n) == n
	case TypeNumber:
		_, ok = val.(float64)
	case TypeString:
		_, ok = val.(string)
	case TypeBool:
		_, ok = val.(bool)
	case TypeArray:
		_, ok = val.([]any)
	case TypeObject:
		_, ok = val.(map[string]any)
	}
	if ok {
		return ""
	}
	return fmt.Sprintf("value does not match type hint %s", tc)
}

func formatPathDisplay(path []pathSegment) string {
	parts := make([]string, 0, len(path))
	for _, seg := range path {
		if seg.key == "" && seg.cursor {
			parts = append(parts, "[]")
		} else if seg.cursor {
			parts = append(parts, seg.key+"[]")
		} else {
			parts = append(parts, seg.key)
		}
	}
	return strings.Join(parts, ".")
}

func isASCIIAlpha(b byte) bool {
	return (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z')
}

func isASCIIAlphaNum(b byte) bool {
	return isASCIIAlpha(b) || (b >= '0' && b <= '9')
}

func isIdentStart(b byte) bool {
	return isASCIIAlpha(b) || b == '_'
}

func isKeyCont(b byte) bool {
	return isASCIIAlphaNum(b) || b == '_' || b == '-'
}

func isValCont(b byte) bool {
	return isASCIIAlphaNum(b) || b == '_' || b == '-' || b == '.' || b == '/' || b == ':'
}

func isBlobIDChar(b byte) bool {
	return isASCIIAlphaNum(b) || b == '_' || b == '-' || b == '.' || b == '/'
}
