import { Record, Tuple } from "./values.mjs"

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
