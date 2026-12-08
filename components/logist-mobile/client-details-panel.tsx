"use client"

// components/logist-mobile/client-details-panel.tsx
//
// Реквизиты клиента на телефоне.
//
// Главные поля (ИНН, КПП, юридический адрес) читаются из карточки в базе и
// сохраняются туда же кнопкой «Сохранить» — на всех устройствах видно одно
// и то же. Расчётный счёт и контакты по ролям в базе не хранятся, поэтому
// живут только на этом телефоне (localStorage) — об этом сказано под полями.

import { useEffect, useState } from "react"
import { Loader2, Phone, Plus, Trash2 } from "lucide-react"

interface ContactRole {
  id: string
  role: string
  name: string
  phone: string
}

const ROLES = ["Логист", "Бухгалтерия", "Директор", "Менеджер"]

export function ClientDetailsPanel({
  clientId,
  initialClientKind,
  initialInn,
  initialKpp,
  initialAddress,
  onSaved,
}: {
  clientId: string
  initialClientKind?: "individual" | "business" | null
  initialInn?: string | null
  initialKpp?: string | null
  initialAddress?: string | null
  /** Карточка сохранена в базе — родителю стоит перечитать её */
  onSaved?: () => void
}) {
  const storageKey = `client_extra_${clientId}`
  const [clientKind, setClientKind] = useState(initialClientKind ?? "")
  const [inn, setInn] = useState(initialInn ?? "")
  const [kpp, setKpp] = useState(initialKpp ?? "")
  const [address, setAddress] = useState(initialAddress ?? "")
  const [account, setAccount] = useState("")
  const [contacts, setContacts] = useState<ContactRole[]>([])
  const [adding, setAdding] = useState(false)
  const [role, setRole] = useState(ROLES[0])
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Реквизиты приходят из базы — если на другом устройстве их уже заполнили,
  // именно они здесь и окажутся.
  useEffect(() => {
    setClientKind(initialClientKind ?? "")
    setInn(initialInn ?? "")
    setKpp(initialKpp ?? "")
    setAddress(initialAddress ?? "")
  }, [initialClientKind, initialInn, initialKpp, initialAddress])

  // Локальная часть (счёт, контакты по ролям) — отдельно от базы.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) {
        const d = JSON.parse(raw)
        if (d.account) setAccount(d.account)
        if (Array.isArray(d.contacts)) setContacts(d.contacts)
      }
    } catch {
      // ignore
    }
  }, [storageKey])

  function persistLocal(nextContacts = contacts, nextAccount = account) {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ account: nextAccount, contacts: nextContacts }))
    } catch {
      // ignore
    }
  }

  /** ИНН/КПП/адрес — в карточку клиента (PATCH), счёт/контакты — локально */
  async function save() {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/clients/${clientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientKind: clientKind || null,
          inn: inn.trim(),
          kpp: kpp.trim(),
          address: address.trim(),
        }),
      })
      const payload = (await response.json().catch(() => null)) as { success?: boolean; error?: string } | null
      if (!response.ok || !payload?.success) {
        setError(payload?.error ?? "Не удалось сохранить реквизиты")
        return
      }
      persistLocal()
      setSaved(true)
      setTimeout(() => setSaved(false), 1500)
      onSaved?.()
    } catch {
      setError("Сеть недоступна — реквизиты не сохранены")
    } finally {
      setSaving(false)
    }
  }

  function addContact() {
    if (!phone.trim() && !name.trim()) return
    const next = [...contacts, { id: `${Date.now()}`, role, name: name.trim(), phone: phone.trim() }]
    setContacts(next)
    persistLocal(next)
    setName("")
    setPhone("")
    setAdding(false)
  }

  return (
    <div className="mt-3 space-y-3">
      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Реквизиты</p>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="inline-flex min-w-[96px] items-center justify-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-amber-300 disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {saved ? "Сохранено" : "Сохранить"}
          </button>
        </div>
        <label className="mt-3 block text-xs text-muted-foreground">
          Тип клиента
          <select
            value={clientKind}
            onChange={(event) => setClientKind(event.target.value as "" | "individual" | "business")}
            className="mt-1 min-h-[42px] w-full rounded-xl border border-border bg-background px-3 text-foreground"
          >
            <option value="">Не указан</option>
            <option value="business">Организация / ИП</option>
            <option value="individual">Физическое лицо</option>
          </select>
        </label>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <input
            value={inn}
            onChange={(e) => setInn(e.target.value)}
            inputMode="numeric"
            placeholder="ИНН (10 или 12 цифр)"
            className="min-h-[38px] rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-amber-400"
          />
          <input
            value={kpp}
            onChange={(e) => setKpp(e.target.value)}
            inputMode="numeric"
            placeholder="КПП (9 цифр)"
            className="min-h-[38px] rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-amber-400"
          />
        </div>
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Юридический адрес"
          className="mt-2 min-h-[38px] w-full rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-amber-400"
        />
        <input
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          placeholder="Расчётный счёт / Банк"
          className="mt-2 min-h-[38px] w-full rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-amber-400"
        />
        {error ? <p className="mt-2 text-[11.5px] font-medium text-red-400">{error}</p> : null}
        <p className="mt-2 text-[10.5px] leading-snug text-muted-foreground">
          ИНН, КПП и адрес сохраняются в карточке клиента — видны на всех устройствах. Расчётный счёт хранится только на
          этом телефоне.
        </p>
      </div>

      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Контакты по ролям ({contacts.length})
            </p>
            <p className="mt-0.5 text-[10.5px] text-muted-foreground/80">Хранятся только на этом телефоне</p>
          </div>
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-amber-300"
          >
            <Plus className="h-3 w-3" />
            Добавить
          </button>
        </div>

        {adding && (
          <div className="mt-2.5 space-y-2 rounded-xl border border-border bg-background/70 p-2.5 text-xs">
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Имя"
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            />
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="tel"
              placeholder="Телефон (+7...)"
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            />
            <button
              type="button"
              onClick={addContact}
              className="w-full rounded-lg bg-amber-500 py-1.5 font-semibold text-zinc-950"
            >
              Сохранить контакт
            </button>
          </div>
        )}

        {contacts.length > 0 && (
          <div className="mt-2.5 space-y-2">
            {contacts.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-background/60 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-amber-400">{c.role}</p>
                  <p className="truncate text-foreground">
                    {c.name || "Без имени"}
                    {c.phone ? ` · ${c.phone}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {c.phone && (
                    <a
                      href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}
                      className="rounded-lg border border-border bg-card p-1.5 text-amber-300"
                    >
                      <Phone className="h-3.5 w-3.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const next = contacts.filter((x) => x.id !== c.id)
                      setContacts(next)
                      persistLocal(next)
                    }}
                    className="rounded-lg p-1 text-muted-foreground hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
