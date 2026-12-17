/** Identify the contact attached to a cached announcement without guessing. */
export function cacheContactIdentity(
  oldFirmId: string | null,
  oldContactId: unknown,
  incomingFirmId: unknown,
  incomingContactId: unknown
): { firmId: string | null; contactChanged: boolean } {
  const incoming =
    typeof incomingFirmId === "string" || typeof incomingFirmId === "number" ? String(incomingFirmId).trim() : ""
  const firmId = incoming || oldFirmId
  const contactId = (value: unknown) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null
  return {
    firmId,
    contactChanged:
      firmId !== oldFirmId ||
      (oldContactId != null && contactId(oldContactId) === null) ||
      contactId(oldContactId) !== contactId(incomingContactId),
  }
}
