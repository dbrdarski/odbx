import { Record, Tuple } from "./values.mjs"

const weakMemo = (writeHandler, memo = new WeakMap) => key => {
  if (memo.has(key)) return memo.get(key)
  const value = writeHandler(key)
  memo.set(key, value)
  return value
}

const equal = (before, after) =>
  before === after || (Number.isNaN(before) && Number.isNaN(after))
const equals = Object.freeze(["="])

const sumChildren = (x, y) => x + y + 1
const container = value => value instanceof Record || value instanceof Tuple

const objectMass = weakMemo(value => Object.values(value).map(mass).reduce(sumChildren, 0))
const mass = value => 1 + (container(value) ? objectMass(value) : 0)

const replacedWeight = (before, after) => mass(before) + mass(after)
const nestedWeight = children => children.map(diffWeight).reduce(sumChildren, 1)

const diffWeight = ([operation, payload, ...rest]) => {
  switch (operation) {
    case "=": return 0
    case "+":
    case "-": return mass(payload)
    case "#": {
      if (rest.length) return replacedWeight(payload, ...rest)
      return nestedWeight(Array.isArray(payload)
        ? payload.map(([, child]) => child)
        : Object.values(payload)
      )
    }
  }
}

const trampoline = result => {
  while (typeof result === "function") result = result()
  return result
}

const availableSteps = (before, after, i, j) => [
  i < before.length && j < after.length &&
    { delta: diff(before[i], after[j]), next: [i + 1, j + 1] },
  i < before.length && { delta: ["-", before[i]], next: [i + 1, j] },
  j < after.length && { delta: ["+", after[j]], next: [i, j + 1] },
].filter(Boolean)

const stepWeight = delta => delta === equals ? 0 : 1 + diffWeight(delta)
const gapCost = value => 1 + mass(value)
const sameKind = (before, after) =>
  before instanceof Record && after instanceof Record ||
  before instanceof Tuple && after instanceof Tuple
const nestedPairCost = weakMemo(before =>
  weakMemo(after => stepWeight(diff(before, after))))
const pairCost = (before, after) =>
  equal(before, after) ? 0 :
  sameKind(before, after) ? nestedPairCost(before)(after) :
  1 + (mass(before) + mass(after))

const sumRange = (from, to, weight) => {
  const step = (i, total = 0) =>
    i === to ? total : () => step(i + 1, total + weight(i))
  return trampoline(step(from))
}

const countWhile = (limit, matches) => {
  const scan = index => index < limit && matches(index) ? () => scan(index + 1) : index
  return trampoline(scan(0))
}

const feasibleCost = (before, after) => {
  const n = before.length, m = after.length
  const prefix = countWhile(Math.min(n, m), i => equal(before[i], after[i]))
  const suffix = countWhile(Math.min(n, m) - prefix, i =>
    equal(before[n - i - 1], after[m - i - 1]))
  const beforeEnd = n - suffix, afterEnd = m - suffix
  const pairedEnd = Math.min(beforeEnd, afterEnd)

  return sumRange(prefix, pairedEnd, i => pairCost(before[i], after[i])) +
    sumRange(pairedEnd, beforeEnd, i => gapCost(before[i])) +
    sumRange(pairedEnd, afterEnd, i => gapCost(after[i]))
}

const neighborCost = (before, after, removes, inserts, limit) => {
  const n = before.length, m = after.length
  const next = (i, j) => {
    if (equal(before[i], after[j])) return [i + 1, j + 1, 0]
    const remove = i + 1 < n && equal(before[i + 1], after[j])
    const insert = j + 1 < m && equal(before[i], after[j + 1])
    return remove && (!insert || removes[i] <= inserts[j]) ?
      [i + 1, j, removes[i]] :
      insert ? [i, j + 1, inserts[j]] :
      [i + 1, j + 1, pairCost(before[i], after[j])]
  }
  const walk = (i = 0, j = 0, cost = 0) => {
    if (cost >= limit) return limit
    if (i === n) return cost + sumRange(j, m, index => inserts[index])
    if (j === m) return cost + sumRange(i, n, index => removes[index])
    const [nextI, nextJ, weight] = next(i, j)
    return () => walk(nextI, nextJ, cost + weight)
  }
  return trampoline(walk())
}

const alignmentBand = (before, after) => {
  const n = before.length, m = after.length, full = [-m, n]
  if (!n || !m) return full
  const feasible = feasibleCost(before, after)
  if (n === m && feasible < 4) return [0, 0]

  const removes = Array.from(before, gapCost)
  const inserts = Array.from(after, gapCost)
  const minRemove = removes.reduce((min, cost) => Math.min(min, cost), Infinity)
  const minInsert = inserts.reduce((min, cost) => Math.min(min, cost), Infinity)
  const gapPair = minRemove + minInsert
  const difference = n - m
  const mandatory = Math.max(difference, 0) * minRemove +
    Math.max(-difference, 0) * minInsert
  if (!Number.isSafeInteger(feasible) ||
      !removes.every(Number.isSafeInteger) || !inserts.every(Number.isSafeInteger) ||
      !Number.isSafeInteger(gapPair) || !Number.isSafeInteger(mandatory)) return full
  if (n === m && feasible < gapPair) return [0, 0]

  const bound = Math.min(feasible, neighborCost(before, after, removes, inserts, feasible))
  // Each extra removal requires an insertion, costing at least gapPair.
  const extra = Math.floor((bound - mandatory) / gapPair)
  return Number.isSafeInteger(extra) && extra >= 0 ?
    [Math.min(0, difference) - extra, Math.max(0, difference) + extra] : full
}

const costAt = (memo, highK, i, j) =>
  memo[i]?.[j - Math.max(0, i - highK)] ?? Infinity

const descending = (from, to) =>
  Array.from({ length: Math.max(0, from - to + 1) }, (_, index) => from - index)

const alignmentCosts = (before, after, [lowK, highK]) => {
  const low = i => Math.max(0, i - highK)
  const high = i => Math.min(after.length, i - lowK)
  const memo = Array.from({ length: before.length + 1 }, () => [])
  descending(before.length, 0).forEach(i => descending(high(i), low(i)).forEach(j => {
    memo[i][j - low(i)] = i === before.length && j === after.length ? 0 :
      Math.min(
        i < before.length && j < after.length ?
          pairCost(before[i], after[j]) + costAt(memo, highK, i + 1, j + 1) : Infinity,
        i < before.length ? gapCost(before[i]) + costAt(memo, highK, i + 1, j) : Infinity,
        j < after.length ? gapCost(after[j]) + costAt(memo, highK, i, j + 1) : Infinity
      )
  }))
  return memo
}

const collectChanges = (before, after, memo, highK, i = 0, j = 0, changes = []) => {
  if (i === before.length && j === after.length) return changes
  const { delta, next } = availableSteps(before, after, i, j).find(({ delta, next }) =>
    stepWeight(delta) + costAt(memo, highK, ...next) === costAt(memo, highK, i, j))
  if (delta !== equals) changes.push([i, delta])
  return () => collectChanges(before, after, memo, highK, ...next, changes)
}

const align = (before, after) => {
  const band = alignmentBand(before, after)
  if (before.length === after.length && band[0] === 0 && band[1] === 0)
    return Array.from(before, (value, i) => [i, diff(value, after[i])])
      .filter(([, delta]) => delta !== equals)
  return trampoline(collectChanges(before, after,
    alignmentCosts(before, after, band), band[1]))
}

const diffField = (before, after, key) =>
  !Object.hasOwn(before, key) ? ["+", after[key]] :
  !Object.hasOwn(after, key) ? ["-", before[key]] :
  diff(before[key], after[key])

const diffRecord = (before, after) => {
  const changes = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .sort()
    .map(key => [key, diffField(before, after, key)])
    .filter(([, change]) => change !== equals)

  return changes.length ? ["#", Object.fromEntries(changes)] : equals
}

const diffTuple = (before, after) => {
  const changes = align(before, after)
  return changes.length ? ["#", changes] : equals
}

export const diff = (before, after) =>
  equal(before, after) ? equals :
  before instanceof Record && after instanceof Record ? diffRecord(before, after) :
  before instanceof Tuple && after instanceof Tuple ? diffTuple(before, after) :
  ["#", before, after]
