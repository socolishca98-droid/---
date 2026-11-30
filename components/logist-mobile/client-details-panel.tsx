"use client"

import { useEffect, useState } from "react"
import { Phone, Plus, Trash2 } from "lucide-react"

interface ContactRole {
  id: string
  role: string
  name: string
  phone: string
}

const ROLES = ["Логист", "Бухгалтерия", "Директор", "Менеджер"]

export function ClientDetailsPanel({
  clientId,
  initialInn,
}: {
  clientId: string
  initialInn?: string | null
}) {
  const storageKey = `client_extra_${clientId}`
  const [inn, setInn] = useState(initialInn ?? "")
  const [kpp, setKpp] = useState("")
  const [address, setAddress] = useState("")
  const [account, setAccount] = useState("")
  const [contacts, setContacts] = useState<ContactRole[]>([])
  const [adding, setAdding] = useState(false)
  const [role, setRole] = useState(ROLES[0])
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) {
        const d = JSON.parse(raw)
        if (d.inn) setInn(d.inn)
        if (d.kpp) setKpp(d.kpp)
        if (d.address) setAddress(d.address)
        if (d.account) setAccount(d.account)
        if (Array.isArray(d.contacts)) setContacts(d.contacts)
      }
    } catch {
      // ignore
    }
  }, [storageKey])

  function persist(nextContacts = contacts) {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ inn, kpp, address, account, contacts: nextContacts }))
      setSaved(true)
      setTimeout(() => setSaved(false), 1500)
    } catch {
      // ignore
    }
  }

  function addContact() {
    if (!phone.trim() && !name.trim()) return
    const next = [...contacts, { id: `${Date.now()}`, role, name: name.trim(), phone: phone.trim() }]
    setContacts(next)
    persist(next)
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
            onClick={() => persist()}
            className="rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-amber-300"
          >
            {saved ? "Сохранено" : "Сохранить"}
          </button>
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <input
            value={inn}
            onChange={(e) => setInn(e.target.value)}
            placeholder="ИНН"
            className="min-h-[38px] rounded-xl border border-border bg-background px-3 text-xs text-foreground outline-none focus:border-amber-400"
          />
          <input
            value={kpp}
            onChange={(e) => setKpp(e.target.value)}
            placeholder="КПП"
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
      </div>

      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Контакты по ролям ({contacts.length})
          </p>
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-amber-300"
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
                <option key={r} value={r}>{r}</option>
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
                    {c.name || "Без имени"}{c.phone ? ` · ${c.phone}` : ""}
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
                      persist(next)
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
