/** Request boundary independent of Next and Prisma. The supplied operation
 * must resolve its plan, vehicle and load pool from the authenticated tenant;
 * client-provided plans or timestamps must never be used as trusted data. */
export type RecalculateAuthorization<R> =
  { ok: false; response: R } | { ok: true; organizationId: string; userId: string; isManager: boolean }

export interface RecalculateDependencies<R> {
  authorize(): Promise<RecalculateAuthorization<R>>
  enabled(): boolean
  reply(body: { ok: false; code: string; message?: string }, status: number): R
  /** Not provided until there is a trusted tenant-scoped snapshot loader and
   * a remainder planner that carries every reconstructed driving counter. */
  run?: (scope: { organizationId: string; userId: string }) => Promise<R>
}

export async function handleRecalculate<R>(deps: RecalculateDependencies<R>): Promise<R> {
  const scope = await deps.authorize()
  if (!scope.ok) return scope.response
  if (!scope.isManager) return deps.reply({ ok: false, code: "forbidden" }, 403)
  if (!deps.enabled()) return deps.reply({ ok: false, code: "leg_recalc_disabled" }, 409)
  if (!deps.run)
    return deps.reply(
      { ok: false, code: "leg_recalc_unavailable", message: "Пересчёт с префиксом ещё не доступен." },
      503
    )
  return deps.run({ organizationId: scope.organizationId, userId: scope.userId })
}
