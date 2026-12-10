/** Экранирование для CSV, открываемого в табличных редакторах. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value)
  // Только текстовые поля: настоящие числа, в том числе отрицательные,
  // должны остаться числами. Управляющие символы/пробелы перед формулой
  // тоже учитываем — некоторые редакторы их игнорируют.
  if (typeof value === "string" && /^[\s\u0000-\u001f]*[=+\-@]/.test(text)) {
    text = `'${text}`
  }
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}
