import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { dirname, resolve } from 'node:path';
import { inspect } from 'node:util';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Record, Tuple } from '../src/values.mjs';
import { diff as reference } from '../src/diff-legacy.mjs';
import { diff } from '../src/diff.mjs';
import { getFixtures, getAdversarialCases } from './diff-fixtures.mjs';

const equal = (a, b) => a === b || (Number.isNaN(a) && Number.isNaN(b));

// Deep value equality alone would miss accidental copying of canonical payloads.
function samePayloads(actual, expected) {
  const [op, payload] = expected;
  if (op === '=') {
    assert.equal(Object.isFrozen(actual), true, 'equal delta must be frozen');
    return;
  }
  if (op === '+' || op === '-') {
    assert.strictEqual(actual[1], payload);
    return;
  }
  if (expected.length === 3) {
    assert.strictEqual(actual[1], payload);
    assert.strictEqual(actual[2], expected[2]);
    return;
  }
  if (Array.isArray(payload)) {
    assert.strictEqual(Object.getPrototypeOf(actual[1]), Array.prototype);
    for (let i = 0; i < payload.length; i++) samePayloads(actual[1][i][1], payload[i][1]);
  } else {
    assert.strictEqual(Object.getPrototypeOf(actual[1]), Object.prototype);
    assert.deepStrictEqual(Object.keys(actual[1]), Object.keys(payload));
    for (const key of Object.keys(payload)) samePayloads(actual[1][key], payload[key]);
  }
}

// Apply changes against original Tuple indices (insertions do not consume input).
function applyDelta(before, delta) {
  if (delta[0] === '=') return before;
  if (delta[0] === '+') return delta[1];
  if (delta.length === 3) return delta[2];
  const changes = delta[1];
  if (before instanceof Tuple) {
    const result = [];
    let source = 0;
    for (const [index, child] of changes) {
      assert.equal(index >= source, true, 'Tuple changes must use monotonically consumed original indices');
      while (source < index) result.push(before[source++]);
      if (child[0] === '+') result.push(child[1]);
      else if (child[0] === '-') source++;
      else result.push(applyDelta(before[source++], child));
    }
    while (source < before.length) result.push(before[source++]);
    return Tuple(...result);
  }
  const entries = new Map(Object.entries(before));
  for (const key of Object.keys(changes)) {
    const child = changes[key];
    if (child[0] === '-') entries.delete(key);
    else entries.set(key, applyDelta(before[key], child));
  }
  return Record(Object.fromEntries(entries));
}

function mulberry32(seed) {
  return () => {
    let n = seed += 0x6D2B79F5;
    n = Math.imul(n ^ (n >>> 15), n | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

function sequences(alphabet, maxLength) {
  const result = [Tuple()];
  let layer = [[]];
  for (let length = 1; length <= maxLength; length++) {
    const next = [];
    for (const prefix of layer) for (const value of alphabet) next.push([...prefix, value]);
    for (const values of next) result.push(Tuple(...values));
    layer = next;
  }
  return result;
}

const arg = (name, fallback) => {
  const found = process.argv.find(value => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : fallback;
};
const quick = process.argv.includes('--quick');
const skipFixtures = process.argv.includes('--skip-fixtures');
const seed = Number(arg('seed', '1592594996'));
const randomCount = Number(arg('random', quick ? '300' : '4000'));
const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, arg('output', 'benchmark-results/diff-validation.json'));
if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('--seed must be an unsigned 32-bit integer');
if (!Number.isSafeInteger(randomCount) || randomCount < 0) throw Error('--random must be a nonnegative integer');
const sourceFiles = ['src/diff.mjs', 'src/tuple-alignment.mjs', 'src/diff-legacy.mjs',
  'src/values.mjs', 'scripts/diff-fixtures.mjs', 'scripts/validate-diff.mjs'];
const hashSources = async () => Object.fromEntries(await Promise.all(sourceFiles.map(async path =>
  [path, createHash('sha256').update(await readFile(resolve(root, path))).digest('hex')])));
const sourceHashes = await hashSources();
const started = performance.now();
const report = {
  status: 'running', seed, node: process.version, invoked: process.argv.slice(2),
  startedAt: new Date().toISOString(), candidate: 'optimized', reference: 'legacy',
  referenceCommit: 'e23e17dfee3b09e0137260b24612125847c67781', sourceHashes,
  checks: {}, comparisons: 0,
  criteria: ['deepStrictEqual full delta', 'canonical payload reference identity',
    'plain delta container prototypes and key order', 'frozen equality singleton',
    'replay to canonical target identity'],
};
let currentCase;

function check(before, after, label) {
  currentCase = { label, before, after };
  const expected = reference(before, after);
  assert.equal(equal(applyDelta(before, expected), after), true, `reference replay: ${label}`);
  const actual = diff(before, after);
  assert.deepStrictEqual(actual, expected, label);
  samePayloads(actual, expected);
  assert.equal(equal(applyDelta(before, actual), after), true, 'replay must return canonical target');
  report.comparisons++;
}

function randomCases(count) {
  const random = mulberry32(seed);
  const pick = values => values[Math.floor(random() * values.length)];
  const atom = () => pick([null, false, true, 0, 1, 2, -0, NaN, Infinity, '', 'a', 'b']);
  const shared = [Record(), Tuple(), Record({ a: 0 }), Record({ a: 1 }),
    Tuple(0, 1), Tuple(1, 0), Record({ data: Tuple(0, 1, 0), label: 'a' })];
  const value = depth => {
    if (depth === 0 || random() < 0.38) return atom();
    if (random() < 0.3) return pick(shared);
    if (random() < 0.5) return Tuple(...Array.from({ length: Math.floor(random() * 5) }, () => value(depth - 1)));
    const entries = [];
    for (const key of ['a', 'b', '2', '__proto__']) if (random() < 0.45) entries.push([key, value(depth - 1)]);
    return Record(Object.fromEntries(entries));
  };
  const mutate = (original, depth) => {
    if (depth === 0 || random() < 0.18) return value(2);
    if (original instanceof Tuple) {
      const values = [...original];
      const index = Math.floor(random() * (values.length + 1));
      const operation = Math.floor(random() * 5);
      if (operation === 0) values.splice(index, 0, value(2));
      else if (operation === 1 && values.length) values.splice(Math.min(index, values.length - 1), 1);
      else if (operation === 2 && values.length) {
        const from = Math.floor(random() * values.length);
        const moved = values.splice(from, 1)[0];
        values.splice(index, 0, moved);
      } else if (operation === 3 && values.length) values.splice(index, 0, pick(values));
      else if (values.length) values[index % values.length] = mutate(values[index % values.length], depth - 1);
      else values.push(value(2));
      return Tuple(...values);
    }
    if (original instanceof Record) {
      const entries = new Map(Object.entries(original));
      const key = pick(['a', 'b', '2', '__proto__']);
      if (random() < 0.25) entries.delete(key);
      else entries.set(key, entries.has(key) ? mutate(entries.get(key), depth - 1) : value(2));
      return Record(Object.fromEntries(entries));
    }
    return atom();
  };
  for (let i = 0; i < count; i++) {
    let before, after;
    if (i % 3 === 0) {
      before = Tuple(...Array.from({ length: Math.floor(random() * 10) }, () => value(3)));
      after = random() < 0.25 ? Tuple(...Array.from({ length: Math.floor(random() * 10) }, () => value(3))) : mutate(before, 4);
    } else {
      before = value(4);
      after = random() < 0.3 ? value(4) : mutate(before, 4);
    }
    check(before, after, `random seed=${seed} index=${i}`);
  }
}

try {
  assert.strictEqual(diff(0, 0), diff(1, 1), 'one frozen equality singleton');
  assert.equal(Object.isFrozen(diff(0, 0)), true);

  const primitive = sequences([0, 1, 2], quick ? 4 : 5);
  for (let i = 0; i < primitive.length; i++) for (let j = 0; j < primitive.length; j++)
    check(primitive[i], primitive[j], `primitive exhaustive ${i},${j}`);
  report.checks.primitiveExhaustive = primitive.length ** 2;
  process.stderr.write(`Primitive exhaustive: ${report.checks.primitiveExhaustive} pairs passed.\n`);

  const nested = sequences([Record({ a: 0 }), Record({ a: 1 }), Tuple(0, 1), Tuple(1, 0), 0, Record()], 2);
  for (let i = 0; i < nested.length; i++) for (let j = 0; j < nested.length; j++)
    check(nested[i], nested[j], `nested exhaustive ${i},${j}`);
  report.checks.nestedExhaustive = nested.length ** 2;

  const special = getAdversarialCases();
  for (const fixture of special) check(fixture.before, fixture.after, `adversarial ${fixture.name}`);
  report.checks.adversarial = special.length;

  randomCases(randomCount);
  report.checks.seededRandom = randomCount;

  if (!skipFixtures) {
    const fixtures = getFixtures();
    for (const fixture of fixtures) check(fixture.before, fixture.after, `benchmark fixture ${fixture.name}`);
    report.checks.benchmarkFixtures = fixtures.length;
  }
  assert.deepStrictEqual(await hashSources(), sourceHashes, 'source must remain unchanged during validation');
  report.status = 'passed';
  report.elapsedMs = performance.now() - started;
  report.completedAt = new Date().toISOString();
} catch (error) {
  report.status = 'failed';
  report.elapsedMs = performance.now() - started;
  report.failure = {
    label: currentCase?.label, message: error.message, stack: error.stack,
    before: inspect(currentCase?.before, { depth: 8, maxArrayLength: 20 }),
    after: inspect(currentCase?.after, { depth: 8, maxArrayLength: 20 }),
  };
  process.exitCode = 1;
}
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
