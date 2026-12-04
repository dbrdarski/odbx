import { Record, Tuple } from '../src/values.mjs';

// Canonical fixture construction is deliberately outside every timed region.
// No fixture contains mutated canonical values or mocked Record/Tuple classes.
export function getFixtures() {
  const fixtures = [];
  const add = (name, before, after, description, tags = []) =>
    fixtures.push({ name, before, after, description, tags });
  const sequence = Array.from({ length: 1000 }, (_, i) => i);
  const base = Tuple(...sequence);
  const replace = (values, at, value) => values.map((x, i) => i === at ? value : x);

  add('canonical_equal_1000', base, Tuple(...sequence),
    'Independent construction returns the same canonical Tuple.', ['identity', 'primitive']);
  add('primitive_middle_change_1000', base, Tuple(...replace(sequence, 500, -1)),
    'One primitive replacement at original index 500.', ['primitive', 'small-edit']);
  add('primitive_first_change_1000', base, Tuple(...replace(sequence, 0, -1)),
    'One primitive replacement at the first index.', ['primitive', 'small-edit']);
  add('primitive_last_change_1000', base, Tuple(...replace(sequence, 999, -1)),
    'One primitive replacement at the last index.', ['primitive', 'small-edit']);
  add('primitive_front_insert_1000', base, Tuple(-1, ...sequence),
    'Insert before 1000 unchanged primitive values.', ['primitive', 'insert', 'small-edit']);
  add('primitive_front_remove_1000', base, Tuple(...sequence.slice(1)),
    'Remove the first of 1000 unchanged primitive values.', ['primitive', 'remove', 'small-edit']);
  add('primitive_rotate_1000', base, Tuple(...sequence.slice(1), sequence[0]),
    'Move the first primitive to the end; two gaps win over many replacements.', ['primitive', 'move']);
  add('primitive_two_distant_changes_1000', base,
    Tuple(...replace(replace(sequence, 1, -1), 998, -2)),
    'Two primitive replacements separated by 996 unchanged values.', ['primitive', 'small-edit']);
  add('primitive_all_different_300', Tuple(...sequence.slice(0, 300)),
    Tuple(...sequence.slice(0, 300).map(x => x + 2000)),
    'Every primitive changes; no identity matches exist.', ['primitive', 'dense']);
  add('primitive_reverse_250', Tuple(...sequence.slice(0, 250)),
    Tuple(...sequence.slice(0, 250).reverse()),
    'Reverse 250 unique primitive values.', ['primitive', 'dense', 'move']);

  const repeated = Array.from({ length: 1000 }, () => 'a');
  add('repeated_delete_1000', Tuple(...repeated), Tuple(...repeated.slice(1)),
    '1000 identical primitives become 999; tie rules remove the final occurrence.', ['primitive', 'repeat', 'tie']);
  const alternating = sequence.map(i => i % 2);
  add('repeated_alternating_change_1000', Tuple(...alternating),
    Tuple(...replace(alternating, 500, 7)),
    'A single changed primitive inside a repeated alternating sequence.', ['primitive', 'repeat', 'small-edit']);

  const sharedPayload = Tuple(...Array.from({ length: 24 }, (_, i) => Record({ x: i, label: `p${i}` })));
  const sharedMeta = Record({ section: 'body', payload: sharedPayload });
  const records = Array.from({ length: 200 }, (_, i) =>
    Record({ id: i, text: `row ${i}`, meta: sharedMeta }));
  add('nested_record_leaf_change_200', Tuple(...records),
    Tuple(...replace(records, 100, Record({ ...records[100], text: 'edited row' }))),
    'One Record field changes; all 200 Records share a 24-Record nested payload.', ['nested', 'record', 'sharing', 'small-edit']);

  const palette = Array.from({ length: 8 }, (_, i) =>
    Record({ kind: i, details: Record({ group: i % 2, payload: sharedPayload }) }));
  const repeatedRecords = Array.from({ length: 300 }, (_, i) => palette[i % palette.length]);
  add('repeated_nested_records_300', Tuple(...repeatedRecords),
    Tuple(...replace(repeatedRecords, 150,
      Record({ ...repeatedRecords[150], details: Record({ ...repeatedRecords[150].details, group: 99 }) }))),
    'One leaf edit in 300 Records drawn from eight canonical values.', ['nested', 'record', 'repeat', 'sharing']);

  const rows = Array.from({ length: 100 }, (_, i) =>
    Tuple(...Array.from({ length: 20 }, (_, j) => i * 20 + j)));
  const changedRow = Tuple(...replace([...rows[50]], 10, -1));
  add('nested_tuples_100x20', Tuple(...rows), Tuple(...replace(rows, 50, changedRow)),
    'One primitive edit in a 100-by-20 nested Tuple; off-diagonal rows are distinct.', ['nested', 'tuple', 'small-edit', 'expensive']);

  const tuplePalette = Array.from({ length: 4 }, (_, i) =>
    Tuple(...Array.from({ length: 8 }, (_, j) => i * 8 + j)));
  const repeatedTuples = Array.from({ length: 120 }, (_, i) => tuplePalette[i % 4]);
  add('repeated_nested_tuples_120x8', Tuple(...repeatedTuples),
    Tuple(...replace(repeatedTuples, 60, Tuple(...replace([...tuplePalette[0]], 4, -1)))),
    'One primitive edit in 120 nested Tuples drawn from four canonical values.', ['nested', 'tuple', 'repeat']);

  const heavy = Record(Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`k${i}`, i])));
  add('weighted_heavy_move', Tuple(heavy, 2), Tuple(2, heavy),
    'Moving a heavy canonical Record past a primitive favors insertion and removal of the primitive.', ['nested', 'weight', 'move']);
  const mixedPalette = [NaN, 0, false, null, 'x', palette[0], tuplePalette[0]];
  const mixed = Array.from({ length: 210 }, (_, i) => mixedPalette[i % mixedPalette.length]);
  add('mixed_repeated_values_210', Tuple(...mixed), Tuple(...replace(mixed, 105, 'changed')),
    'Repeated primitives, NaN, canonical Records and Tuples with one changed value.', ['nested', 'repeat', 'nan', 'mixed']);
  add('remove_all_12000', Tuple(...Array.from({ length: 12000 }, (_, i) => i)), Tuple(),
    'Original stack-safety case: remove 12000 values.', ['boundary', 'remove']);
  return fixtures;
}

// Small cases are also used to verify exact tie-breaking and delta semantics.
export function getAdversarialCases() {
  const large = Record(Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`k${i}`, i])));
  const a = Record({ a: 0, shared: Tuple('shared', Record({ x: 1 })) });
  const b = Record({ a: 1, shared: a.shared });
  const anchor = Record(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`k${i}`, 0])));
  const anchorLeft = Record({ ...anchor, k0: 1 });
  const anchorRight = Record({ ...anchor, k1: 1 });
  let enormousDag = 0;
  for (let depth = 0; depth < 54; depth++) enormousDag = Tuple(enormousDag, enormousDag);
  const cases = [
    ['empty', Tuple(), Tuple()],
    ['earliest_duplicate', Tuple('a', 'a'), Tuple('a')],
    ['suffix_duplicate_insertion', Tuple('a'), Tuple('a', 'a')],
    ['suffix_tie', Tuple('b', 'a'), Tuple('a', 'a')],
    ['alternating_shift', Tuple('a', 'b', 'a', 'b'), Tuple('b', 'a', 'b', 'a')],
    ['original_insert_order', Tuple('a', 'c'), Tuple('a', 'b', 'd', 'c')],
    ['heavy_move', Tuple(large, 2), Tuple(2, large)],
    ['nested_repeated_remove', Tuple(a, b, a), Tuple(a, a)],
    ['nested_repeated_insert', Tuple(a, a), Tuple(a, b, a)],
    ['empty_records_vs_populated', Tuple(Record()), Tuple(Record({ a: 1, b: 2, c: 3 }))],
    ['nested_granularity', Tuple(Record({ page: Tuple('a', 'b') })), Tuple(Record({ page: Tuple('x', 'a', 'b') }))],
    ['nan_and_zero', Tuple(NaN, -0, false, null), Tuple(NaN, 0, true, null)],
    ['record_proto_key', Record({ ['__proto__']: Tuple(1), constructor: 2 }), Record({ ['__proto__']: Tuple(2), constructor: 2 })],
    ['record_numeric_keys', Record({ 10: 'a', 2: 'b', x: 1 }), Record({ 10: 'c', 2: 'd', y: 1 })],
    ['type_change', Tuple(1), Record({ a: 1 })],
    ['replace_tuple_with_record', Tuple(Tuple(1)), Tuple(Record({ a: 1 }))],
    ['remove_heavy_tail', Tuple(a, large), Tuple(a)],
    ['insert_heavy_head', Tuple(a), Tuple(large, a)],
    ['unique_internal_identity_is_not_an_anchor', Tuple(anchor, anchorLeft), Tuple(anchorRight, anchor)],
    ['unique_primitive_anchor_is_not_minimal', Tuple(0, 1, 2, 3, 4), Tuple(5, 6, 7, 8, 0)],
    ['dag_mass_exceeds_safe_integer', Tuple(enormousDag, 0, 1), Tuple(Record(), 2, 3)],
    ['dag_mass_heavy_identity_move', Tuple(enormousDag, 0), Tuple(1, enormousDag)],
  ];
  return cases.map(([name, before, after]) => ({ name, before, after }));
}
