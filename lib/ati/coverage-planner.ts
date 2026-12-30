// Offline planning primitive only. No caller schedules or sends ATI requests.
// It does not define API rights, request cadence, cursor semantics or persistence.
// A future integration must independently establish all of those with ATI.
export type CoverageTask = {
  organizationId: string
  accessScope: string // opaque connection generation, never a token or hash
  source: string
  region: string
  filterKey: string // canonical *complete* non-secret request semantics
  profileId: string
}

export type PlannedCoverageTask = CoverageTask & { profileIds: string[] }

/**
 * Select at most `budget` distinct pre-authorized tasks for one organization.
 * Only completely equivalent requests in the same access scope are merged.
 * Caller must apply every profile's own filters when distributing results.
 * `cursor` is supplied by the caller, not kept in process-local memory. A
 * production caller needs durable, transaction-safe state before using this.
 */
export function planCoverageTasks(input: {
  organizationId: string
  tasks: readonly CoverageTask[]
  budget: number
  cursor: number
}): { tasks: PlannedCoverageTask[]; nextCursor: number; foreignRejected: number; duplicates: number } {
  const unique = new Map<string, PlannedCoverageTask>()
  let foreignRejected = 0
  let duplicates = 0
  for (const task of input.tasks) {
    if (task.organizationId !== input.organizationId) {
      foreignRejected++
      continue
    }
    if (!task.organizationId || !task.accessScope || !task.source || !task.region || !task.filterKey || !task.profileId)
      continue
    const key = JSON.stringify([task.organizationId, task.accessScope, task.source, task.region, task.filterKey])
    const prior = unique.get(key)
    if (prior) {
      duplicates++
      if (!prior.profileIds.includes(task.profileId)) prior.profileIds.push(task.profileId)
    } else {
      unique.set(key, { ...task, profileIds: [task.profileId] })
    }
  }
  const pool = [...unique.values()]
  if (!pool.length) return { tasks: [], nextCursor: 0, foreignRejected, duplicates }
  const start = Number.isSafeInteger(input.cursor) && input.cursor >= 0 ? input.cursor % pool.length : 0
  const budget = Number.isSafeInteger(input.budget) && input.budget > 0 ? Math.min(input.budget, pool.length) : 0
  const tasks = Array.from({ length: budget }, (_, index) => pool[(start + index) % pool.length])
  return { tasks, nextCursor: (start + budget) % pool.length, foreignRejected, duplicates }
}
