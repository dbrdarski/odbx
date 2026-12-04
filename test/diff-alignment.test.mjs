import assert from "node:assert/strict";
import test from "node:test";
import { diff, Record, Tuple } from "odbx/helpers";
import { diff as legacyDiff } from "../src/diff-legacy.mjs";

const agrees = (before, after) => {
  const actual = diff(before, after);
  assert.deepEqual(actual, legacyDiff(before, after));
  return actual;
};

const sequences = (alphabet, maxLength) => {
  const result = [Tuple()];
  let level = [[]];
  for (let length = 1; length <= maxLength; length++) {
    level = level.flatMap(prefix => alphabet.map(value => [...prefix, value]));
    result.push(...level.map(values => Tuple(...values)));
  }
  return result;
};

test("alignment retains the earlier duplicate and the removal-first tie", () => {
  assert.deepEqual(agrees(Tuple(0, 0), Tuple(0)),
    ["#", [[1, ["-", 0]]]]);
  assert.deepEqual(agrees(Tuple(0), Tuple(0, 0)),
    ["#", [[1, ["+", 0]]]]);
  assert.deepEqual(agrees(Tuple(0, 1), Tuple(1, 0)),
    ["#", [[0, ["-", 0]], [2, ["+", 0]]]]);
});

test("an internal canonical identity does not force an expensive alignment", () => {
  const anchor = Record(Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [`k${i}`, 0])));
  const before = Tuple(anchor, Record({ ...anchor, k0: 1 }));
  const after = Tuple(Record({ ...anchor, k1: 1 }), anchor);

  assert.deepEqual(agrees(before, after), ["#", [
    [0, ["#", { k1: ["#", 0, 1] }]],
    [1, ["#", { k0: ["#", 1, 0] }]],
  ]]);
  assert.deepEqual(agrees(Tuple(0, 1, 2, 3, 4), Tuple(5, 6, 7, 8, 0)),
    ["#", [
      [0, ["#", 0, 5]], [1, ["#", 1, 6]], [2, ["#", 2, 7]],
      [3, ["#", 3, 8]], [4, ["#", 4, 0]],
    ]]);
});

test("a small edit and a neighbor shift preserve original indices in long Tuples", () => {
  const values = Array.from({ length: 1_000 }, (_, i) => i);
  const before = Tuple(...values);
  const changed = values.map((value, i) => i === 500 ? -1 : value);

  assert.deepEqual(agrees(before, Tuple(...changed)),
    ["#", [[500, ["#", 500, -1]]]]);
  assert.deepEqual(agrees(before, Tuple(...values.slice(1), 0)),
    ["#", [[0, ["-", 0]], [1_000, ["+", 0]]]]);
});

test("repeated canonical Records and Tuples keep nested changes granular", () => {
  const shared = Tuple(Record({ x: 1 }), Record({ x: 2 }));
  const a = Record({ label: "a", shared });
  const b = Record({ label: "b", shared });
  const c = Record({ label: "c", shared });

  assert.deepEqual(agrees(Tuple(a, b, a, b), Tuple(a, c, a, b)),
    ["#", [[1, ["#", { label: ["#", "b", "c"] }]]]]);
  assert.deepEqual(agrees(Tuple(a, b, a), Tuple(a, a)),
    ["#", [[1, ["-", b]]]]);
  assert.deepEqual(agrees(Tuple(shared, shared), Tuple(shared)),
    ["#", [[1, ["-", shared]]]]);

  const row = Tuple(0, 1, 2, 3);
  const edited = Tuple(0, 1, -1, 3);
  assert.deepEqual(agrees(Tuple(row, row, row), Tuple(row, edited, row)),
    ["#", [[1, ["#", [[2, ["#", 2, -1]]]]]]]);

  // The feasible score (4) equals the cheapest removal-plus-insertion bound.
  // Equality at that boundary must remain exact, including traceback ties.
  assert.deepEqual(agrees(Tuple(Record(), 0), Tuple(Record({ x: 0 }), 0)),
    ["#", [[0, ["#", { x: ["+", 0] }]]]]);
});

test("returned payloads retain canonical identity and deltas are fresh", () => {
  const removed = Record({ id: "removed" });
  const inserted = Tuple("inserted");
  const deletion = agrees(Tuple(removed), Tuple());
  const insertion = agrees(Tuple(), Tuple(inserted));
  const replacement = agrees(removed, inserted);

  assert.equal(deletion[1][0][1][1], removed);
  assert.equal(insertion[1][0][1][1], inserted);
  assert.equal(replacement[1], removed);
  assert.equal(replacement[2], inserted);

  const before = Tuple(Record({ x: 0 }));
  const after = Tuple(Record({ x: 1 }));
  const first = diff(before, after);
  first[1][0][1][1].x[2] = "mutated output";
  assert.deepEqual(diff(before, after), ["#", [[0, ["#", { x: ["#", 0, 1] }]]]]);
  const repeated = agrees(Tuple(before[0], before[0]), Tuple(after[0], after[0]));
  assert.notEqual(repeated[1][0][1], repeated[1][1][1]);
  repeated[1][0][1][1].x[2] = "changed one occurrence";
  assert.deepEqual(repeated[1][1][1], ["#", { x: ["#", 0, 1] }]);
  const equal = diff(before, before);
  assert.equal(equal, diff(after, after));
  assert.equal(Object.isFrozen(equal), true);
});

test("Record key order, prototype fields, NaN and signed zero are preserved", () => {
  const before = Record({ 10: 0, 2: 0, ["__proto__"]: Tuple(NaN, -0), z: 0 });
  const after = Record({ 10: 1, 2: 1, ["__proto__"]: Tuple(NaN, 0, false), a: 1 });
  const fields = agrees(before, after)[1];

  assert.equal(Object.getPrototypeOf(fields), Object.prototype);
  assert.equal(Object.hasOwn(fields, "__proto__"), true);
  assert.deepEqual(Object.keys(fields), ["2", "10", "__proto__", "a", "z"]);
  assert.deepEqual(fields.__proto__, ["#", [[2, ["+", false]]]]);
  assert.equal(diff(NaN, NaN), diff(-0, 0));
});

test("unsafe structural integer costs retain the original Number behavior", () => {
  // Only 54 distinct containers, but the expanded structural mass exceeds
  // Number.MAX_SAFE_INTEGER. Do not expand or serialize this shared DAG.
  let enormous = 0;
  for (let depth = 0; depth < 54; depth++) enormous = Tuple(enormous, enormous);

  const before = Tuple(enormous, 0, 1);
  const after = Tuple(Record(), 2, 3);
  const delta = agrees(before, after);
  assert.equal(delta[1].some(([, child]) => child[1] === enormous), true);
  agrees(Tuple(enormous, 0), Tuple(1, enormous));
  assert.deepEqual(diff(Tuple(0), Tuple(1)), ["#", [[0, ["#", 0, 1]]]]);
});

test("all primitive sequences through length four match the original deltas", () => {
  const tuples = sequences([0, 1, 2], 4);
  assert.equal(tuples.length, 121);
  for (const before of tuples) {
    for (const after of tuples) agrees(before, after);
  }
});

test("small mixed nested sequences match the original deltas", () => {
  const shared = Tuple(0, 1);
  const alphabet = [NaN, 0, false, Record(), Record({ x: 0 }), Record({ x: 1 }), shared];
  const tuples = sequences(alphabet, 2);
  assert.equal(tuples.length, 57);
  for (const before of tuples) {
    for (const after of tuples) agrees(before, after);
  }
});
