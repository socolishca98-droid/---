/** Decode quote entities for text display only, not arbitrary HTML. */
export function decodeBoardName(name: string): string {
  return name.replace(/&quot;|&#0*34;|&#x0*22;/gi, '"')
}
