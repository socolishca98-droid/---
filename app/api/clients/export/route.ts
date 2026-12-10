// app/api/clients/export/route.ts
//
// Выгрузка клиентской базы в CSV: бухгалтерия и сверка.
//
// GET /api/clients/export
//
// Отдаём всю базу своей организации одним файлом: разделитель «;», BOM,
// даты ДД.ММ.ГГГГ — Excel открывает как есть. Чужая организация сюда
// не попадает: список читается через listClients по организации сессии.

import { NextRequest, NextResponse } from "next/server"

import { requireStaffAuth } from "@/lib/api-auth"
import { requireStaffOrganization } from "@/lib/org"
import { toLocalDateKey } from "@/lib/dates"
import { listClients } from "@/lib/clients/service"
import { buildClientsCsv } from "@/lib/clients/export"

export const dynamic = "force-dynamic"

export async function GET(request: NextRequest) {
  const auth = await requireStaffAuth(request)
  if (auth.error) return auth.error

  const org = requireStaffOrganization(auth.user)
  if (!org.ok) return org.response

  try {
    // listClients уже загружает всю выборку для статистики; не обрезаем её
    // перед экспортом. Для очень больших баз понадобится потоковая выгрузка.
    const { clients } = await listClients({ organizationId: org.organizationId, limit: Number.MAX_SAFE_INTEGER })
    const csv = buildClientsCsv(clients)
    // Дата в имени файла — местный день, а не UTC
    const stamp = toLocalDateKey(new Date())

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="clients-${stamp}.csv"`,
        "X-Clients-Count": String(clients.length),
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "Не удалось выгрузить клиентскую базу"
    console.error("[clients/export] GET error:", message)
    return NextResponse.json({ success: false, error: "Внутренняя ошибка сервера" }, { status: 500 })
  }
}
