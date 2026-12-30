import { NextRequest, NextResponse } from "next/server"
import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization } from "@/lib/org"
import { prisma } from "@/lib/prisma"
import { importOrdersCsv, ORDERS_CSV_MAX_BYTES, type ManualImportLoad } from "@/lib/import/orders-csv"
import { loadPlaces } from "@/lib/routing/geo/places"
import { cityKey } from "@/lib/routing/geo/address"
import { geoSource } from "@/lib/routing/service"

export const dynamic = "force-dynamic"
const headers = { "Cache-Control": "private, no-store" }
const reply = (value: unknown, status = 200) => NextResponse.json(value, { status, headers })
async function authorize(req: NextRequest) {
  const auth = await requireStaffAuth(req)
  if (auth.error) return { ok: false as const, response: auth.error }
  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return { ok: false as const, response: org.response }
  if (!org.isManager) return { ok: false as const, response: reply({ ok: false, code: "forbidden" }, 403) }
  return { ok: true as const, organizationId: org.organizationId, userId: org.userId }
}
async function readBytes(req: NextRequest): Promise<Uint8Array | null> {
  const length = req.headers.get("content-length")
  if (length && Number(length) > ORDERS_CSV_MAX_BYTES) return null
  const reader = req.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      total += next.value.byteLength
      if (total > ORDERS_CSV_MAX_BYTES) {
        await reader.cancel()
        return null
      }
      chunks.push(next.value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}
function dataFor(load: ManualImportLoad, userId: string) {
  return {
    organizationId: load.organizationId,
    source: "manual_import",
    loadId: load.id,
    externalId: load.externalId,
    routeFrom: load.routeFrom,
    routeTo: load.routeTo,
    loadingDate: new Date(load.loadingDate),
    loadingEnd: load.loadingEnd ? new Date(load.loadingEnd) : null,
    weight: load.weight,
    volume: load.volume,
    truckType: load.truckType,
    price: load.price,
    customer: load.customer,
    comment: load.comment,
    payload: JSON.stringify(load),
    importedAt: new Date(load.scannedAt),
    expiresAt: new Date(load.expiresAt),
    enteredById: userId,
  }
}
export async function GET(request: NextRequest) {
  const scope = await authorize(request)
  if (!scope.ok) return scope.response
  if (process.env.ROUTE_MANUAL_IMPORT !== "1") return reply({ enabled: false })
  if (process.env.ROUTE_MANUAL_IMPORT_STORE !== "1")
    return reply({ enabled: true, stored: false, accepted: [], maxBytes: ORDERS_CSV_MAX_BYTES })
  try {
    const now = new Date()
    const rows = await prisma.manualImportedLoad.findMany({
      where: { organizationId: scope.organizationId, source: "manual_import", expiresAt: { gt: now } },
      select: { payload: true },
      orderBy: [{ importedAt: "desc" }, { id: "desc" }],
      take: 200,
    })
    const accepted = rows.flatMap((row: { payload: string }) => {
      try {
        const value: unknown = JSON.parse(row.payload)
        return value && typeof value === "object" && (value as ManualImportLoad).organizationId === scope.organizationId
          ? [value]
          : []
      } catch {
        return []
      }
    })
    return reply({ enabled: true, stored: true, accepted, maxBytes: ORDERS_CSV_MAX_BYTES })
  } catch {
    return reply(
      {
        enabled: true,
        ok: false,
        code: "manual_store_unavailable",
        message: "Хранение импортированных грузов недоступно: требуется обновление базы.",
      },
      503
    )
  }
}
export async function POST(request: NextRequest) {
  const scope = await authorize(request)
  if (!scope.ok) return scope.response
  if (process.env.ROUTE_MANUAL_IMPORT !== "1") return reply({ ok: false, code: "manual_import_disabled" }, 409)
  try {
    const bytes = await readBytes(request)
    if (!bytes) return reply({ ok: false, code: "file_too_large" }, 413)
    const cache = new Map<string, Awaited<ReturnType<typeof loadPlaces>>>()
    const resolver = async (city: string) => {
      let found = cache.get(city)
      if (!found) {
        found = await loadPlaces([city], geoSource)
        cache.set(city, found)
      }
      return found.places.get(cityKey(city)) ?? null
    }
    const result = await importOrdersCsv(bytes, scope.organizationId, resolver)
    if (process.env.ROUTE_MANUAL_IMPORT_STORE === "1") {
      await prisma.$transaction(async (tx: Pick<typeof prisma, "manualImportedLoad">) => {
        for (const load of result.accepted) {
          const data = dataFor(load, scope.userId)
          if (load.externalId)
            await tx.manualImportedLoad.upsert({
              where: {
                organizationId_externalId: { organizationId: scope.organizationId, externalId: load.externalId },
              },
              create: data,
              update: data,
            })
          else await tx.manualImportedLoad.create({ data })
        }
      })
    }
    return reply({ ok: true, stored: process.env.ROUTE_MANUAL_IMPORT_STORE === "1", ...result })
  } catch {
    return reply({ ok: false, code: "manual_import_unavailable", message: "Не удалось обработать файл" }, 503)
  }
}
export async function DELETE(request: NextRequest) {
  const scope = await authorize(request)
  if (!scope.ok) return scope.response
  if (process.env.ROUTE_MANUAL_IMPORT !== "1") return reply({ ok: false, code: "manual_import_disabled" }, 409)
  if (process.env.ROUTE_MANUAL_IMPORT_STORE !== "1") return reply({ ok: true, stored: false })
  try {
    await prisma.manualImportedLoad.deleteMany({
      where: { organizationId: scope.organizationId, source: "manual_import" },
    })
    return reply({ ok: true, stored: true })
  } catch {
    return reply(
      {
        ok: false,
        code: "manual_store_unavailable",
        message: "Хранение импортированных грузов недоступно: требуется обновление базы.",
      },
      503
    )
  }
}
