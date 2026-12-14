/** Merge independent searches without losing a successful result if the other fails.
 * Return loads come first so the bounded planning pool considers them first. */
export function mergeExtensionResults<T extends { id: string | number }>(
  nearby: { ok: boolean; rows: T[] },
  home: { ok: boolean; rows: T[] },
  existingIds: Iterable<string>
): T[] {
  const seen = new Set(existingIds)
  const added: T[] = []
  for (const row of [...(home.ok ? home.rows : []), ...(nearby.ok ? nearby.rows : [])]) {
    const id = String(row.id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    added.push(row)
  }
  return added
}
