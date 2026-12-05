import { NextRequest, NextResponse } from "next/server"
import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization } from "@/lib/org"
import { parseAddress } from "@/lib/routing/geo/address"
import { geocodeRoutePlaces } from "@/lib/routing/geo/route-geocoder"

export const dynamic = "force-dynamic"
export const maxDuration = 30

/** Resolve the address the dispatcher actually entered, never just its city. */
export async function POST(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error
  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return org.response

  const body = (await request.json().catch(() => null)) as { address?: unknown } | null
  const address = typeof body?.address === "string" ? body.address.trim() : ""
  const parsed = parseAddress(address)
  const house = parsed.street?.match(/(?:^|[\s,])(?:дом\s*|д\.?\s*)?(\d+[а-яa-z]?(?:[/-]\d+[а-яa-z]?)?)\s*$/i)
  if (
    !address ||
    address.length > 200 ||
    !parsed.city ||
    !parsed.street ||
    !house ||
    !parsed.street.slice(0, house.index).trim()
  ) {
    return NextResponse.json({ ok: false, error: "Укажите город, улицу и номер дома точки старта" }, { status: 400 })
  }
  const point = (await geocodeRoutePlaces([address])).get(address)
  if (!point) {
    return NextResponse.json(
      { ok: false, error: "Не удалось определить координаты этого адреса. Проверьте город, улицу и номер дома." },
      { status: 422 }
    )
  }
  return NextResponse.json({
    ok: true,
    point,
    note: "Координаты адреса получены геокодером; проверьте точность адреса.",
  })
}
