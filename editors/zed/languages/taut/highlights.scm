; TAUT v1.1 Tree-sitter highlight queries
; Paired with tree-sitter-taut grammar

(directive_name) @keyword.directive
(eof_sentinel) @keyword.control

(hash_definition
  id: (hash_id) @constant.builtin)
(hash_reference) @constant.builtin

(section_header
  path: (path) @title)
(table_header
  path: (path) @title)
(column_name) @property
(column_pk) @operator
(column_type) @type

(key_value
  key: (key) @property)

(string) @string
(multiline_line) @string
(number) @number
(boolean) @boolean
(null) @constant.builtin
(absent) @operator
(blob_reference) @string.special.url

["[" "]" "@"] @punctuation.bracket
