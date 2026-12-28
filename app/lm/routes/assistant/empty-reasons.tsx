import { formatEmptyReasons, type EmptyReasons } from "@/lib/routing/empty-reasons"
export function EmptyReasonsPanel({
  reasons,
  contactFilter,
  onClear,
}: {
  reasons: EmptyReasons
  contactFilter: boolean
  onClear: () => void
}) {
  return (
    <section aria-label="Причины пустой выдачи" className="m-3 rounded-lg border p-3 text-sm">
      <p>{formatEmptyReasons(reasons)}</p>
      {contactFilter && reasons.counts.noContact > 0 && (
        <button type="button" className="underline" onClick={onClear}>
          Снять фильтр подтверждённого контакта
        </button>
      )}
      <p className="text-xs">Подтверждённые контакты не раскрываются без отдельного действия.</p>
    </section>
  )
}
