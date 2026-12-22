/** Select only ATI ids already loaded by the diagnostic script itself. */
export function selectedAtiIds(rows: ReadonlyArray<{ atiLoadId: string }>): string[] {
  return [...new Set(rows.map(row => row.atiLoadId).filter(id => typeof id === "string" && id.trim().length > 0))]
}

/** Injectable boundary keeps this diagnostic's own pool explicit and testable. */
export async function planLoadedAti<T>(
  rows: ReadonlyArray<{ atiLoadId: string }>,
  organisationId: string,
  plan: (input: { organisationId: string; source: "ati"; poolLimit: number; selectedIds: string[] }) => Promise<T>
): Promise<T> {
  return plan({ organisationId, source: "ati", poolLimit: 120, selectedIds: selectedAtiIds(rows) })
}
