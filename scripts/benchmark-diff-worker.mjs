import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { cpus, platform, arch, release } from 'node:os';
import { getFixtures } from './diff-fixtures.mjs';
import { diff as optimized } from '../src/diff.mjs';
import { diff as original } from '../src/diff-legacy.mjs';

const options = Object.fromEntries(process.argv.slice(2).map(arg => {
  const [key, ...value] = arg.replace(/^--/, '').split('=');
  return [key, value.join('=')];
}));
const algorithm = options.algorithm;
const diff = { original, optimized }[algorithm];
if (!diff) throw Error('Unknown algorithm: ' + algorithm);
const fixture = getFixtures().find(item => item.name === options.fixture);
if (!fixture) throw Error('Unknown fixture: ' + options.fixture);
const sampleCount = Number(options.samples ?? 9);
const targetMs = Number(options['target-ms'] ?? 20);
if (!Number.isSafeInteger(sampleCount) || sampleCount < 1) throw Error('--samples must be a positive integer');
if (!Number.isFinite(targetMs) || targetMs <= 0) throw Error('--target-ms must be positive');
const { before, after } = fixture;

// Construction and comparison are outside the measured regions. Each worker
// times one implementation; its first call also provides a cold observation.
let last;
const coldStart = performance.now();
last = diff(before, after);
const coldCallMs = performance.now() - coldStart;
const reference = original(before, after);
assert.deepStrictEqual(last, reference);
const warmStart = performance.now();
let warmupCalls = 0;
do {
  last = diff(before, after);
  warmupCalls++;
} while ((warmupCalls < 5 || performance.now() - warmStart < 60) && warmupCalls < 16384);
const warmupMs = performance.now() - warmStart;

function batch(iterations) {
  const started = performance.now();
  for (let i = 0; i < iterations; i++) last = diff(before, after);
  return performance.now() - started;
}
let iterations = 1;
let calibrationMs = batch(iterations);
while (calibrationMs < targetMs / 2 && iterations < 16384) {
  iterations = Math.min(16384, Math.max(iterations * 2,
    Math.ceil(iterations * targetMs / Math.max(calibrationMs, 0.001))));
  calibrationMs = batch(iterations);
}
const samples = [];
for (let sample = 0; sample < sampleCount; sample++) {
  if (global.gc) global.gc();
  const elapsedMs = batch(iterations);
  samples.push({ sample, iterations, elapsedMs, msPerCall: elapsedMs / iterations });
}
assert.deepStrictEqual(last, reference);
const sorted = samples.map(sample => sample.msPerCall).sort((a, b) => a - b);
const quantile = q => {
  const at = (sorted.length - 1) * q, low = Math.floor(at), high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
};

console.log(JSON.stringify({
  algorithm, fixture: fixture.name, description: fixture.description, tags: fixture.tags,
  beforeLength: before.length, afterLength: after.length,
  node: process.version, v8: process.versions.v8, platform: platform(), arch: arch(),
  kernel: release(), cpu: cpus()[0]?.model, cpuCount: cpus().length,
  timestamp: new Date().toISOString(), execArgv: process.execArgv,
  constructionTimed: false, validationTimed: false, instrumentation: false,
  timingMassCache: 'warm', pairMemoScope: algorithm === 'optimized' ? 'one public diff call' : null,
  gcBeforeEachSample: Boolean(global.gc), coldCallMs, warmupCalls, warmupMs,
  targetMs, calibration: { iterations, elapsedMs: calibrationMs }, samples,
  summary: {
    medianMs: quantile(0.5), p25Ms: quantile(0.25), p75Ms: quantile(0.75),
    minMs: sorted[0], maxMs: sorted.at(-1),
    meanMs: sorted.reduce((sum, time) => sum + time, 0) / sorted.length,
  },
  output: { operation: last[0], changes: last[0] === '#' ? last[1].length : 0 },
}));
