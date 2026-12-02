// components/documents/print-document.tsx
//
// Печатный бланк документа по рейсу или по заказу. Один и тот же рендер
// используется на странице печати рейса и на быстром бланке из карточки
// заказа — чтобы два «почти одинаковых» счёта не расходились в реквизитах,
// НДС и сумме прописью.

export interface PrintDocumentField {
  label: string
  value: string | null
}

export interface PrintDocumentTable {
  title: string
  columns: string[]
  rows: string[][]
}

export interface PrintDocumentBlock {
  title: string
  fields: PrintDocumentField[]
}

export interface PrintDocumentData {
  kind: string
  number: string
  title: string
  subtitle: string | null
  blocks: PrintDocumentBlock[]
  tables: PrintDocumentTable[]
  notes: string[]
  signatures: string[]
}

interface PrintDocumentSheetProps {
  document: PrintDocumentData
  index?: number
  /** Разрешить править текст перед печатью (быстрый бланк из карточки заказа). */
  editable?: boolean
}

/** Незаполненное поле печатается местом для рукописной записи. */
function FieldValue({ value, editable = false }: { value: string | null; editable?: boolean }) {
  if (value) {
    return (
      <span
        className={`font-medium ${editable ? "outline-none focus:bg-amber-50" : ""}`}
        contentEditable={editable}
        suppressContentEditableWarning={editable}
      >
        {value}
      </span>
    )
  }
  return (
    <span className="inline-block min-w-[120px] border-b border-dotted border-neutral-400 align-bottom">&nbsp;</span>
  )
}

const editableProps = (enabled: boolean) =>
  enabled
    ? ({
        contentEditable: true,
        suppressContentEditableWarning: true,
        className: "outline-none focus:bg-amber-50",
      } as const)
    : ({} as const)

export function PrintDocumentSheet({ document, index = 0, editable = false }: PrintDocumentSheetProps) {
  return (
    <article className="doc-sheet shadow-lg" data-document-index={index}>
      <header className="mb-4 border-b-2 border-neutral-800 pb-2">
        <div className="flex items-start justify-between gap-4">
          <h1 className="text-lg font-bold uppercase tracking-wide" {...editableProps(editable)}>
            {document.title}
          </h1>
          <div className="whitespace-nowrap text-right text-xs">
            <div
              className={editable ? "outline-none focus:bg-amber-50" : undefined}
              contentEditable={editable}
              suppressContentEditableWarning={editable}
            >
              № {document.number}
            </div>
            {document.subtitle ? (
              <div
                className={`mt-1 ${editable ? "outline-none focus:bg-amber-50" : ""}`}
                contentEditable={editable}
                suppressContentEditableWarning={editable}
              >
                {document.subtitle}
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="space-y-4">
        {document.blocks.map((block) => (
          <section key={block.title}>
            <h2
              className="mb-1 text-xs font-bold uppercase tracking-wide text-neutral-700"
              {...editableProps(editable)}
            >
              {block.title}
            </h2>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1">
              {block.fields.map((field) => (
                <div key={`${block.title}-${field.label}`} className="flex gap-2">
                  <dt className="w-[46%] shrink-0 text-neutral-600">{field.label}:</dt>
                  <dd className="flex-1">
                    <FieldValue value={field.value} editable={editable} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}

        {document.tables.map((table) => (
          <section key={table.title}>
            <h2
              className="mb-1 text-xs font-bold uppercase tracking-wide text-neutral-700"
              {...editableProps(editable)}
            >
              {table.title}
            </h2>
            <table className="w-full border-collapse text-[11px]">
              <thead>
                <tr>
                  {table.columns.map((column) => (
                    <th
                      key={column}
                      className="border border-neutral-400 bg-neutral-100 px-2 py-1 text-left font-semibold"
                      {...editableProps(editable)}
                    >
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, rowIndex) => (
                  <tr key={`${table.title}-${rowIndex}`}>
                    {row.map((cell, cellIndex) => (
                      <td
                        key={`${table.title}-${rowIndex}-${cellIndex}`}
                        className="border border-neutral-400 px-2 py-1 align-top"
                        {...editableProps(editable)}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
                {table.rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={table.columns.length}
                      className="border border-neutral-400 px-2 py-3 text-center text-neutral-500"
                    >
                      В рейсе нет заказов
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>
        ))}

        {document.notes.length > 0 ? (
          <section className="text-[11px] text-neutral-700">
            {document.notes.map((note) => (
              <p key={note} className="mt-1" {...editableProps(editable)}>
                {note}
              </p>
            ))}
          </section>
        ) : null}

        <section className="mt-8 space-y-3 text-[11px]">
          {document.signatures.map((line) => (
            <div key={line} {...editableProps(editable)}>
              {line}
            </div>
          ))}
        </section>
      </div>
    </article>
  )
}
