import type { RateEstimate } from "@/lib/routing/rate-estimate"
export function RateEstimateLine({ estimate }: { estimate: RateEstimate }) {
  return (
    <p>
      {estimate.status === "estimated" ? `Ориентир: ${estimate.lowPerKm}–${estimate.highPerKm} ₽/км; ` : ""}
      {estimate.message}.
    </p>
  )
}
