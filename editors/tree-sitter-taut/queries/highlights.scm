; TAUT v1.1 Tree-sitter highlight queries
; Verified 1:1 against editors/tree-sitter-taut/src/node-types.json

(directive
  "%" @punctuation.special
  name: (directive_name) @preproc)

(eof_sentinel) @keyword

(root_value
  "@=" @operator)

(hash_definition
  "$" @punctuation.special
  id: (hash_id) @constant.builtin)
(hash_reference) @constant.builtin

(section_header
  "@" @punctuation.special
  path: (path) @title)

(table_header
  "@" @punctuation.special
  path: (path)? @title)

(patch_delete_section
  "@" @punctuation.special
  path: (path) @title
  "~" @operator)

(array_cursor) @punctuation.bracket
(tail_cursor) @punctuation.special
(table_resume) @punctuation.special

(column_name) @property
(column_pk) @operator
(column_type) @type.builtin
(column_nullable) @operator

(key_value
  key: (key) @property)
(inline_pair
  key: (key) @property)

(patch_delete_key
  "~" @operator
  key: (_) @property)
(patch_delete_row
  "~" @operator)

(count_pair
  path: (path) @title
  "=" @operator
  count: (count_int) @number)

(string) @string
(escape_sequence) @string.escape
(bare_string) @string
(multiline_string
  "|" @punctuation.special)
(multiline_line) @string

(number) @number
(boolean) @boolean
(null) @constant.builtin
(absent) @operator
(blob_reference) @link_uri

["[" "]" "{" "}"] @punctuation.bracket
[":" "."] @punctuation.delimiter
