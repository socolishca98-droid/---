// One explicitly selected contact, using ATI's documented single-contact API.
// An API response does not by itself establish permission for retention or reuse.
import { atiFetch, atiHeaders } from "./http"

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
  if (res.status === 429) throw new Error("ATI_CONTACT_RATE_LIMIT")
  if (res.status === 401 || res.status === 403) throw new Error("ATI_CONTACT_ACCESS")
  if (!res.ok) throw new Error("ATI_CONTACT_UNAVAILABLE")
  const contact: unknown = await res.json()
  if (!contact || typeof contact !== "object" || Array.isArray(contact)) throw new Error("ATI_CONTACT_UNAVAILABLE")
  const row = contact as Record<string, unknown>
  // Reject responses for another person or firm instead of silently calling them.
  if (row.contact_id != null && Number(row.contact_id) !== contactId) throw new Error("ATI_CONTACT_UNAVAILABLE")
  if (row.ati_id != null && String(row.ati_id) !== atiId) throw new Error("ATI_CONTACT_UNAVAILABLE")
  const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
  return { phone: str(row.phone), mobile: str(row.mobile_phone), name: str(row.name) }
}
