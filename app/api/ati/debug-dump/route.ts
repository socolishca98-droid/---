// app/api/ati/debug-dump/route.ts
import { requireStaffAuth } from "@/lib/api-auth"
import {requireStaffOrganization, scopedWhere} from "@/lib/org"
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"

export async function GET(req: NextRequest) {
  const __auth = await requireStaffAuth(req);
  if (__auth.error) return __auth.error;
  const __org = requireStaffOrganization(__auth.user);
  if (!__org.ok) return __org.response;


  const url = new URL(req.url)
  const mode = url.searchParams.get("mode")

  if (mode === "raw") {
    // Raw supplier payloads may contain protected contact information.
    return NextResponse.json({ error: "Сырые данные ATI недоступны" }, { status: 403 })
  }

  const items = await prisma.atiCache.findMany({
    where: scopedWhere(__org.organizationId),
    take: 50,
    orderBy: { scannedAt: "desc" },
    select: {
      atiLoadId: true,
      routeFrom: true,
      routeFromId: true,
      routeTo: true,
      routeToId: true,
      distance: true,
    },
  })

  return NextResponse.json(items)
}