// Actions are ordered pair (0), remove (1), insert (2). Strict comparisons
// retain the original preference on ties, including repeated canonical values.
function alignDense(before, after, context) {
  const { pairCost, gapCost, trace, checkCost } = context
  const n = before.length, m = after.length, width = m + 1
  let next = new Float64Array(width), row = new Float64Array(width)
  const directions = trace ? new Uint8Array(n * m) : null
  const removes = Array.from(before, gapCost), inserts = Array.from(after, gapCost)
  for (let j = m - 1; j >= 0; j--)
    next[j] = checkCost(inserts[j] + next[j + 1])
  for (let i = n - 1; i >= 0; i--) {
    row[m] = checkCost(removes[i] + next[m])
    for (let j = m - 1; j >= 0; j--) {
      let best = pairCost(before[i], after[j]) + next[j + 1], direction = 0
      const remove = removes[i] + next[j]
      const insert = inserts[j] + row[j + 1]
      if (remove < best) { best = remove; direction = 1 }
      if (insert < best) { best = insert; direction = 2 }
      row[j] = checkCost(best)
      if (trace) directions[i * m + j] = direction
    }
    ;[row, next] = [next, row]
  }
  const cost = next[0]
  if (!trace) return { cost }
  const actions = []
  let i = 0, j = 0
  while (i < n || j < m) {
    const direction = i === n ? 2 : j === m ? 1 : directions[i * m + j]
    actions.push(direction)
    if (direction !== 2) i++
    if (direction !== 1) j++
  }
  return { cost, actions }
}

// Matching prefixes/suffixes describe one feasible path. They are only used
// to bound the search; forcing them as anchors would change duplicate ties.
function feasibleBound(before, after, context) {
  const { equal, pairCost, gapCost, checkCost } = context
  const n = before.length, m = after.length
  let prefix = 0, suffix = 0
  while (prefix < n && prefix < m && equal(before[prefix], after[prefix])) prefix++
  while (suffix < n - prefix && suffix < m - prefix &&
    equal(before[n - 1 - suffix], after[m - 1 - suffix])) suffix++
  const beforeEnd = n - suffix, afterEnd = m - suffix
  let i = prefix, j = prefix, cost = 0
  while (i < beforeEnd && j < afterEnd)
    cost = checkCost(cost + pairCost(before[i++], after[j++]))
  while (i < beforeEnd) cost = checkCost(cost + gapCost(before[i++]))
  while (j < afterEnd) cost = checkCost(cost + gapCost(after[j++]))
  return cost
}

// A second feasible path recognizes nearby shifts. It need not be optimal:
// the certified search still considers every path that can tie or beat it.
function neighborBound(before, after, removes, inserts, limit, context) {
  const { equal, pairCost, checkCost } = context
  const n = before.length, m = after.length
  let i = 0, j = 0, cost = 0
  while (i < n && j < m) {
    if (equal(before[i], after[j])) { i++; j++; continue }
    const removeMatch = i + 1 < n && equal(before[i + 1], after[j])
    const insertMatch = j + 1 < m && equal(before[i], after[j + 1])
    if (removeMatch && (!insertMatch || removes[i] <= inserts[j]))
      cost = checkCost(cost + removes[i++])
    else if (insertMatch) cost = checkCost(cost + inserts[j++])
    else cost = checkCost(cost + pairCost(before[i++], after[j++]))
    if (cost >= limit) return limit
  }
  while (i < n) {
    cost = checkCost(cost + removes[i++])
    if (cost >= limit) return limit
  }
  while (j < m) {
    cost = checkCost(cost + inserts[j++])
    if (cost >= limit) return limit
  }
  return cost
}

export function alignTuple(before, after, context) {
  const { pairCost, gapCost, trace, checkCost } = context
  const n = before.length, m = after.length
  if (n === 0 || m === 0) {
    const values = n ? before : after
    let cost = 0
    for (const value of values) cost = checkCost(cost + gapCost(value))
    return { cost, actions: trace ? Array(values.length).fill(n ? 1 : 2) : undefined }
  }
  let bound = feasibleBound(before, after, context)
  // Equal lengths need both a removal and an insertion to leave the diagonal.
  // Every gap costs at least 2. Strict inequality also excludes tied detours.
  if (n === m && bound < 4)
    return { cost: bound, actions: trace ? Array(n).fill(0) : undefined }

  const removes = Array.from(before, gapCost), inserts = Array.from(after, gapCost)
  let minRemove = Infinity, minInsert = Infinity
  for (const cost of removes) if (cost < minRemove) minRemove = cost
  for (const cost of inserts) if (cost < minInsert) minInsert = cost
  const gapPair = checkCost(minRemove + minInsert)
  if (n === m && bound < gapPair)
    return { cost: bound, actions: trace ? Array(n).fill(0) : undefined }

  const difference = n - m
  const mandatory = checkCost(difference >= 0 ? difference * minRemove : -difference * minInsert)
  if (bound > mandatory)
    bound = neighborBound(before, after, removes, inserts, bound, context)

  // Any complete path has max(d,0)+q removals and max(-d,0)+q insertions.
  // Its gap cost is at least mandatory + q * gapPair. Since an optimum costs
  // at most bound, q <= extra. Every prefix offset i-j then lies in this band.
  // It retains ALL optimal paths, so original traceback ties are unchanged.
  const extra = Math.floor((bound - mandatory) / gapPair)
  if (extra < 0) throw Error("Feasible bound smaller than mandatory gap cost")
  const lowK = Math.min(0, difference) - extra
  const highK = Math.max(0, difference) + extra
  if (lowK <= -m && highK >= n) return alignDense(before, after, context)

  const lows = new Int32Array(n + 1), highs = new Int32Array(n + 1)
  const offsets = new Float64Array(n + 1)
  let cells = 0, capacity = 0
  for (let i = 0; i <= n; i++) {
    const low = Math.max(0, i - highK), high = Math.min(m, i - lowK)
    lows[i] = low
    highs[i] = high
    offsets[i] = cells
    const count = Math.max(0, high - low + 1)
    cells += count
    capacity = Math.max(capacity, count)
  }
  let next = new Float64Array(capacity), row = new Float64Array(capacity)
  const directions = trace ? new Uint8Array(cells) : null
  let nextLow = 0, nextHigh = -1
  for (let i = n; i >= 0; i--) {
    const low = lows[i], high = highs[i]
    for (let j = high; j >= low; j--) {
      let best = Infinity, direction = 0
      if (i === n && j === m) best = 0
      else {
        if (i < n && j < m && j + 1 >= nextLow && j + 1 <= nextHigh)
          best = pairCost(before[i], after[j]) + next[j + 1 - nextLow]
        if (i < n && j >= nextLow && j <= nextHigh) {
          const remove = removes[i] + next[j - nextLow]
          if (remove < best) { best = remove; direction = 1 }
        }
        if (j < m && j + 1 <= high) {
          const insert = inserts[j] + row[j + 1 - low]
          if (insert < best) { best = insert; direction = 2 }
        }
      }
      row[j - low] = Number.isFinite(best) ? checkCost(best) : Infinity
      if (trace) directions[offsets[i] + j - low] = direction
    }
    ;[row, next] = [next, row]
    nextLow = low
    nextHigh = high
  }
  const cost = next[0]
  if (!Number.isFinite(cost) || cost > bound)
    throw Error("Certified band lost a feasible path")
  if (!trace) return { cost }
  const actions = []
  let i = 0, j = 0
  while (i < n || j < m) {
    if (j < lows[i] || j > highs[i]) throw Error("Traceback escaped certified band")
    const direction = directions[offsets[i] + j - lows[i]]
    actions.push(direction)
    if (direction !== 2) i++
    if (direction !== 1) j++
  }
  return { cost, actions }
}
