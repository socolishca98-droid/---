// app/lm/organization/page.tsx — организация и коды приглашений.
//
// Админ с телефона должен уметь выдать доступ новому логисту, не открывая
// компьютер: создать код, скопировать его или ссылку и отозвать, если код
// ушёл не туда. Всё это умещается в две карточки.
//
// Здесь же — подключение ATI.SU: свой токен организации можно вставить
// с телефона, не открывая компьютер.
//
// API: GET /api/organization, GET|POST /api/organization/invites,
// DELETE /api/organization/invites/{id}, GET|POST|DELETE /api/ati/connection,
// POST /api/ati/connection/check, GET|PUT|DELETE /api/mail/settings,
// POST /api/mail/settings/check.

"use client"

import { useCallback, useEffect, useState } from "react"
import { notifyAtiConnectionChanged } from "@/lib/ati/connection-events"
import Link from "next/link"
import { toast } from "sonner"
import {
  Building2,
  Car,
  Check,
  History,
  Copy,
  FileText,
  Link2,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  Trash2,
  Unplug,
  Truck,
  UserPlus,
  Users,
  X,
} from "lucide-react"

import { LogistHeader } from "@/components/logist-mobile/app-header"
import { ActionButton, Card, EmptyState, ErrorState, LinkRow, ListSkeleton } from "@/components/logist-mobile/ui"
import { useStaffSession } from "@/hooks/use-staff-session"
import { formatDateShort, plural } from "@/lib/logist-mobile/format"

const EXPIRY_OPTIONS = [
  { id: "30", label: "30 дней" },
  { id: "90", label: "90 дней" },
  { id: "none", label: "Бессрочно" },
]

interface OrgResponse {
  success: boolean
  organization: { id: string; name: string; createdAt: string }
  summary: { members: number; pending: number; drivers: number; vehicles: number; activeInvites: number }
  me: { id: string; role: string; isAdmin: boolean }
  error?: string
}

interface MailStatus {
  success: boolean
  connected: boolean
  connection: {
    host: string
    port: number
    secure: boolean
    username: string
    fromName: string | null
    fromEmail: string
    status: string
    lastCheckAt: string | null
    lastError: string | null
  } | null
}

interface AtiStatus {
  success: boolean
  connected: boolean
  oauthAvailable: boolean
  connection: {
    kind: string
    status: string
    firmId: number | null
    firmName: string | null
    expiresAt: string | null
    lastCheckAt: string | null
    lastError: string | null
  } | null
}

interface InviteRow {
  id: string
  code: string
  role: string
  expiresAt: string | null
  maxUses: number | null
  usedCount: number | null
  usesLeft: number | null
  revokedAt: string | null
  createdAt: string
  status: string
  registeredUsers: number
}

interface InvitesResponse {
  success: boolean
  invites: InviteRow[]
  error?: string
}

const ROLE_LABELS: Record<string, string> = {
  admin: "Администратор",
  logist: "Логист",
}

function inviteLink(code: string): string {
  if (typeof window === "undefined") return ""
  return `${window.location.origin}/register?invite=${code.replace(/-/g, "")}`
}

async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} скопирован`)
  } catch {
    toast.error("Браузер не дал скопировать — выделите вручную")
  }
}

export default function MobileOrganizationPage() {
  const { user } = useStaffSession()

  const [org, setOrg] = useState<OrgResponse | null>(null)
  const [invites, setInvites] = useState<InviteRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [role, setRole] = useState("logist")
  const [expiry, setExpiry] = useState("30")
  const [creating, setCreating] = useState(false)
  const [freshCode, setFreshCode] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  // Подключение ATI.SU: токен организации, проверка и отключение
  const [ati, setAti] = useState<AtiStatus | null>(null)
  const [token, setToken] = useState("")
  const [atiBusy, setAtiBusy] = useState(false)

  // Почта организации: сервер, ящик и пароль приложения
  const [mail, setMail] = useState<MailStatus | null>(null)
  const [mailHost, setMailHost] = useState("smtp.yandex.ru")
  const [mailSecure, setMailSecure] = useState(true)
  const [mailPort, setMailPort] = useState(465)
  const [mailUser, setMailUser] = useState("")
  const [mailPassword, setMailPassword] = useState("")
  const [mailBusy, setMailBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [orgRes, invitesRes] = await Promise.all([
        fetch("/api/organization", { cache: "no-store" }),
        // Коды приглашений доступны обеим штабным ролям
        fetch("/api/organization/invites", { cache: "no-store" }),
      ])
      const orgData = (await orgRes.json().catch(() => null)) as OrgResponse | null
      if (!orgRes.ok || !orgData?.success) {
        setError(orgData?.error || "Не удалось загрузить организацию")
        return
      }
      setOrg(orgData)

      const invitesData = (await invitesRes.json().catch(() => null)) as InvitesResponse | null
      setInvites(invitesData?.invites ?? [])

      const atiRes = await fetch("/api/ati/connection", { cache: "no-store" })
      const atiData = (await atiRes.json().catch(() => null)) as AtiStatus | null
      setAti(atiData)

      const mailRes = await fetch("/api/mail/settings", { cache: "no-store" })
      const mailData = (await mailRes.json().catch(() => null)) as MailStatus | null
      setMail(mailData)
      if (mailData?.connection) {
        setMailHost(mailData.connection.host)
        setMailPort(Number(mailData.connection.port) || 465)
        setMailSecure(Boolean(mailData.connection.secure))
        setMailUser(mailData.connection.username ?? "")
      }
    } catch {
      setError("Сервер недоступен")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (user) void load()
  }, [user, load])

  const createInvite = async () => {
    setCreating(true)
    try {
      const response = await fetch("/api/organization/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role,
          expiresInDays: expiry === "none" ? null : Number(expiry),
          maxUses: null,
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "Не удалось создать код")
        return
      }
      setFreshCode(data.invite.code)
      setInvites((prev) => [data.invite, ...prev])
      setFormOpen(false)
      toast.success(`Код ${data.invite.code} создан`)
    } catch {
      toast.error("Ошибка соединения")
    } finally {
      setCreating(false)
    }
  }

  const revoke = async (invite: InviteRow) => {
    setBusyId(invite.id)
    try {
      const response = await fetch(`/api/organization/invites/${invite.id}`, { method: "DELETE" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "Не удалось отозвать код")
        return
      }
      setInvites((prev) =>
        prev.map((row) =>
          row.id === invite.id ? { ...row, status: "revoked", revokedAt: new Date().toISOString() } : row
        )
      )
      if (freshCode === invite.code) setFreshCode(null)
      toast.success("Код отозван")
    } catch {
      toast.error("Ошибка соединения")
    } finally {
      setBusyId(null)
    }
  }

  const activeInvites = invites.filter((invite) => invite.status === "active")
  const connection = ati?.connection ?? null

  const reloadAti = async () => {
    const response = await fetch("/api/ati/connection", { cache: "no-store" })
    setAti((await response.json().catch(() => null)) as AtiStatus | null)
  }

  const saveToken = async () => {
    if (!token.trim()) {
      toast.error("Вставьте access_token ATI.SU")
      return
    }
    setAtiBusy(true)
    try {
      const response = await fetch("/api/ati/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim() }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "Не удалось сохранить токен")
        return
      }
      notifyAtiConnectionChanged()
      toast.success("Токен сохранён")
      setToken("")
      await reloadAti()
    } catch {
      toast.error("Ошибка соединения")
    } finally {
      setAtiBusy(false)
    }
  }

  const checkConnection = async () => {
    setAtiBusy(true)
    try {
      const response = await fetch("/api/ati/connection/check", { method: "POST" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "ATI.SU не ответил")
        await reloadAti()
        return
      }
      toast.success(`Подключено: ${data.firmName || "аккаунт ATI.SU"}`)
      await reloadAti()
    } catch {
      toast.error("Ошибка соединения")
    } finally {
      setAtiBusy(false)
    }
  }

  const mailConnection = mail?.connection ?? null

  const reloadMail = async () => {
    const response = await fetch("/api/mail/settings", { cache: "no-store" })
    const data = (await response.json().catch(() => null)) as MailStatus | null
    setMail(data)
    if (data?.connection) {
      setMailHost(data.connection.host)
      setMailPort(Number(data.connection.port) || 465)
      setMailSecure(Boolean(data.connection.secure))
      setMailUser(data.connection.username ?? "")
    }
  }

  const applyMailPreset = (host: string) => {
    setMailHost(host)
    setMailPort(465)
    setMailSecure(true)
  }

  const saveMail = async () => {
    if (!mailUser.trim() || !mailHost.trim()) {
      toast.error("Укажите сервер и ящик")
      return
    }
    if (!mailConnection && !mailPassword) {
      toast.error("Укажите пароль приложения")
      return
    }
    setMailBusy(true)
    try {
      const response = await fetch("/api/mail/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: mailHost.trim(),
          port: mailPort,
          secure: mailSecure,
          username: mailUser.trim(),
          fromEmail: mailUser.trim(),
          fromName: null,
          password: mailPassword || null,
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "Не удалось сохранить почту")
        return
      }
      toast.success("Настройки почты сохранены")
      setMailPassword("")
      await reloadMail()
    } catch {
      toast.error("Ошибка соединения")
    } finally {
      setMailBusy(false)
    }
  }

  const checkMail = async () => {
    setMailBusy(true)
    try {
      const response = await fetch("/api/mail/settings/check", { method: "POST" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "Почта не ответила")
        await reloadMail()
        return
      }
      toast.success("Почта работает: письма будут уходить с вашего ящика")
      await reloadMail()
    } catch {
      toast.error("Ошибка соединения")
    } finally {
      setMailBusy(false)
    }
  }

  const disconnectMail = async () => {
    setMailBusy(true)
    try {
      const response = await fetch("/api/mail/settings", { method: "DELETE" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "Не удалось отключить")
        return
      }
      toast.success("Почта отключена")
      setMailPassword("")
      await reloadMail()
    } catch {
      toast.error("Ошибка соединения")
    } finally {
      setMailBusy(false)
    }
  }

  const disconnectAti = async () => {
    setAtiBusy(true)
    try {
      const response = await fetch("/api/ati/connection", { method: "DELETE" })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data?.success) {
        toast.error(data?.error || "Не удалось отключить")
        return
      }
      notifyAtiConnectionChanged()
      toast.success("ATI.SU отключён")
      await reloadAti()
    } catch {
      toast.error("Ошибка соединения")
    } finally {
      setAtiBusy(false)
    }
  }

  return (
    <>
      <LogistHeader
        title="Организация"
        subtitle={org?.organization.name ?? "Компания и доступы"}
        userName={user?.name}
      />

      <div className="space-y-3 px-4 pt-4">
        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : loading ? (
          <ListSkeleton rows={3} />
        ) : (
          <>
            <Card>
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-amber-400">
                  <Building2 className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[16px] font-semibold leading-snug text-foreground">{org?.organization.name}</p>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    Ваша роль: {ROLE_LABELS[org?.me.role ?? ""] ?? org?.me.role}
                  </p>
                </div>
              </div>

              <div className="mt-3.5 grid grid-cols-2 gap-2.5">
                <SummaryTile
                  icon={<Users className="h-4 w-4" />}
                  label="Сотрудники"
                  value={org?.summary.members ?? 0}
                />
                <SummaryTile
                  icon={<UserPlus className="h-4 w-4" />}
                  label="Ждут одобрения"
                  value={org?.summary.pending ?? 0}
                  href="/lm/users"
                  tone={(org?.summary.pending ?? 0) > 0 ? "warn" : "default"}
                  hint={(org?.summary.pending ?? 0) > 0 ? "открыть заявки" : undefined}
                />
                <SummaryTile
                  icon={<Truck className="h-4 w-4" />}
                  label="Водители"
                  value={org?.summary.drivers ?? 0}
                  href="/lm/drivers"
                />
                <SummaryTile
                  icon={<Car className="h-4 w-4" />}
                  label="Машины"
                  value={org?.summary.vehicles ?? 0}
                  href="/lm/fleet"
                />
              </div>

              {(org?.summary.pending ?? 0) > 0 ? (
                <p className="mt-3 rounded-xl bg-warning/[0.12] px-3 py-2 text-[12.5px] text-warning">
                  {org?.summary.pending}{" "}
                  {plural(org?.summary.pending ?? 0, ["заявка ждёт", "заявки ждут", "заявок ждут"])} одобрения —
                  откройте «Сотрудников», чтобы одобрить.
                </p>
              ) : null}
            </Card>

            {/* Реквизиты для документов: с телефона путь к ним был только
                «Автопарк» → «Настройки». Ведём прямо к полям из организации. */}
            <Card className="space-y-2.5">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-amber-400">
                  <FileText className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold leading-snug text-foreground">Реквизиты для документов</p>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    ИНН, КПП, ОГРН, банк и подписант печатаются в накладной, путевом листе, заявке и счёте.
                  </p>
                </div>
              </div>
              <Link
                href="/lm/settings#requisites"
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-amber-500 text-[15px] font-semibold text-zinc-950 active:opacity-70"
              >
                Заполнить реквизиты
              </Link>
            </Card>

            {freshCode ? (
              <Card className="border-success/25 bg-success/[0.07]">
                <p className="text-[13px] text-success">Новый код приглашения — передайте его сотруднику:</p>
                <p className="mt-2 select-all text-center text-[24px] font-semibold tracking-[0.12em] text-foreground">
                  {freshCode}
                </p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <ActionButton onClick={() => void copyText(freshCode, "Код")}>
                    <Copy className="h-4 w-4" /> Код
                  </ActionButton>
                  <ActionButton onClick={() => void copyText(inviteLink(freshCode), "Ссылка-приглашение")}>
                    <Link2 className="h-4 w-4" /> Ссылку
                  </ActionButton>
                </div>
                <p className="mt-2 text-[12px] text-success/80">
                  Ссылка открывает регистрацию с уже подставленным кодом.
                </p>
              </Card>
            ) : null}

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[12px] uppercase tracking-wide text-muted-foreground">Коды приглашений</p>
                <button
                  type="button"
                  onClick={() => setFormOpen((value) => !value)}
                  className="flex items-center gap-1.5 text-[13px] font-medium text-amber-400"
                >
                  {formOpen ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  {formOpen ? "Отмена" : "Создать"}
                </button>
              </div>

              {formOpen ? (
                <Card className="mb-3 space-y-3">
                  <div>
                    <p className="mb-1.5 text-[13px] text-muted-foreground">Кого приглашаем</p>
                    <div className="grid grid-cols-2 gap-2">
                      {[
                        { id: "logist", label: "Логист" },
                        { id: "admin", label: "Администратор" },
                      ].map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => setRole(option.id)}
                          className={`min-h-[44px] rounded-xl text-[14px] font-medium ${
                            role === option.id
                              ? "bg-primary/20 text-amber-400"
                              : "bg-secondary text-foreground active:opacity-70"
                          }`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="mb-1.5 text-[13px] text-muted-foreground">Срок действия кода</p>
                    <div className="grid grid-cols-3 gap-2">
                      {EXPIRY_OPTIONS.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => setExpiry(option.id)}
                          className={`min-h-[44px] rounded-xl text-[13.5px] font-medium ${
                            expiry === option.id
                              ? "bg-primary/20 text-amber-400"
                              : "bg-secondary text-foreground active:opacity-70"
                          }`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <ActionButton tone="primary" full disabled={creating} onClick={() => void createInvite()}>
                    {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                    Создать код
                  </ActionButton>
                </Card>
              ) : null}

              {invites.length === 0 ? (
                <EmptyState
                  icon={<UserPlus className="h-6 w-6" />}
                  title="Кодов пока нет"
                  description="Создайте код — по нему сотрудник зарегистрируется и попадёт в компанию."
                />
              ) : (
                <div className="space-y-2.5">
                  {invites.map((invite) => {
                    const revoked = invite.status !== "active"
                    return (
                      <Card key={invite.id} className={revoked ? "opacity-60" : ""}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="select-all text-[16px] font-semibold tracking-[0.08em] text-foreground">
                              {invite.code}
                            </p>
                            <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                              {ROLE_LABELS[invite.role] ?? invite.role}
                              {invite.expiresAt
                                ? ` · до ${new Date(invite.expiresAt).toLocaleDateString("ru-RU")}`
                                : " · бессрочный"}
                            </p>
                            <p className="mt-0.5 text-[12px] text-muted-foreground">
                              {revoked
                                ? "Отозван"
                                : invite.maxUses
                                  ? `Использован ${invite.usedCount ?? 0} из ${invite.maxUses}`
                                  : `Использований: ${invite.usedCount ?? 0}${
                                      invite.registeredUsers !== (invite.usedCount ?? 0)
                                        ? ` · регистраций ${invite.registeredUsers}`
                                        : ""
                                    }`}
                            </p>
                          </div>
                          {revoked ? (
                            <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[11.5px] text-muted-foreground">
                              не действует
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full bg-success/15 px-2 py-0.5 text-[11.5px] text-success">
                              активен
                            </span>
                          )}
                        </div>

                        {!revoked ? (
                          <div className="mt-3 grid grid-cols-3 gap-2">
                            <ActionButton onClick={() => void copyText(invite.code, "Код")}>
                              <Copy className="h-4 w-4" /> Код
                            </ActionButton>
                            <ActionButton onClick={() => void copyText(inviteLink(invite.code), "Ссылка")}>
                              <Check className="h-4 w-4" /> Ссылка
                            </ActionButton>
                            <ActionButton
                              tone="danger"
                              disabled={busyId === invite.id}
                              onClick={() => void revoke(invite)}
                            >
                              {busyId === invite.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Trash2 className="h-4 w-4" />
                              )}
                              Отозвать
                            </ActionButton>
                          </div>
                        ) : null}
                      </Card>
                    )
                  })}
                </div>
              )}

              {activeInvites.length === 0 && invites.length > 0 ? (
                <p className="mt-2 px-1 text-[12px] text-muted-foreground">
                  Активных кодов нет — создайте новый, чтобы пригласить сотрудника.
                </p>
              ) : null}
            </div>

            {/* Подключение ATI.SU — свой аккаунт организации */}
            <div>
              <p className="mb-2 px-1 text-[12px] uppercase tracking-wide text-muted-foreground">ATI.SU</p>
              <Card className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[14.5px] font-medium text-foreground">
                      {connection ? connection.firmName || "Аккаунт подключён" : "Не подключено"}
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                      {connection
                        ? `статус: ${connection.status === "active" ? "активен" : connection.status}${
                            connection.lastCheckAt ? ` · проверен ${formatDateShort(connection.lastCheckAt)}` : ""
                          }`
                        : "Без токена работают только демо-данные: поиск грузов и контакты перевозчиков требуют аккаунта ATI.SU"}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium ${
                      connection?.status === "active"
                        ? "bg-success/15 text-success"
                        : connection
                          ? "bg-warning/15 text-warning"
                          : "bg-secondary text-muted-foreground"
                    }`}
                  >
                    {connection?.status === "active" ? "работает" : connection ? "проверить" : "выключено"}
                  </span>
                </div>

                {connection?.lastError ? (
                  <p className="rounded-xl bg-destructive/[0.08] px-3 py-2 text-[12.5px] text-destructive">
                    {connection.lastError}
                  </p>
                ) : null}

                <label className="block">
                  <span className="text-[12.5px] text-muted-foreground">
                    {connection ? "Заменить токен" : "Постоянный токен из «Мои токены» ATI.SU"}
                  </span>
                  <input
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    placeholder="Ключ доступа из личного кабинета"
                    autoComplete="off"
                    className={inputInline}
                  />
                </label>

                <div className="flex flex-wrap gap-2">
                  <ActionButton tone="primary" disabled={atiBusy} onClick={() => void saveToken()}>
                    {atiBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}
                    Сохранить
                  </ActionButton>
                  {connection ? (
                    <>
                      <ActionButton disabled={atiBusy} onClick={() => void checkConnection()}>
                        <RefreshCw className="h-4 w-4" /> Проверить
                      </ActionButton>
                      <ActionButton tone="danger" disabled={atiBusy} onClick={() => void disconnectAti()}>
                        <Unplug className="h-4 w-4" /> Отключить
                      </ActionButton>
                    </>
                  ) : null}
                </div>
              </Card>
            </div>

            {/* Подключение почты — письма клиентам с ящика организации */}
            <div>
              <p className="mb-2 px-1 text-[12px] uppercase tracking-wide text-muted-foreground">Почта</p>
              <Card className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[14.5px] font-medium text-foreground">
                      {mailConnection ? mailConnection.fromEmail : "Не подключено"}
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                      {mailConnection
                        ? `сервер: ${mailConnection.host}:${mailConnection.port} · статус: ${
                            mailConnection.status === "active" ? "активна" : mailConnection.status
                          }`
                        : "Счёт, акт и письмо клиенту из заказа уйдут с этого ящика"}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium ${
                      mailConnection?.status === "active"
                        ? "bg-success/15 text-success"
                        : mailConnection
                          ? "bg-warning/15 text-warning"
                          : "bg-secondary text-muted-foreground"
                    }`}
                  >
                    {mailConnection?.status === "active" ? "работает" : mailConnection ? "проверить" : "выключено"}
                  </span>
                </div>

                {mailConnection?.lastError ? (
                  <p className="rounded-xl bg-destructive/[0.08] px-3 py-2 text-[12.5px] text-destructive">
                    {mailConnection.lastError}
                  </p>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  {[
                    { id: "yandex", label: "Яндекс 360", host: "smtp.yandex.ru" },
                    { id: "mailru", label: "Mail.ru для бизнеса", host: "smtp.mail.ru" },
                  ].map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyMailPreset(preset.host)}
                      className="rounded-full border border-border px-3 py-1.5 text-[12px] text-muted-foreground active:opacity-70"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <label className="block">
                  <span className="text-[12.5px] text-muted-foreground">SMTP-сервер</span>
                  <input
                    value={mailHost}
                    onChange={(event) => setMailHost(event.target.value)}
                    placeholder="smtp.yandex.ru"
                    autoComplete="off"
                    autoCapitalize="off"
                    className={inputInline}
                  />
                </label>

                <label className="block">
                  <span className="text-[12.5px] text-muted-foreground">Ящик (логин)</span>
                  <input
                    value={mailUser}
                    onChange={(event) => setMailUser(event.target.value)}
                    placeholder="buh@ваш-домен.ру"
                    autoComplete="off"
                    autoCapitalize="off"
                    inputMode="email"
                    className={inputInline}
                  />
                </label>

                <label className="block">
                  <span className="text-[12.5px] text-muted-foreground">
                    {mailConnection ? "Пароль приложения (пусто — не менять)" : "Пароль приложения"}
                  </span>
                  <input
                    value={mailPassword}
                    onChange={(event) => setMailPassword(event.target.value)}
                    placeholder="Отдельный пароль приложения"
                    autoComplete="new-password"
                    type="password"
                    className={inputInline}
                  />
                </label>

                <p className="text-[11.5px] leading-snug text-muted-foreground">
                  Пароль приложения создаётся в настройках почтовика: Яндекс — id.yandex.ru → «Пароли приложений»,
                  Mail.ru — «Настройки → Безопасность → Пароли для внешних приложений». Порт 465 (SSL). Другие серверы —
                  в веб-версии (Организация → Почта).
                </p>

                <div className="flex flex-wrap gap-2">
                  <ActionButton tone="primary" disabled={mailBusy} onClick={() => void saveMail()}>
                    {mailBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}
                    Сохранить
                  </ActionButton>
                  {mailConnection ? (
                    <>
                      <ActionButton disabled={mailBusy} onClick={() => void checkMail()}>
                        <RefreshCw className="h-4 w-4" /> Проверить
                      </ActionButton>
                      <ActionButton tone="danger" disabled={mailBusy} onClick={() => void disconnectMail()}>
                        <Unplug className="h-4 w-4" /> Отключить
                      </ActionButton>
                    </>
                  ) : null}
                </div>
              </Card>
            </div>

            {/* Журнал действий: «кто что менял» — про организацию, поэтому
                ссылка живёт здесь, а не отдельной строкой в «Ещё» */}
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <LinkRow
                icon={<History className="h-4.5 w-4.5" />}
                label="Журнал действий"
                value="кто что менял"
                href="/lm/audit"
              />
            </div>
          </>
        )}
      </div>
    </>
  )
}

const inputInline =
  "mt-1 min-h-[46px] w-full rounded-xl border border-border bg-card px-3.5 text-[15px] text-foreground placeholder:text-muted-foreground/80 focus:border-primary/50 focus:outline-none"

function SummaryTile({
  icon,
  label,
  value,
  href,
  tone = "default",
  hint,
}: {
  icon: React.ReactNode
  label: string
  value: number
  href?: string
  tone?: "default" | "warn"
  hint?: string
}) {
  const warn = tone === "warn"
  const body = (
    <div
      className={`rounded-xl border p-3 active:opacity-70 ${
        warn ? "border-warning/40 bg-warning/[0.1]" : "border-border bg-card shadow-sm"
      }`}
    >
      <div className={`flex items-center gap-2 ${warn ? "text-warning" : "text-muted-foreground"}`}>{icon}</div>
      <p className={`mt-1.5 text-[20px] font-semibold leading-none ${warn ? "text-warning" : "text-foreground"}`}>
        {value}
      </p>
      <p className={`mt-1 text-[12.5px] ${warn ? "text-warning" : "text-muted-foreground"}`}>{label}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-warning/80">{hint}</p> : null}
    </div>
  )
  return href ? <Link href={href}>{body}</Link> : body
}
