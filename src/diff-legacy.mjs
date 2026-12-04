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

const alignmentCosts = (before, after) => {
  const width = after.length + 1
  const memo = Array.from({ length: before.length + 1 }, () => [])
  const fill = index => {
    if (index < 0) return memo
    const i = Math.floor(index / width)
    const j = index % width
    memo[i][j] = i === before.length && j === after.length ? 0 :
      Math.min(...availableSteps(before, after, i, j).map(({ delta, next }) =>
        stepWeight(delta) + memo[next[0]][next[1]]))
    return () => fill(index - 1)
  }
  return trampoline(fill((before.length + 1) * width - 1))
}

const collectChanges = (before, after, memo, i = 0, j = 0, changes = []) => {
  if (i === before.length && j === after.length) return changes
  const { delta, next } = availableSteps(before, after, i, j).find(({ delta, next }) =>
    stepWeight(delta) + memo[next[0]][next[1]] === memo[i][j])
  if (delta !== equals) changes.push([i, delta])
  return () => collectChanges(before, after, memo, ...next, changes)
}

const align = (before, after) =>
  trampoline(collectChanges(before, after, alignmentCosts(before, after)))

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
