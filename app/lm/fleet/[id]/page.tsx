"use client"
import { useParams } from "next/navigation"
import { FleetDetail } from "@/components/logist-mobile/fleet-detail"
export default function VehiclePage() {
  const { id } = useParams<{ id: string }>()
  return <FleetDetail kind="vehicle" id={id} />
}
