import { NextRequest, NextResponse } from "next/server"
import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization } from "@/lib/org"
import { handleRecalculate } from "@/lib/routing/recalculate-handler"
import { runRecalculateOperation } from "@/lib/routing/recalculate-operation"
import { loadRecalculationSnapshot } from "@/lib/routing/service"

export const dynamic = "force-dynamic"
const reply = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })
export async function POST(request: NextRequest) {
  return handleRecalculate({
    authorize: async () => {
      const auth = await requireStaffAuth(request)
      if (auth.error) return { ok: false as const, response: auth.error }
      const org = requireStaffOrganization(auth.user)
      if (!org.ok) return { ok: false as const, response: org.response }
      return { ok: true as const, organizationId: org.organizationId, userId: org.userId, isManager: org.isManager }
    },
    enabled: () => process.env.ROUTE_LEG_RECALC === "1",
    reply,
    run: async (scope) => {
      try {
        const raw = await request.json().catch(() => null)
        const result = await runRecalculateOperation(raw, scope, {
          now: () => new Date(),
          load: loadRecalculationSnapshot,
        })
        return reply(result.body, result.status)
      } catch {
        return reply(
          { ok: false, code: "prefix_infeasible", issues: ["Не удалось безопасно восстановить маршрут"] },
          409
        )
      }
    },
  })
}
