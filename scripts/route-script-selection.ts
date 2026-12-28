/** Select only ATI ids already loaded by the diagnostic script itself. */
export function selectedAtiIds(rows: ReadonlyArray<{ atiLoadId: string }>): string[] {
  return [...new Set(rows.map((row) => row.atiLoadId).filter((id) => typeof id === "string" && id.trim().length > 0))]
}

/** Injectable boundary keeps this diagnostic's own pool explicit and testable. */
export async function planLoadedAti<T>(
  rows: ReadonlyArray<{ atiLoadId: string }>,
  organisationId: string,
  plan: (input: { organisationId: string; source: "ati"; poolLimit: number; selectedIds: string[] }) => Promise<T>
): Promise<T> {
  return plan({ organisationId, source: "ati", poolLimit: 120, selectedIds: selectedAtiIds(rows) })
}

import { prioritizeSelectedLoads } from "../lib/routing/selection-priority"
import type { BuilderLoad } from "../lib/logist-mobile/route-builder"

type AtiRow = {
  id: string
  atiLoadId: string
  price: number | null
  priceStatus: string | null
  contactPhone: string | null
}
type OrderRow = {
  id: string
  price: number | null
  agreedPrice: number | null
  priceStatus: string | null
  clientContact: string
}

/** Use only records the script has fetched; ranking is exactly the ordinary UI ordering. */
export function selectedScriptIds(ati: readonly AtiRow[], orders: readonly OrderRow[]): string[] {
  const common = {
    fromCity: "",
    toCity: "",
    weightKg: null,
    volumeM3: null,
    cargoType: null,
    priceWithNds: null,
    distanceKm: null,
    firmName: null,
    firmUrl: null,
    loadingDate: null,
    status: "new",
  }
  const priceStatus = (status: string | null): BuilderLoad["priceStatus"] =>
    status === "CONFIRMED" || status === "ESTIMATED" || status === "NEGOTIATION_REQUIRED" || status === "UNKNOWN"
      ? status
      : null
  const loads: BuilderLoad[] = [
    ...ati.map((row) => ({
      ...common,
      id: row.id,
      loadId: row.atiLoadId,
      priceRub: row.price,
      priceStatus: priceStatus(row.priceStatus),
      contactPhone: row.contactPhone,
    })),
    ...orders.map((row) => ({
      ...common,
      id: row.id,
      loadId: row.id,
      priceRub: row.agreedPrice ?? row.price,
      priceStatus: priceStatus(row.priceStatus),
      contactPhone: row.clientContact,
      isOwnOrder: true,
    })),
  ]
  return prioritizeSelectedLoads(loads)
    .slice(0, 200)
    .map((load) => load.loadId || load.id)
}
