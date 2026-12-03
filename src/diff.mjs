import { Record, Tuple } from "./values.mjs"

const weakMemo = (writeHandler, memo = new WeakMap) => key =>{
  if (memo.has(key)) return memo.get(key)
  const value = writeHandler(key)
  memo.set(key, value)
  return value
}

const equal = (before, after) =>
  before === after || (Number.isNaN(before) && Number.isNaN(after))

const sumChildren = (x, y) => x + y + 1
const container = value => value instanceof Record || value instanceof Tuple

const objectMass = weakMemo(value => Object.values(value).map(mass).reduce(sumChildren, 0))
const mass = value => 1 + (container(value) ? objectMass(value) : 0)

const addedWeight = mass
const removedWeight = mass
const replacedWeight = (before, after) => mass(before) + mass(after)
const nestedWeight = children => children.map(diffWeight).reduce(sumChildren, 1)

const diffWeight = delta =>
  delta === null ? 0 :
  delta[0] === "+" ? addedWeight(delta[1]) :
  delta[0] === "-" ? removedWeight(delta[1]) :
  delta.length === 3 ? replacedWeight(delta[1], delta[2]) :
  nestedWeight(Array.isArray(delta[1])
    ? delta[1].map(([, child]) => child)
    : Object.values(delta[1]))

const align = (before, after) => {
  const memo = Array.from({ length: before.length + 1 }, () => [])
  const best = (i, j) => {
    if (i === before.length && j === after.length) return { weight: 0 }
    if (memo[i][j]) return memo[i][j]

    const option = (action, delta, next) => ({
      action, next,
      weight: (delta === null ? 0 : 1 + diffWeight(delta)) + best(...next).weight,
    })
    const choices = [
      i < before.length && j < after.length &&
        option("pair", diff(before[i], after[j]), [i + 1, j + 1]),
      i < before.length && option("remove", ["-", before[i]], [i + 1, j]),
      j < after.length && option("insert", ["+", after[j]], [i, j + 1]),
    ].filter(Boolean)
    return memo[i][j] = choices.reduce((left, right) =>
      left.weight <= right.weight ? left : right)
  }
  const collect = (i, j, changes = []) => {
    if (i === before.length && j === after.length) return changes
    const { action, next } = best(i, j)
    const change = action === "pair" ? diff(before[i], after[j]) :
      action === "remove" ? ["-", before[i]] : ["+", after[j]]
    if (change !== null) changes.push([i, change])
    return collect(...next, changes)
  }
  return collect(0, 0)
}

const diffField = (before, after, key) =>
  !Object.hasOwn(before, key) ? ["+", after[key]] :
  !Object.hasOwn(after, key) ? ["-", before[key]] :
  diff(before[key], after[key])

const diffRecord = (before, after) => {
  const changes = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .sort()
    .map(key => [key, diffField(before, after, key)])
    .filter(([, change]) => change !== null)

  return changes.length ? ["#", Object.fromEntries(changes)] : null
}

const diffTuple = (before, after) => {
  const changes = align(before, after)
  return changes.length ? ["#", changes] : null
}

export const diff = (before, after) =>
  equal(before, after) ? null :
  before instanceof Record && after instanceof Record ? diffRecord(before, after) :
  before instanceof Tuple && after instanceof Tuple ? diffTuple(before, after) :
  ["#", before, after]
