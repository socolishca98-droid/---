import { NextRequest, NextResponse } from "next/server"

import { prisma } from "@/lib/prisma"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization, scopedWhere } from "@/lib/org"
import { fetchFirmContacts } from "@/lib/ati/contacts"
import { extractPhones } from "@/lib/clients/normalize"
import { getActiveAtiToken } from "@/lib/ati/connection"

export const dynamic = "force-dynamic"

export async function POST(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return auth.response
  const org = requireOrganization(auth.value)
  if (!org.ok) return org.response

  let body: { cacheId?: unknown; manualPhone?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ success: false, error: "Некорректное тело запроса" }, { status: 400 })
  }

  const cacheId = String(body.cacheId ?? "").trim()
  if (!cacheId || cacheId.length > 100) {
    return NextResponse.json({ success: false, error: "Нужен cacheId" }, { status: 400 })
  }

  try {
    const cache = await prisma.atiCache.findFirst({
      where: scopedWhere(org.organizationId, { id: cacheId }),
      select: { id: true, firmId: true, contactPhone: true, contactName: true, rawJson: true },
    })
    if (!cache) {
      return NextResponse.json({ success: false, error: "Груз не найден" }, { status: 404 })
    }

    // A dispatcher may enter a phone obtained independently (for example in ATI).
    // This never requests ATI and is scoped to the selected load and organisation.
    if (body.manualPhone !== undefined) {
      const phones = extractPhones(body.manualPhone)
      if (phones.length !== 1) {
        return NextResponse.json(
          { success: false, code: "invalid_phone", error: "Введите один полный номер телефона с кодом." },
          { status: 400 }
        )
      }
      await prisma.atiCache.updateMany({
        where: { id: cache.id, organizationId: org.organizationId },
        data: { contactPhone: phones[0], contactName: null },
      })
      return NextResponse.json({ success: true, phone: phones[0], name: null, manual: true })
    }

    // Контакт уже показан раньше — ATI не дёргаем
    if (cache.contactPhone && extractPhones(cache.contactPhone).length > 0) {
      return NextResponse.json({
        success: true,
        phone: cache.contactPhone,
        name: cache.contactName ?? null,
        cached: true,
      })
    }

    if (!cache.firmId) {
      return NextResponse.json(
        { success: false, error: "У этого груза фрахтователь не указан — контакт не узнать" },
        { status: 422 }
      )
    }

    let contactId: unknown = null
    try {
      contactId = JSON.parse(cache.rawJson || "{}").contactId
    } catch {
      // Old cache entries must be refreshed rather than guessing a contact ID.
    }
    if (typeof contactId !== "number" || !Number.isSafeInteger(contactId) || contactId < 0) {
      return NextResponse.json(
        {
          success: false,
          code: "contact_id_missing",
          error: "ATI не передала контакт этого груза. Откройте груз в ATI или обновите грузы площадки.",
        },
        { status: 422 }
      )
    }
    const ati = await getActiveAtiToken(org.organizationId)
    if (!ati.ok || !ati.token) {
      return NextResponse.json(
        { success: false, code: "ati_access", error: "Подключите ATI и проверьте доступ к контактам." },
        { status: 403 }
      )
    }
    const contacts = await fetchFirmContacts(cache.firmId, contactId, ati.token, org.organizationId)
    const phone = [contacts.phone, contacts.mobile].find((value) => extractPhones(value).length > 0) ?? null
    if (!phone) {
      return NextResponse.json(
        {
          success: false,
          code: "phone_unavailable",
          error: "ATI не вернула телефон указанного в грузе контакта. Откройте груз в ATI или выберите другой груз.",
        },
        { status: 422 }
      )
    }
    const saved = await prisma.atiCache.updateMany({
      where: { id: cache.id, organizationId: org.organizationId, firmId: cache.firmId, rawJson: cache.rawJson },
      data: { contactPhone: phone, contactName: contacts.name },
    })
    if (saved.count !== 1) {
      return NextResponse.json(
        {
          success: false,
          code: "load_changed",
          error: "Груз изменился во время запроса. Обновите его и попробуйте снова.",
        },
        { status: 409 }
      )
    }

    return NextResponse.json({
      success: true,
      phone,
      name: contacts.name ?? null,
      cached: false,
    })
  } catch (error) {
    if (error instanceof Error && error.message === "ATI_CONTACT_RATE_LIMIT") {
      return NextResponse.json(
        { success: false, code: "ati_rate_limit", error: "ATI ограничила запросы. Подождите и нажмите ещё раз." },
        { status: 429 }
      )
    }
    if (error instanceof Error && error.message === "ATI_CONTACT_ACCESS") {
      return NextResponse.json(
        { success: false, code: "ati_access", error: "ATI отказала в доступе к контакту. Проверьте токен и права." },
        { status: 403 }
      )
    }
    if (error instanceof Error && error.message === "ATI_CONTACT_UNAVAILABLE") {
      return NextResponse.json(
        {
          success: false,
          code: "ati_unavailable",
          error: "Не удалось получить этот контакт от ATI. Попробуйте позже или откройте груз в ATI.",
        },
        { status: 502 }
      )
    }
    console.error("[ATI contacts] ошибка:\n", error)
    return NextResponse.json({ success: false, error: "Не удалось получить контакт фрахтователя" }, { status: 500 })
  }
}
