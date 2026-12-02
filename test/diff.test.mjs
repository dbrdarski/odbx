import assert from "node:assert/strict";
import test from "node:test";
import { diff, Record, Tuple } from "odbx/helpers";

test("diff skips equal canonical values and NaN", () => {
  assert.equal(diff(NaN, NaN), null);
  assert.equal(diff(Tuple(NaN), Tuple(NaN)), null);
  assert.equal(diff(Record({ value: NaN }), Record({ value: NaN })), null);
  assert.equal(diff(-0, 0), null);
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

test("diff uses original Tuple indices for positional changes and tails", () => {
  assert.deepEqual(diff(Tuple("a", "b"), Tuple("x", "b")),
    ["#", [[0, ["#", "a", "x"]]]]);
  assert.deepEqual(diff(Tuple("a"), Tuple("a", "b", "c")),
    ["#", [[1, ["+", "b"]], [1, ["+", "c"]]]]);
  assert.deepEqual(diff(Tuple("a", "b", "c"), Tuple("a")),
    ["#", [[1, ["-", "b"]], [2, ["-", "c"]]]]);
});

test("diff retains both original values when their kinds differ", () => {
  const before = Tuple("old");
  const after = Record({ value: "new" });
  const delta = diff(before, after);

  assert.deepEqual(delta, ["#", before, after]);
  assert.equal(delta[1], before);
  assert.equal(delta[2], after);
});
