import { z } from "zod"
import { parseRouteDeadline } from "@/lib/routing/deadline"

// Recovery data excludes phones, tokens and calculated routes; cached data
// must be re-read before planning again.
const id = z.string().min(1).max(100)
export const assistantDraftSchema = z
  .object({
    version: z.literal(1),
    savedAt: z
      .string()
      .max(40)
      .refine((value) => Number.isFinite(Date.parse(value))),
    startCity: z.string().max(300),
    returnCity: z.string().max(200).optional(),
    returnBy: z
      .string()
      .refine((value) => Boolean(parseRouteDeadline(value)))
      .optional(),
    vehicleId: z.string().max(100),
    maxHours: z.number().finite().min(1).max(336),
    detourKm: z.number().finite().min(0).max(3000),
    startRadiusKm: z.number().finite().min(0).max(3000),
    keepIds: z.array(id).max(200),
    excludeIds: z.array(id).max(200),
    prices: z.record(id, z.number().int().positive().max(2147483647)),
    dispatchUncertain: z.boolean(),
  })
  .strict()
  .superRefine((value, context) => {
    const ids = [...value.keepIds, ...value.excludeIds]
    if (
      ids.length > 200 ||
      new Set(ids).size !== ids.length ||
      Object.keys(value.prices).some((item) => !value.keepIds.includes(item))
    )
      context.addIssue({ code: "custom", message: "inconsistent draft" })
  })
export type AssistantDraft = z.infer<typeof assistantDraftSchema>
export function readAssistantDraft(raw: string | null): AssistantDraft | null {
  if (!raw || raw.length > 100_000) return null
  try {
    const parsed = assistantDraftSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
export function assistantDraftKey(organizationId: string, userId: string): string {
  return `assistant-draft-v1:${encodeURIComponent(organizationId)}:${encodeURIComponent(userId)}`
}
