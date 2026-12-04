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
const unsafeCost = Symbol("unsafe structural cost")
const checkCost = cost => {
  if (!Number.isSafeInteger(cost) || cost < 0) throw unsafeCost
  return cost
}
const gapCost = value => checkCost(1 + mass(value))
const sameKind = (before, after) =>
  before instanceof Record && after instanceof Record ||
  before instanceof Tuple && after instanceof Tuple
const keysOf = (before, after) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
const recordCost = (before, after) => {
  const cost = keysOf(before, after).map(key =>
    !Object.hasOwn(before, key) ? gapCost(after[key]) :
    !Object.hasOwn(after, key) ? gapCost(before[key]) :
    pairCost(before[key], after[key]))
    .reduce((total, child) => checkCost(total + child), 0)
  return cost ? checkCost(2 + cost) : 0
}
const tupleCost = (before, after) => {
  const cost = alignmentCost(before, after, alignmentBand(before, after))
  return cost ? checkCost(2 + cost) : 0
}
const nestedPairCost = weakMemo(before =>
  weakMemo(after => before instanceof Record ?
    recordCost(before, after) : tupleCost(before, after)))
const pairCost = (before, after) =>
  equal(before, after) ? 0 :
  sameKind(before, after) ? nestedPairCost(before)(after) :
  checkCost(1 + checkCost(mass(before) + mass(after)))

const sumRange = (from, to, weight) => {
  let total = 0
  for (let i = from; i < to; i++) total = checkCost(total + weight(i))
  return total
}

const countWhile = (limit, matches) => {
  for (let i = 0; i < limit; i++) if (!matches(i)) return i
  return limit
}

const feasibleCost = (before, after) => {
  const n = before.length, m = after.length
  const prefix = countWhile(Math.min(n, m), i => equal(before[i], after[i]))
  const suffix = countWhile(Math.min(n, m) - prefix, i =>
    equal(before[n - i - 1], after[m - i - 1]))
  const beforeEnd = n - suffix, afterEnd = m - suffix
  const pairedEnd = Math.min(beforeEnd, afterEnd)

  return checkCost(sumRange(prefix, pairedEnd, i => pairCost(before[i], after[i])) +
    sumRange(pairedEnd, beforeEnd, i => gapCost(before[i])) +
    sumRange(pairedEnd, afterEnd, i => gapCost(after[i])))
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
    if (i === n) return checkCost(cost + sumRange(j, m, index => inserts[index]))
    if (j === m) return checkCost(cost + sumRange(i, n, index => removes[index]))
    const [nextI, nextJ, weight] = next(i, j)
    return () => walk(nextI, nextJ, checkCost(cost + weight))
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
  const gapPair = checkCost(minRemove + minInsert)
  const difference = n - m
  const mandatory = checkCost(Math.max(difference, 0) * minRemove +
    Math.max(-difference, 0) * minInsert)
  if (n === m && feasible < gapPair) return [0, 0]

  const bound = Math.min(feasible, neighborCost(before, after, removes, inserts, feasible))
  // Each extra removal requires an insertion, costing at least gapPair.
  const extra = Math.floor((bound - mandatory) / gapPair)
  checkCost(extra)
  return [Math.min(0, difference) - extra, Math.max(0, difference) + extra,
    removes, inserts]
}

const descending = (from, to) =>
  Array.from({ length: Math.max(0, from - to + 1) }, (_, index) => from - index)

const readCost = (row, start, end, j) =>
  j < start || j > end ? Infinity : row[j - start]

const alignmentCost = (before, after, [lowK, highK, removes, inserts], directions) => {
  const n = before.length, m = after.length
  if (!n) return sumRange(0, m, i => gapCost(after[i]))
  if (!m) return sumRange(0, n, i => gapCost(before[i]))
  if (!directions && n === m && lowK === 0 && highK === 0)
    return sumRange(0, n, i => pairCost(before[i], after[i]))

  const low = i => Math.max(0, i - highK)
  const high = i => Math.min(m, i - lowK)
  const capacity = Math.min(m + 1, highK - lowK + 1)
  const [costs,, start, end] = descending(n, 0).reduce(([next, row, nextStart, nextEnd], i) => {
    const start = low(i), end = high(i)
    const choices = directions && new Uint8Array(end - start + 1)
    for (let j = end; j >= start; j--) {
      const paired = readCost(next, nextStart, nextEnd, j + 1)
      const removed = readCost(next, nextStart, nextEnd, j)
      const inserted = readCost(row, start, end, j + 1)
      const pair = i < n && j < m && paired !== Infinity ?
        pairCost(before[i], after[j]) + paired : Infinity
      const remove = i < n ? removes[i] + removed : Infinity
      const insert = j < m ? inserts[j] + inserted : Infinity
      const cost = i === n && j === m ? 0 : Math.min(pair, remove, insert)
      row[j - start] = cost === Infinity ? cost : checkCost(cost)
      if (choices) choices[j - start] = pair === cost ? 0 : remove === cost ? 1 : 2
    }
    if (directions) directions[i] = choices
    return [row, next, start, end]
  }, [new Float64Array(capacity), new Float64Array(capacity), 0, -1])
  return checkCost(readCost(costs, start, end, 0))
}

const collectChanges = (before, after, directions, highK, i = 0, j = 0, changes = []) => {
  if (i === before.length && j === after.length) return changes
  const choice = directions[i][j - Math.max(0, i - highK)]
  const delta = choice === 0 ? diff(before[i], after[j]) :
    choice === 1 ? ["-", before[i]] : ["+", after[j]]
  if (delta !== equals) changes.push([i, delta])
  return () => collectChanges(before, after, directions, highK,
    i + (choice !== 2), j + (choice !== 1), changes)
}

const unboundedCosts = (before, after) => {
  const n = before.length, m = after.length
  const memo = Array.from({ length: n + 1 }, () => [])
  descending(n, 0).forEach(i => descending(m, 0).forEach(j => {
    memo[i][j] = i === n && j === m ? 0 :
      Math.min(...availableSteps(before, after, i, j).map(({ delta, next }) =>
        stepWeight(delta) + memo[next[0]][next[1]]))
  }))
  return memo
}

const collectUnbounded = (before, after, memo, i = 0, j = 0, changes = []) => {
  if (i === before.length && j === after.length) return changes
  const { delta, next } = availableSteps(before, after, i, j).find(({ delta, next }) =>
    stepWeight(delta) + memo[next[0]][next[1]] === memo[i][j])
  if (delta !== equals) changes.push([i, delta])
  return () => collectUnbounded(before, after, memo, ...next, changes)
}

const align = (before, after) => {
  const n = before.length, m = after.length
  if (!n || !m) return Array.from(n ? before : after,
    (value, i) => [n ? i : 0, [n ? "-" : "+", value]])
  try {
    const band = alignmentBand(before, after)
    if (n === m && band[0] === 0 && band[1] === 0) {
      const changes = []
      for (let i = 0; i < n; i++) {
        const delta = diff(before[i], after[i])
        if (delta !== equals) changes.push([i, delta])
      }
      return changes
    }
    const directions = []
    alignmentCost(before, after, band, directions)
    return trampoline(collectChanges(before, after, directions, band[1]))
  } catch (error) {
    if (error !== unsafeCost) throw error
    return trampoline(collectUnbounded(before, after, unboundedCosts(before, after)))
  }
}

const diffField = (before, after, key) =>
  !Object.hasOwn(before, key) ? ["+", after[key]] :
  !Object.hasOwn(after, key) ? ["-", before[key]] :
  diff(before[key], after[key])

const diffRecord = (before, after) => {
  const changes = keysOf(before, after)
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
