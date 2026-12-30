// One explicitly selected contact, using ATI's documented single-contact API.
// An API response does not by itself establish permission for retention or reuse.
import { atiFetch, atiHeaders } from "./http"

export class AtiContactError extends Error {
  readonly code: "rate_limit" | "authentication" | "access" | "unavailable"
  readonly retryAfterSeconds: number | null
  constructor(
    code: "rate_limit" | "authentication" | "access" | "unavailable",
    retryAfterSeconds: number | null = null
  ) {
    super(`ATI_CONTACT_${code.toUpperCase()}`)
    this.code = code
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export type FirmContacts = {
  phone: string | null
  mobile: string | null
  name: string | null
}

export async function fetchFirmContacts(
  atiId: string,
  contactId: number,
  token: string,
  organizationId: string
): Promise<FirmContacts> {
  const res = await atiFetch(
    `https://api.ati.su/v1.0/firms/${encodeURIComponent(atiId)}/contacts/${contactId}/summary`,
    { headers: atiHeaders(token), signal: AbortSignal.timeout(20_000) },
    organizationId,
    { retry429: false }
  )
  if (res.status === 429) {
    const raw = res.headers.get("retry-after")
    const seconds = raw && /^\d+$/.test(raw) ? Number(raw) : null
    const until = raw && seconds === null ? Date.parse(raw) : NaN
    const delay =
      seconds !== null && Number.isSafeInteger(seconds)
        ? seconds
        : Number.isFinite(until)
          ? Math.max(0, Math.ceil((until - Date.now()) / 1000))
          : null
    throw new AtiContactError("rate_limit", delay)
  }
  if (res.status === 401) throw new AtiContactError("authentication")
  if (res.status === 403) throw new AtiContactError("access")
  if (!res.ok) throw new AtiContactError("unavailable")
  const contact: unknown = await res.json()
  if (!contact || typeof contact !== "object" || Array.isArray(contact)) throw new Error("ATI_CONTACT_UNAVAILABLE")
  const row = contact as Record<string, unknown>
  // Reject responses for another person or firm instead of silently calling them.
  if (row.contact_id != null && Number(row.contact_id) !== contactId) throw new Error("ATI_CONTACT_UNAVAILABLE")
  if (row.ati_id != null && String(row.ati_id) !== atiId) throw new Error("ATI_CONTACT_UNAVAILABLE")
  const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
  return { phone: str(row.phone), mobile: str(row.mobile_phone), name: str(row.name) }
}
