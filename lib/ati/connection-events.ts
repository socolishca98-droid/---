// Browser-only hint; server checks remain authoritative. Contains no credentials.
export function notifyAtiConnectionChanged(): void {
  if (typeof BroadcastChannel === "undefined") return
  const channel = new BroadcastChannel("ati-connection-change")
  channel.postMessage("changed")
  channel.close()
}
