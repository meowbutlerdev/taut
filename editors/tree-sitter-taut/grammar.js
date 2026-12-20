/**
 * @file Tree-sitter grammar for TAUT (Token-Aligned Unified Text, Spec v1.1)
 * @author meowbutlerdev
 * @license MIT
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

module.exports = grammar({
  name: 'taut',

  // Horizontal whitespace only; newlines are significant line terminators.
  // ADR-0003: Zero comments in TAUT core format.
  extras: _ => [/[ \t]+/],

  // Ensures `true`, `false`, and `null` only match full bare_string tokens
  // (e.g. `true-story` or `null.v2` remain bare_string).
  word: $ => $.bare_string,

  rules: {
    document: $ => seq(
      repeat(choice(
        $.directive,
        $.hash_definition,
        $.root_value,
        $.key_value,
        $.patch_delete_key,
        $._nl,
      )),
      repeat(choice(
        $.table_section,
        $.patch_delete_section,
        $.section,
        $.eof_sentinel,
      )),
    ),

    // =========================================================================
    // Layer 2: Envelope Directives (%v 1, %mode patch, %count users=2, ...)
    // =========================================================================
    directive: $ => choice(
      seq(
        '%',
        field('name', alias(token.immediate(seq('count', /[ \t]+/)), $.directive_name)),
        field('value', $.count_pair),
        $._nl,
      ),
      seq(
        '%',
        field('name', $.directive_name),
        field('value', $._inline_value),
        $._nl,
      ),
    ),

    directive_name: _ => token.immediate(/[A-Za-z_][A-Za-z0-9_-]*/),

    count_pair: $ => seq(
      field('path', alias($._count_path, $.path)),
      token.immediate('='),
      field('count', $.count_int),
    ),

    _count_path: $ => choice(
      seq(
        alias('[]', $.array_cursor),
        repeat(seq(token.immediate('.'), $.path_segment)),
      ),
      seq(
        alias($._leading_path_segment, $.path_segment),
        repeat(seq(token.immediate('.'), $.path_segment)),
      ),
    ),

    _leading_path_segment: $ => seq(
      choice($.bare_key, $.string),
      optional($.array_cursor),
    ),

    count_int: _ => token.immediate(/0|[1-9][0-9]*/),

    // =========================================================================
    // Layer 1 (Core): Value Interning Dictionary ($hash "...")
    // =========================================================================
    hash_definition: $ => seq(
      '$',
      field('id', $.hash_id),
      field('value', $.string),
      $._nl,
    ),

    hash_id: _ => token.immediate(/[0-9a-z][0-9a-z]+/),

    // =========================================================================
    // Root Scalar / Inline / Multiline Value (@= ...)
    // =========================================================================
    root_value: $ => choice(
      seq('@=', field('value', $._inline_value), $._nl),
      seq('@=', field('value', $.multiline_string)),
    ),

    // =========================================================================
    // Structural Sections: Object (@path, @path[], @path[.], @[], @[.])
    //                      Table  (@path[cols], @[cols], @path[+], @[+])
    //                      Patch  (@path ~)
    // =========================================================================
    table_section: $ => seq(
      $.table_header,
      repeat(choice(
        $.patch_delete_row,
        $.table_row,
        $._nl,
      )),
    ),

    table_header: $ => seq(
      '@',
      optional(field('path', $.path)),
      choice(
        seq(
          token.immediate('['),
          repeat1($.column_definition),
          ']',
        ),
        field('resume', alias(token.immediate('[+]'), $.table_resume)),
      ),
      $._nl,
    ),

    column_definition: $ => seq(
      field('name', alias($.key, $.column_name)),
      optional(field('pk', alias(token.immediate('!'), $.column_pk))),
      optional(seq(
        token.immediate(':'),
        field('type', alias(token.immediate(/[insbao]/), $.column_type)),
        optional(field('nullable', alias(token.immediate('?'), $.column_nullable))),
      )),
    ),

    table_row: $ => seq(
      repeat1($.table_cell),
      $._nl,
    ),

    table_cell: $ => choice(
      $.absent,
      $._inline_value,
    ),

    absent: _ => '~',

    patch_delete_section: $ => seq(
      '@',
      field('path', $.path),
      '~',
      $._nl,
    ),

    section: $ => seq(
      $.section_header,
      repeat(choice(
        $.key_value,
        $.patch_delete_key,
        $._nl,
      )),
    ),

    section_header: $ => seq(
      '@',
      field('path', $.path),
      $._nl,
    ),

    // Path: supports @a.b, @"api.v2".tls, @orders[], @orders[].items,
    //       @events[.], @events[.].meta, @[], @[].meta, @[.], @[.].child
    path: $ => choice(
      seq(
        choice($.array_cursor, $.tail_cursor),
        repeat(seq(token.immediate('.'), $.path_segment)),
      ),
      seq(
        $.path_segment,
        repeat(seq(token.immediate('.'), $.path_segment)),
      ),
    ),

    path_segment: $ => seq(
      $._immediate_key,
      optional(choice($.array_cursor, $.tail_cursor)),
    ),

    array_cursor: _ => token.immediate('[]'),
    tail_cursor: _ => token.immediate('[.]'),

    // =========================================================================
    // Object Key-Value Lines & Lossless "|" Multiline Strings
    // =========================================================================
    key_value: $ => choice(
      seq(field('key', $.key), field('value', $._inline_value), $._nl),
      seq(field('key', $.key), field('value', $.multiline_string)),
    ),

    multiline_string: $ => seq(
      '|',
      $._nl,
      repeat1(seq($.multiline_line, $._nl)),
    ),

    multiline_line: _ => token(seq('|', /[^\r\n]*/)),

    // =========================================================================
    // Layer 2: Patch Deletion Lines (~key, ~pk1 pk2)
    // =========================================================================
    patch_delete_key: $ => seq(
      '~',
      field('key', $._immediate_key),
      $._nl,
    ),

    patch_delete_row: $ => seq(
      '~',
      field('pk', $._immediate_scalar_pk),
      repeat(field('pk', $._scalar_pk)),
      $._nl,
    ),

    _immediate_scalar_pk: $ => choice(
      $._immediate_string,
      alias(token.immediate(/-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/), $.number),
      alias(token.immediate(/\$[0-9a-z][0-9a-z]+/), $.hash_reference),
      alias(token.immediate(/[A-Za-z_][A-Za-z0-9_.\/:-]*/), $.bare_string),
    ),

    _scalar_pk: $ => choice(
      $.string,
      $.number,
      $.hash_reference,
      $.boolean,
      $.null,
      $.bare_string,
    ),

    // =========================================================================
    // Inline Values (1-byte LL(1) dispatch)
    // =========================================================================
    _inline_value: $ => choice(
      $.string,
      $.number,
      $.inline_array,
      $.inline_object,
      $.hash_reference,
      $.blob_reference,
      $.boolean,
      $.null,
      $.bare_string,
    ),

    inline_array: $ => seq(
      '[',
      repeat($._inline_value),
      ']',
    ),

    inline_object: $ => seq(
      '{',
      repeat($.inline_pair),
      '}',
    ),

    inline_pair: $ => seq(
      field('key', $.key),
      field('value', $._inline_value),
    ),

    hash_reference: _ => token(/\$[0-9a-z][0-9a-z]+/),

    blob_reference: _ => token(
      /&[A-Za-z_][A-Za-z0-9_-]*:[A-Za-z0-9_.\-\/]+(?:;[A-Za-z_][A-Za-z0-9_-]*=[A-Za-z0-9_.\-\/]+)*/
    ),

    // =========================================================================
    // Lexical Primitives
    // =========================================================================
    key: $ => choice($.bare_key, $.string),

    _immediate_key: $ => choice(
      alias(token.immediate(/[A-Za-z_][A-Za-z0-9_-]*/), $.bare_key),
      $._immediate_string,
    ),

    bare_key: _ => /[A-Za-z_][A-Za-z0-9_-]*/,

    boolean: _ => choice('true', 'false'),

    null: _ => 'null',

    bare_string: _ => /[A-Za-z_][A-Za-z0-9_.\/:-]*/,

    number: _ => token(/-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/),

    string: $ => seq(
      '"',
      repeat(choice(
        $.string_content,
        $.escape_sequence,
      )),
      '"',
    ),

    _immediate_string: $ => alias($._immediate_string_inner, $.string),

    _immediate_string_inner: $ => seq(
      token.immediate('"'),
      repeat(choice(
        $.string_content,
        $.escape_sequence,
      )),
      '"',
    ),

    string_content: _ => token.immediate(prec(1, /[^"\\\x00-\x1f]+/)),

    escape_sequence: _ => token.immediate(seq(
      '\\',
      choice(
        /["\\/bfnrt]/,
        /u[0-9a-fA-F]{4}/,
      ),
    )),

    eof_sentinel: $ => seq(token('@.'), repeat($._nl)),

    _nl: _ => /\r?\n/,
  },
});
