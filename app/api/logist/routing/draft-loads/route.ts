import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization } from "@/lib/org"
import { prisma } from "@/lib/prisma"
import { baselineOrderContact, historicalAtiContact, linkedClientPhone } from "@/lib/ati/contact-policy"
import { linkedOrderCaches } from "@/lib/ati/linked-order-caches"

export const dynamic = "force-dynamic"
function point(value: unknown): { lat: number; lng: number } | null {
  if (!value || typeof value !== "object") return null
  const { lat, lng } = value as { lat?: unknown; lng?: unknown }
  return typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
    ? { lat, lng }
    : null
}
const schema = z.object({ ids: z.array(z.string().min(1).max(100)).max(200) }).strict()

// Re-read only requested rows belonging to the authenticated organisation.
// These are saved cache/order records, not a fresh ATI availability check.
export async function POST(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Некорректный список грузов" }, { status: 400 })
  const ids = [...new Set(parsed.data.ids)]
  if (ids.length === 0) return NextResponse.json({ loads: [] })
  try {
    const [caches, orders] = await Promise.all([
      prisma.atiCache.findMany({
        where: {
          organizationId: org.organizationId,
          id: { in: ids },
          status: { notIn: ["rejected", "taken", "expired", "archived"] },
        },
        select: {
          id: true,
          atiLoadId: true,
          routeFrom: true,
          routeTo: true,
          weight: true,
          volume: true,
          cargoType: true,
          truckType: true,
          price: true,
          priceStatus: true,
          vatIncluded: true,
          distance: true,
          firmName: true,
          contactPhone: true,
          scannedAt: true,
          loadingDate: true,
          status: true,
          rawJson: true,
        },
      }),
      prisma.order.findMany({
        where: {
          organizationId: org.organizationId,
          id: { in: ids },
          routeId: null,
          archivedAt: null,
          status: { notIn: ["delivered", "cancelled", "rejected", "expired"] },
        },
        select: {
          id: true,
          organizationId: true,
          routeFrom: true,
          routeTo: true,
          weight: true,
          volume: true,
          cargoType: true,
          price: true,
          priceStatus: true,
          agreedPrice: true,
          distance: true,
          clientName: true,
          clientContact: true,
          client: { select: { organizationId: true, phone: true } },
          source: true,
          atiCacheId: true,
          updatedAt: true,
        },
      }),
    ])
    const linkedCaches = await linkedOrderCaches(org.organizationId, orders)
    const loads = [
      ...caches.map((row) => {
        let raw: { fromPoint?: unknown; toPoint?: unknown; source?: unknown } = {}
        try {
          raw = JSON.parse(row.rawJson || "{}") ?? {}
        } catch {
          /* no usable stored points */
        }
        return {
          id: row.id,
          loadId: row.atiLoadId,
          fromCity: row.routeFrom,
          toCity: row.routeTo,
          weightKg: row.weight,
          volumeM3: row.volume,
          cargoType: row.cargoType,
          truckType: row.truckType,
          priceRub: row.price,
          priceStatus: row.priceStatus,
          priceWithNds: row.vatIncluded ? row.price : null,
          distanceKm: row.distance,
          firmName: row.firmName,
          firmUrl: null,
          contactPhone: historicalAtiContact(),
          scannedAt: row.scannedAt,
          loadingDate: row.loadingDate,
          status: row.status,
          fromPoint: point(raw.fromPoint),
          toPoint: point(raw.toPoint),
          source: raw.source === "exchange" ? "exchange" : "boards",
        }
      }),
      ...orders.map((row) => ({
        id: row.id,
        loadId: row.id,
        fromCity: row.routeFrom,
        toCity: row.routeTo,
        weightKg: row.weight,
        volumeM3: row.volume,
        cargoType: row.cargoType,
        priceRub: row.agreedPrice ?? row.price,
        priceStatus: row.agreedPrice && row.agreedPrice > 0 ? "CONFIRMED" : row.priceStatus,
        priceWithNds: null,
        distanceKm: row.distance,
        firmName: row.clientName,
        firmUrl: null,
        contactPhone: baselineOrderContact(
          row,
          {
            organizationId: org.organizationId,
            linkedCache: row.atiCacheId ? linkedCaches.get(row.atiCacheId) : null,
          },
          linkedClientPhone(org.organizationId, row.client)
        ),
        loadingDate: null,
        status: "new",
        isOwnOrder: true,
        updatedAt: row.updatedAt,
      })),
    ]
    return NextResponse.json({ loads }, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return NextResponse.json({ error: "Не удалось перечитать сохранённые грузы" }, { status: 500 })
  }
}
