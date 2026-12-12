import { NextRequest, NextResponse } from "next/server"
import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization } from "@/lib/org"
import { prisma } from "@/lib/prisma"
import { DEMO_FEATURE_PREFIX, DEMO_VEHICLES } from "@/lib/fleet/demo-vehicles"

/** Создаём только в организации текущей сессии; чужой organizationId не принимается. */
export async function POST(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error
  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return org.response

  try {
    // Параллельные запросы могут одновременно увидеть отсутствие номера. В этом
    // случае уникальный индекс откатит транзакцию, и повтор прочитает запись.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = await prisma.$transaction(async (tx) => {
          // Включаем архив: повторное нажатие не воскрешает удалённые из списка записи.
          const existing = await tx.vehicle.findMany({
            where: { organizationId: org.organizationId },
            select: { plate: true, features: true },
          })
          const plates = new Set(existing.map((vehicle) => vehicle.plate))
          const markers = new Set<string>()
          for (const vehicle of existing) {
            try {
              const features: unknown = JSON.parse(vehicle.features)
              if (Array.isArray(features)) {
                for (const feature of features) {
                  if (typeof feature === "string" && feature.startsWith(DEMO_FEATURE_PREFIX)) markers.add(feature)
                }
              }
            } catch {
              // Старые записи могут хранить особенности в другом формате.
            }
          }
          const missing = DEMO_VEHICLES.filter(
            (vehicle) => !plates.has(vehicle.plate) && !markers.has(`${DEMO_FEATURE_PREFIX}${vehicle.id}`)
          )
          if (missing.length) {
            await tx.vehicle.createMany({
              data: missing.map(({ id: _id, ...vehicle }) => ({
                ...vehicle,
                organizationId: org.organizationId,
                status: "available",
              })),
            })
          }
          return { created: missing.length, skipped: DEMO_VEHICLES.length - missing.length }
        })
        return NextResponse.json({ success: true, ...result })
      } catch (error) {
        if (attempt < 2 && typeof error === "object" && error !== null && "code" in error && error.code === "P2002")
          continue
        throw error
      }
    }
  } catch (error) {
    console.error("[Vehicles] Demo fleet creation error:", error)
  }
  return NextResponse.json(
    { success: false, error: "Не удалось добавить тестовые машины. Попробуйте ещё раз." },
    { status: 500 }
  )
}
