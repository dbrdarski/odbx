import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { getFixtures } from './diff-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const options = Object.fromEntries(process.argv.slice(2).map(arg => {
  const [key, ...value] = arg.replace(/^--/, '').split('=');
  return [key, value.join('=')];
}));
const output = resolve(root, options.output ?? 'benchmark-results/diff-benchmark.json');
if (!output.endsWith('.json')) throw Error('--output must end in .json');
const samples = Number(options.samples ?? 9), targetMs = Number(options['target-ms'] ?? 20);
if (!Number.isSafeInteger(samples) || samples < 1) throw Error('--samples must be a positive integer');
if (!Number.isFinite(targetMs) || targetMs <= 0) throw Error('--target-ms must be positive');
const algorithmNames = (options.algorithms ?? 'original,optimized').split(',');
if (algorithmNames.some(name => !['original', 'optimized'].includes(name)))
  throw Error('--algorithms must contain original and/or optimized');
const fixtureNames = options.fixtures?.split(',');
const allFixtures = getFixtures();
if (fixtureNames?.some(name => !allFixtures.some(fixture => fixture.name === name)))
  throw Error('Unknown name in --fixtures');
const fixtures = allFixtures.filter(fixture => !fixtureNames || fixtureNames.includes(fixture.name));
const tasks = fixtures.flatMap(fixture => algorithmNames.map(algorithm => ({ fixture: fixture.name, algorithm })));
let seed = Number(options.seed ?? 20261204);
if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('--seed must be an unsigned 32-bit integer');
const initialSeed = seed;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
for (let i = tasks.length - 1; i > 0; i--) {
  const j = Math.floor(random() * (i + 1));
  [tasks[i], tasks[j]] = [tasks[j], tasks[i]];
}
const sourceFiles = ['src/diff.mjs', 'src/tuple-alignment.mjs', 'src/diff-legacy.mjs',
  'src/values.mjs', 'scripts/diff-fixtures.mjs',
  'scripts/benchmark-diff-worker.mjs', 'scripts/benchmark-diff.mjs'];
const sourceHashes = () => Object.fromEntries(sourceFiles.map(path =>
  [path, createHash('sha256').update(readFileSync(resolve(root, path))).digest('hex')]));
mkdirSync(dirname(output), { recursive: true });
const report = {
  schemaVersion: 1, status: 'running',
  referenceCommit: 'e23e17dfee3b09e0137260b24612125847c67781',
  startedAt: new Date().toISOString(), invocation: process.argv.slice(2), seed: initialSeed,
  sourceHashes: sourceHashes(),
  method: 'Sequential fresh Node process per fixture/implementation; seeded shuffled order; warm mass cache; per-call pair memo for optimized diff; fixture construction and validation excluded; no instrumentation; GC before batches. Medians summarize batch means, not individual-call latency.',
  samples, targetMs, taskOrder: tasks, results: [],
};
const save = () => writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
save();
for (let index = 0; index < tasks.length; index++) {
  const task = tasks[index];
  const worker = spawnSync(process.execPath, ['--expose-gc', resolve(root, 'scripts/benchmark-diff-worker.mjs'),
    '--algorithm=' + task.algorithm, '--fixture=' + task.fixture,
    '--samples=' + samples, '--target-ms=' + targetMs],
  { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (worker.status !== 0) {
    report.status = 'failed';
    report.failure = { task, status: worker.status, error: worker.error?.message,
      stderr: worker.stderr, stdout: worker.stdout };
    save();
    throw Error('Worker failed: ' + JSON.stringify(report.failure));
  }
  const result = JSON.parse(worker.stdout);
  report.results.push(result);
  save();
  console.log(`${index + 1}/${tasks.length} ${task.algorithm} ${task.fixture} median=${result.summary.medianMs.toFixed(6)} ms`);
}
if (JSON.stringify(sourceHashes()) !== JSON.stringify(report.sourceHashes)) {
  report.status = 'failed';
  report.failure = { message: 'Source changed during measurement; rerun on stable files.' };
  save();
  throw Error(report.failure.message);
}
report.status = 'passed';
report.completedAt = new Date().toISOString();
save();
const csv = ['fixture,algorithm,sample,iterations,elapsed_ms,ms_per_call'];
for (const result of report.results) for (const sample of result.samples)
  csv.push([result.fixture, result.algorithm, sample.sample, sample.iterations, sample.elapsedMs, sample.msPerCall].join(','));
writeFileSync(output.replace(/\.json$/, '.csv'), csv.join('\n') + '\n');
console.log('Saved ' + output);
