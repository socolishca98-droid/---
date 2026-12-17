import { randomUUID } from "node:crypto"
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { requireStaff } from "@/lib/auth/session"
import { requireOrganization } from "@/lib/org"
import { prisma } from "@/lib/prisma"
import { assistantDraftSchema, readAssistantDraft } from "@/lib/logist-mobile/assistant-draft"

export const dynamic = "force-dynamic"
const inputSchema = z.object({ revision: z.string().uuid().nullable(), draft: assistantDraftSchema }).strict()
const deleteSchema = z.object({ revision: z.string().uuid() }).strict()
const conflict = () =>
  NextResponse.json(
    { error: "Черновик изменён в другом окне. Сначала сравните сохранённую версию.", code: "draft_conflict" },
    { status: 409 }
  )
async function body(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > 100_000) return null
  const raw = await request.text()
  if (raw.length > 100_000) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}
async function identity(request: NextRequest) {
  const auth = await requireStaff(request)
  if (!auth.ok) return { ok: false as const, response: auth.response }
  const org = requireOrganization(auth.value)
  if (!org.ok) return { ok: false as const, response: org.response }
  return { ok: true as const, where: { organizationId: org.organizationId, userId: org.userId } }
}

export async function GET(request: NextRequest) {
  const auth = await identity(request)
  if (!auth.ok) return auth.response
  try {
    const row = await prisma.assistantDraft.findFirst({
      where: auth.where,
      select: { payload: true, revision: true, updatedAt: true },
    })
    if (!row) return NextResponse.json({ draft: null, revision: null }, { headers: { "Cache-Control": "no-store" } })
    const draft = readAssistantDraft(row.payload)
    if (!draft)
      return NextResponse.json(
        { error: "Сохранённый черновик повреждён; он не будет перезаписан автоматически." },
        { status: 422 }
      )
    return NextResponse.json(
      { draft, revision: row.revision, updatedAt: row.updatedAt },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch {
    return NextResponse.json({ error: "Серверное сохранение черновика недоступно." }, { status: 503 })
  }
}

export async function PUT(request: NextRequest) {
  const auth = await identity(request)
  if (!auth.ok) return auth.response
  const parsed = inputSchema.safeParse(await body(request))
  if (!parsed.success) return NextResponse.json({ error: "Некорректный черновик." }, { status: 400 })
  const { revision, draft } = parsed.data
  try {
    const nextRevision = randomUUID()
    if (revision === null) {
      try {
        await prisma.assistantDraft.create({
          data: { ...auth.where, payload: JSON.stringify(draft), revision: nextRevision },
        })
      } catch (error) {
        if ((error as { code?: string })?.code === "P2002") return conflict()
        throw error
      }
      return NextResponse.json({ revision: nextRevision })
    }
    const updated = await prisma.assistantDraft.updateMany({
      where: { ...auth.where, revision },
      data: { payload: JSON.stringify(draft), revision: nextRevision, updatedAt: new Date() },
    })
    if (updated.count !== 1) return conflict()
    return NextResponse.json({ revision: nextRevision })
  } catch {
    return NextResponse.json({ error: "Не удалось сохранить черновик на сервере." }, { status: 503 })
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await identity(request)
  if (!auth.ok) return auth.response
  const parsed = deleteSchema.safeParse(await body(request))
  if (!parsed.success) return NextResponse.json({ error: "Некорректная версия черновика." }, { status: 400 })
  try {
    const deleted = await prisma.assistantDraft.deleteMany({ where: { ...auth.where, revision: parsed.data.revision } })
    if (deleted.count !== 1) return conflict()
    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: "Не удалось удалить черновик на сервере." }, { status: 503 })
  }
}
