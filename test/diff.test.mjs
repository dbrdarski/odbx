import assert from "node:assert/strict";
import test from "node:test";
import { diff, Record, Tuple } from "odbx/helpers";

test("diff skips equal canonical values and NaN", () => {
  assert.deepEqual(diff(NaN, NaN), ["="]);
  assert.deepEqual(diff(Tuple(NaN), Tuple(NaN)), ["="]);
  assert.deepEqual(diff(Record({ value: NaN }), Record({ value: NaN })), ["="]);
  assert.deepEqual(diff(-0, 0), ["="]);
  assert.deepEqual(diff(false, true), ["#", false, true]);
});

test("diff reports only changed Record fields in a plain object", () => {
  const shared = Tuple("unchanged");
  const before = Record({ removed: null, nested: Tuple("a"), shared, nan: NaN });
  const after = Record({ added: false, nested: Tuple("a", "b"), shared, nan: NaN });
  const delta = diff(before, after);

  assert.deepEqual(delta, ["#", {
    added: ["+", false],
    nested: ["#", [[1, ["+", "b"]]]],
    removed: ["-", null],
  }]);
  assert.equal(Object.getPrototypeOf(delta[1]), Object.prototype);
  assert.equal(delta[1] instanceof Record, false);
  assert.equal(delta[1].nested[1] instanceof Tuple, false);
  assert.deepEqual(diff(Record(), Record({ value: null })),
    ["#", { value: ["+", null] }]);
});

test("diff treats __proto__ as an ordinary Record field", () => {
  const before = Record({ ["__proto__"]: 1 });
  const after = Record({ ["__proto__"]: 2 });
  const fields = diff(before, after)[1];

  assert.equal(Object.getPrototypeOf(fields), Object.prototype);
  assert.equal(Object.hasOwn(fields, "__proto__"), true);
  assert.deepEqual(fields.__proto__, ["#", 1, 2]);
});

test("diff uses original Tuple indices for changes and tails", () => {
  assert.deepEqual(diff(Tuple("a", "b"), Tuple("x", "b")),
    ["#", [[0, ["#", "a", "x"]]]]);
  assert.deepEqual(diff(Tuple("a"), Tuple("a", "b", "c")),
    ["#", [[1, ["+", "b"]], [1, ["+", "c"]]]]);
  assert.deepEqual(diff(Tuple("a", "b", "c"), Tuple("a")),
    ["#", [[1, ["-", "b"]], [2, ["-", "c"]]]]);
});

test("diff aligns shifted Tuple values", () => {
  const values = Array.from({ length: 100 }, (_, index) => index);
  const large = Record(Object.fromEntries(values.map(i => [`k${i}`, i])));

  assert.deepEqual(diff(Tuple(...values), Tuple(...values.slice(1))),
    ["#", [[0, ["-", 0]]]]);
  assert.deepEqual(diff(Tuple(...values.slice(1)), Tuple(...values)),
    ["#", [[0, ["+", 0]]]]);
  assert.deepEqual(diff(Tuple(...values), Tuple(...values.slice(1), 0)),
    ["#", [[0, ["-", 0]], [100, ["+", 0]]]]);
  assert.deepEqual(diff(Tuple(large, 2), Tuple(2, large)),
    ["#", [[0, ["+", 2]], [1, ["-", 2]]]]);
});

test("diff keeps the cheapest granular edits across a shared identity", () => {
  const anchor = Record(Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [`k${i}`, 0])));
  const before = Tuple(anchor, Record({ ...anchor, k0: 1 }));
  const after = Tuple(Record({ ...anchor, k1: 1 }), anchor);

  assert.deepEqual(diff(before, after), ["#", [
    [0, ["#", { k1: ["#", 0, 1] }]],
    [1, ["#", { k0: ["#", 1, 0] }]],
  ]]);
});

test("diff keeps the old alignment when structural mass is unsafe", () => {
  const enormous = Array.from({ length: 54 }).reduce(value => Tuple(value, value), 0);

  assert.deepEqual(diff(Tuple(enormous, 0), Tuple(1, enormous)),
    ["#", [[0, ["+", 1]], [1, ["-", 0]]]]);
});

test("diff aligns long Tuple removals without stack overflow", () => {
  const length = 12_000;
  const values = Array.from({ length }, (_, index) => index);
  const changes = diff(Tuple(...values), Tuple())[1];

  assert.equal(changes.length, length);
  assert.deepEqual(changes[0], [0, ["-", 0]]);
  assert.deepEqual(changes.at(-1), [length - 1, ["-", length - 1]]);
});

test("diff keeps aligned Records and Tuples granular", () => {
  assert.deepEqual(diff(Tuple(Record({ a: 1 })), Tuple(Record({ a: 2 }))),
    ["#", [[0, ["#", { a: ["#", 1, 2] }]]]]);
  assert.deepEqual(diff(Tuple(Record()), Tuple(Record({ a: 1, b: 2, c: 3 }))),
    ["#", [[0, ["#", { a: ["+", 1], b: ["+", 2], c: ["+", 3] }]]]]);
  assert.deepEqual(
    diff(Tuple(Record({ page: Tuple("a", "b") })),
      Tuple(Record({ page: Tuple("x", "a", "b") }))),
    ["#", [[0, ["#", { page: ["#", [[0, ["+", "x"]]]] }]]]]
  );
});

test("diff keeps insert order and the earlier duplicate match", () => {
  assert.deepEqual(diff(Tuple("a", "c"), Tuple("a", "b", "d", "c")),
    ["#", [[1, ["+", "b"]], [1, ["+", "d"]]]]);
  assert.deepEqual(diff(Tuple("a", "a"), Tuple("a")),
    ["#", [[1, ["-", "a"]]]]);
});

test("diff retains both original values when their kinds differ", () => {
  const before = Tuple("old");
  const after = Record({ value: "new" });
  const delta = diff(before, after);

  assert.deepEqual(delta, ["#", before, after]);
  assert.equal(delta[1], before);
  assert.equal(delta[2], after);
});
