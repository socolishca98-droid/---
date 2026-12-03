"use client"

// components/organization/mail-card.tsx
//
// Почта организации (SMTP). У каждой организации СВОЙ ящик: своё имя, свой
// адрес, свой пароль приложения. Письма клиентам (счёт, акт, произвольное)
// уходят с этого ящика — клиент отвечает в ту же переписку, а не в общий
// ящик продукта.
//
// Пароль приложения хранится зашифрованным (как токен АТИ) и в ответах API
// не возвращается: поле пароля всегда пустое, пустой пароль при сохранении
// означает «оставить прежний».

import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, Loader2, Mail, ShieldAlert, Trash2 } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

interface MailConnectionInfo {
  id: string
  host: string
  port: number
  secure: boolean
  username: string
  fromName: string | null
  fromEmail: string
  status: string
  lastCheckAt: string | null
  lastError: string | null
}

interface StatusResponse {
  connected: boolean
  connection: MailConnectionInfo | null
}

const STATUS_META: Record<string, { label: string; className: string }> = {
  active: {
    label: "Подключено",
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  unverified: {
    label: "Сохранено — нужна проверка",
    className: "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  },
  invalid: {
    label: "Не работает",
    className: "border-destructive/40 bg-destructive/10 text-destructive",
  },
}

/** Готовые пресеты популярных почтовиков Яндекс 360 и Mail.ru для бизнеса. */
const PRESETS = [
  { id: "yandex", label: "Яндекс 360", host: "smtp.yandex.ru", port: 465, secure: true },
  { id: "mailru", label: "Mail.ru для бизнеса", host: "smtp.mail.ru", port: 465, secure: true },
] as const

export function MailConnectionCard() {
  const [status, setStatus] = useState<StatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null)

  // Форма (и подключение, и правка)
  const [host, setHost] = useState("")
  const [port, setPort] = useState(465)
  const [secure, setSecure] = useState(true)
  const [username, setUsername] = useState("")
  const [fromEmail, setFromEmail] = useState("")
  const [fromName, setFromName] = useState("")
  const [password, setPassword] = useState("")
  const [fromEmailTouched, setFromEmailTouched] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/mail/settings", { credentials: "include" })
      const data = await response.json()
      if (data?.success) {
        setStatus({ connected: Boolean(data.connected), connection: data.connection ?? null })
        if (data.connection) {
          setHost(data.connection.host ?? "")
          setPort(Number(data.connection.port) || 465)
          setSecure(Boolean(data.connection.secure))
          setUsername(data.connection.username ?? "")
          setFromEmail(data.connection.fromEmail ?? "")
          setFromName(data.connection.fromName ?? "")
          setFromEmailTouched(true)
        }
      }
    } catch {
      /* статус не критичен — карточка покажет форму */
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const applyPreset = (preset: (typeof PRESETS)[number]) => {
    setHost(preset.host)
    setPort(preset.port)
    setSecure(preset.secure)
  }

  const onUsernameChange = (value: string) => {
    setUsername(value)
    if (!fromEmailTouched) setFromEmail(value)
  }

  const save = async () => {
    setBusy("save")
    setMessage(null)
    try {
      const response = await fetch("/api/mail/settings", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: host.trim(),
          port,
          secure,
          username: username.trim(),
          fromName: fromName.trim() || null,
          fromEmail: fromEmail.trim(),
          password: password || null,
        }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.success) {
        setMessage({ kind: "error", text: data?.error || "Не удалось сохранить настройки" })
        return
      }
      setPassword("")
      setMessage({ kind: "ok", text: "Настройки сохранены. Нажмите «Проверить», чтобы подтвердить подключение." })
      await load()
    } catch {
      setMessage({ kind: "error", text: "Сервер недоступен" })
    } finally {
      setBusy(null)
    }
  }

  const check = async () => {
    setBusy("check")
    setMessage(null)
    try {
      const response = await fetch("/api/mail/settings/check", {
        method: "POST",
        credentials: "include",
      })
      const data = await response.json().catch(() => null)
      setMessage(
        response.ok && data?.success
          ? { kind: "ok", text: "Подключение подтверждено: письма будут уходить с вашего ящика." }
          : { kind: "error", text: data?.error || "Проверка не удалась" }
      )
      await load()
    } catch {
      setMessage({ kind: "error", text: "Нет связи с сервером" })
    } finally {
      setBusy(null)
    }
  }

  const disconnect = async () => {
    if (!window.confirm("Отключить почту? Пароль приложения будет удалён безвозвратно.")) return
    setBusy("delete")
    setMessage(null)
    try {
      const response = await fetch("/api/mail/settings", { method: "DELETE", credentials: "include" })
      const data = await response.json().catch(() => null)
      if (response.ok && data?.success) {
        setStatus({ connected: false, connection: null })
        setHost("")
        setPort(465)
        setSecure(true)
        setUsername("")
        setFromEmail("")
        setFromName("")
        setPassword("")
        setFromEmailTouched(false)
        setMessage({ kind: "ok", text: "Почта отключена" })
      } else {
        setMessage({ kind: "error", text: data?.error || "Не удалось отключить" })
      }
    } finally {
      setBusy(null)
    }
  }

  const connection = status?.connection ?? null
  const meta = connection ? (STATUS_META[connection.status] ?? null) : null
  const connected = Boolean(connection)

  const form = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Быстрый выбор:</span>
        {PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => applyPreset(preset)}
            className="rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:border-primary"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-[1fr_120px_150px]">
        <div className="space-y-1.5">
          <Label htmlFor="mail-host">SMTP-сервер</Label>
          <Input
            id="mail-host"
            placeholder="smtp.yandex.ru"
            value={host}
            onChange={(event) => setHost(event.target.value)}
            autoComplete="off"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mail-port">Порт</Label>
          <Input
            id="mail-port"
            type="number"
            min={1}
            max={65535}
            value={port}
            onChange={(event) => setPort(Number(event.target.value) || 0)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mail-tls">Шифрование</Label>
          <select
            id="mail-tls"
            value={secure ? "ssl" : "starttls"}
            onChange={(event) => setSecure(event.target.value === "ssl")}
            className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="ssl">465 · SSL/TLS</option>
            <option value="starttls">587 · STARTTLS</option>
          </select>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="mail-username">Логин (ящик)</Label>
          <Input
            id="mail-username"
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="buh@ваш-домен.ру"
            value={username}
            onChange={(event) => onUsernameChange(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mail-from-email">Адрес отправителя</Label>
          <Input
            id="mail-from-email"
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="buh@ваш-домен.ру"
            value={fromEmail}
            onChange={(event) => {
              setFromEmail(event.target.value)
              setFromEmailTouched(true)
            }}
          />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="mail-from-name">Имя отправителя (необязательно)</Label>
          <Input
            id="mail-from-name"
            placeholder="ООО «Ромашка»"
            value={fromName}
            onChange={(event) => setFromName(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mail-password">
            {connected ? "Пароль приложения (пусто — не менять)" : "Пароль приложения"}
          </Label>
          <Input
            id="mail-password"
            type="password"
            autoComplete="new-password"
            placeholder="Отдельный пароль приложения, не от ящика"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Пароль приложения создаётся в настройках почтового сервиса, а не в этом приложении: Яндекс 360 — id.yandex.ru →
        «Пароли приложений»; Mail.ru — «Настройки → Безопасность → Пароли для внешних приложений». Пароль хранится
        зашифрованным и в открытом виде никому не показывается.
      </p>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={save}
          disabled={busy !== null || !host.trim() || !username.trim() || (!connected && !password)}
        >
          {busy === "save" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {connected ? "Сохранить изменения" : "Подключить"}
        </Button>
        {connected ? (
          <>
            <Button variant="outline" size="sm" onClick={check} disabled={busy !== null}>
              {busy === "check" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Проверить
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={disconnect}
              disabled={busy !== null}
            >
              {busy === "delete" ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              Отключить
            </Button>
          </>
        ) : null}
      </div>
    </div>
  )

  return (
    <Card className="border-border/50">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Mail className="h-5 w-5 text-primary" />
          Почта организации для клиентов
          {meta && (
            <Badge variant="outline" className={meta.className}>
              {meta.label}
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          Счёт, акт и произвольное письмо клиенту уходят прямо из заказа — с вашего ящика, с вашей подписью. Кнопка
          «Написать клиенту» есть в карточке заказа и на бланке счёта/акта.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {message && (
          <div
            className={
              "flex items-start gap-2 rounded-lg p-3 text-sm " +
              (message.kind === "ok"
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "bg-destructive/10 text-destructive")
            }
          >
            {message.kind === "ok" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" />
            ) : (
              <ShieldAlert className="mt-0.5 h-4 w-4 flex-shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
        )}

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Загружаем настройки почты…
          </div>
        ) : (
          <>
            {connection ? (
              <div className="rounded-lg border border-border/50 bg-muted/20 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    Ящик: <strong>{connection.fromEmail}</strong>
                    {connection.fromName ? ` · ${connection.fromName}` : ""}
                  </span>
                  <span className="text-muted-foreground">
                    Сервер: {connection.host}:{connection.port} ({connection.secure ? "SSL" : "STARTTLS"})
                  </span>
                  {connection.lastCheckAt && (
                    <span className="text-muted-foreground">
                      Проверено: {new Date(connection.lastCheckAt).toLocaleString("ru-RU")}
                    </span>
                  )}
                </div>
                {connection.lastError && <p className="mt-2 text-destructive">{connection.lastError}</p>}
              </div>
            ) : null}
            {form}
          </>
        )}
      </CardContent>
    </Card>
  )
}
