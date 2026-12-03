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
const mass = value => 1 + container(value) ? objectMass(value) : 0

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
  const changes = []
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const change = i >= before.length ? ["+", after[i]] :
      i >= after.length ? ["-", before[i]] :
      diff(before[i], after[i])
    if (change !== null) changes.push([Math.min(i, before.length), change])
  }
  return changes.length ? ["#", changes] : null
}

export const diff = (before, after) =>
  before === after || (Number.isNaN(before) && Number.isNaN(after)) ? null :
  before instanceof Record && after instanceof Record ? diffRecord(before, after) :
  before instanceof Tuple && after instanceof Tuple ? diffTuple(before, after) :
  ["#", before, after]
