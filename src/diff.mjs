import { Record, Tuple } from "./values.mjs"
import { alignTuple } from "./tuple-alignment.mjs"
import { diff as legacyDiff } from "./diff-legacy.mjs"

const equal = (before, after) =>
  before === after || (Number.isNaN(before) && Number.isNaN(after))
const equals = Object.freeze(["="])
const container = value => value instanceof Record || value instanceof Tuple
const unsafeCost = Symbol("unsafe structural integer cost")
const checkCost = cost => {
  if (!Number.isSafeInteger(cost) || cost < 0) throw unsafeCost
  return cost
}

// Canonical values reuse their structural mass across calls. Pair scores below
// are scoped to one diff so comparisons do not retain unrelated value pairs.
const masses = new WeakMap()
const mass = value => {
  if (!container(value)) return 1
  if (masses.has(value)) return masses.get(value)
  let children = 0
  for (const child of Object.values(value))
    children = checkCost(children + mass(child) + 1)
  const result = checkCost(1 + children)
  masses.set(value, result)
  return result
}
const gapCost = value => checkCost(1 + mass(value))
const keysOf = (before, after) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()

export function diff(before, after) {
  if (equal(before, after)) return equals
  const pairScores = new WeakMap()
  const scoring = { equal, pairCost, gapCost, checkCost, trace: false }
  const tracing = { ...scoring, trace: true }

  // A pair costs zero when equal, otherwise 1 + its original delta weight.
  // Search computes only this number; selected pairs get deltas in emit().
  function pairCost(before, after) {
    if (equal(before, after)) return 0
    const records = before instanceof Record && after instanceof Record
    const tuples = before instanceof Tuple && after instanceof Tuple
    if (!records && !tuples)
      return checkCost(1 + checkCost(mass(before) + mass(after)))

    let row = pairScores.get(before)
    if (row?.has(after)) return row.get(after)
    if (!row) pairScores.set(before, row = new WeakMap())
    let score
    if (records) {
      let weight = 1, changed = false
      for (const key of keysOf(before, after)) {
        const cost = !Object.hasOwn(before, key) ? gapCost(after[key]) :
          !Object.hasOwn(after, key) ? gapCost(before[key]) :
          pairCost(before[key], after[key])
        if (cost !== 0) {
          changed = true
          weight = checkCost(weight + cost)
        }
      }
      score = changed ? checkCost(1 + weight) : 0
    } else {
      const { cost } = alignTuple(before, after, scoring)
      score = cost === 0 ? 0 : checkCost(2 + cost)
    }
    row.set(after, score)
    return score
  }

  function emit(before, after) {
    if (equal(before, after)) return equals
    if (before instanceof Record && after instanceof Record) {
      const changes = []
      for (const key of keysOf(before, after)) {
        const delta = !Object.hasOwn(before, key) ? ["+", after[key]] :
          !Object.hasOwn(after, key) ? ["-", before[key]] :
          emit(before[key], after[key])
        if (delta !== equals) changes.push([key, delta])
      }
      return changes.length ? ["#", Object.fromEntries(changes)] : equals
    }
    if (before instanceof Tuple && after instanceof Tuple) {
      const { actions } = alignTuple(before, after, tracing)
      const changes = []
      let i = 0, j = 0
      for (const action of actions) {
        if (action === 0) {
          const delta = emit(before[i], after[j])
          if (delta !== equals) changes.push([i, delta])
          i++
          j++
        } else if (action === 1) {
          changes.push([i, ["-", before[i]]])
          i++
        } else {
          changes.push([i, ["+", after[j]]])
          j++
        }
      }
      return changes.length ? ["#", changes] : equals
    }
    return ["#", before, after]
  }

  try {
    return emit(before, after)
  } catch (error) {
    if (error !== unsafeCost) throw error
    // A compact shared DAG can have an unfolded mass beyond safe integers.
    // Retain the original Number arithmetic there, without applying the band.
    const delta = legacyDiff(before, after)
    return delta[0] === "=" ? equals : delta
  }
}
