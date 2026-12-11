"use client"
import { useParams } from "next/navigation"
import { FleetDetail } from "@/components/logist-mobile/fleet-detail"
export default function DriverPage() {
  const { id } = useParams<{ id: string }>()
  return <FleetDetail kind="driver" id={id} />
}
