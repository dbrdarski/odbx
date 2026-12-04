# Exact weighted Tuple alignment

The public API remains `diff(before, after)`, exported by `odbx/helpers`.
The implementation uses the existing canonical `Record` and `Tuple` runtime.
It preserves structural weights, pair/removal/insertion tie priority, original
Tuple indices, Record field order, plain delta containers, and payload references.

## Implementation

- `src/diff.mjs` computes numeric pair scores, caches ordered canonical
  container pairs for one public call, and constructs deltas for the selected
  alignment. A weak structural-mass cache is shared across calls, as before.
- `src/tuple-alignment.mjs` finds a cheap valid alignment, optionally improves
  it using neighboring identities, and runs an exact suffix dynamic program
  inside a certified band. It uses two numeric rows and one direction byte per
  retained cell when traceback is needed. Scoring nested pairs needs no
  direction matrix.
- `src/diff-legacy.mjs` preserves the original implementation from
  `e23e17dfee3b09e0137260b24612125847c67781` verbatim. It is used only when
  structural arithmetic exceeds the safe integer range, and as the reference
  for the comparison scripts.

Search scores candidate pairs without constructing their deltas. Equal
canonical values score zero immediately. Only selected pairs are recursively
emitted, and every public call constructs fresh changed deltas. Equality uses
one frozen `["="]` singleton.

## Original weights

For a primitive, `mass(value) = 1`. For a container:

```text
mass(container) = 1 + sum(mass(child) + 1)
gap(value)      = 1 + mass(value)
```

A pair costs zero when equal. Otherwise it costs one plus the original delta
weight. A replacement costs `1 + mass(before) + mass(after)`. A changed
Record pair costs two plus the sum of its changed field step costs. A changed
Tuple pair costs two plus its optimal child alignment cost.

The matrix selects pair, removal, and insertion in that order, replacing an
earlier choice only for a strictly smaller cost. This preserves the original
tie behavior. For example, `Tuple(0, 0)` becoming `Tuple(0)` removes index 1.

## Why the band is exact

Let `n` and `m` be the Tuple lengths, `d = n - m`, and `r` and `s` the
minimum removal and insertion costs. First construct a complete valid
alignment with cost `U`. Matching prefixes and suffixes, and a separate
neighbor-based walk, are used only to find such an upper bound.

Every complete alignment contains:

```text
removals  = max(d, 0)  + q
insertions = max(-d, 0) + q
mandatory = max(d, 0) * r + max(-d, 0) * s
```

All pair scores are nonnegative. Therefore the path costs at least
`mandatory + q * (r + s)`. An optimal path costs at most `U`, so:

```text
t = floor((U - mandatory) / (r + s))
q <= t
min(0, d) - t <= i - j <= max(0, d) + t
```

Every prefix of every optimal path lies inside these bounds. Keeping this
band preserves all optimal paths, including ties; it does not merely preserve
the minimum score. If it covers the whole grid, a dense two-row kernel is used.

When the lengths are equal and `U < r + s`, any path leaving the diagonal
would already cost more than `U`. The diagonal is certified immediately.
Every gap costs at least two, so `U < 4` gives the same certificate before
walking any structural masses. A single primitive replacement has cost three.

Identity matches are never mandatory anchors. Forcing an equal suffix can
change which duplicate is removed, and forcing an internal identity can
produce a more expensive alignment than granular structural edits.

## Limits

The search remains quadratic for broad changes with a wide band. Pair-score
caching can also hold many distinct compared container pairs during a call.
This implementation does not promise linear time for arbitrary input.

Structural mass, nested scoring, and delta emission still recurse. The
previously observed failures at thousands of nested levels are not addressed
by this alignment integration. Flat Tuple length and nesting depth are
different dimensions.

Shared structures can have a huge unfolded mass even when the number of
distinct objects is small. Band arithmetic is used only for nonnegative safe
integer scores. If that condition fails, the entire diff is recomputed by the
original implementation, preserving its Number arithmetic and tie behavior.

## Reproduce the comparison

Use Node.js 22 or later; no dependencies are required.

```bash
npm test
npm run test:diff
npm run bench:diff
```

`npm test` runs the complete project suite and focused alignment regressions.
`npm run test:diff` compares full deltas with the original implementation for
132,496 exhaustive primitive pairs, 1,849 small nested pairs, 22 adversarial
cases, 4,000 seeded random cases, and 19 benchmark fixtures: 138,386 pairs in
total. It also checks payload identity, delta prototypes and key order, and
replay to the canonical target. Most generated pairs are small; this is not
a production-data corpus.

`npm run bench:diff` runs the original and integrated implementations in
separate fresh Node processes, sequentially in a seeded shuffled order.
The 19 fixtures include 1,000-element primitive edits and shifts, repeated
values, nested Records, nested Tuples, broad changes, and a 12,000-element
removal boundary case. Fixture construction and output checks are outside
timing. Each result includes a cold observation and nine measured batches
after warmup; reported medians summarize batch means. The mass cache is warm
and the pair-score cache is fresh on each call.

Raw JSON, CSV, source hashes, environment information, and validation results
are written to the ignored `benchmark-results/` directory. For example:

```bash
npm run bench:diff -- --samples=9 --target-ms=20 \
  --output=benchmark-results/reproduced.json
npm run test:diff -- --seed=1592594996 \
  --output=benchmark-results/reproduced-validation.json
```
