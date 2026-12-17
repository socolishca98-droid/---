/** Serialize writes to one versioned remote draft, coalescing intermediate edits.
 * A conflict/failure stops the writer: the caller must reload and choose which
 * copy to keep. It never silently retries over somebody else's revision. */
export class DraftWriter<T> {
  private revision: string | null
  private pending: T | null | undefined
  private running: Promise<void> | null = null
  private active = true
  private failed = false
  constructor(
    revision: string | null,
    private readonly write: (
      value: T | null,
      revision: string | null
    ) => Promise<{ ok: true; revision: string | null } | { ok: false; conflict: boolean; message: string }>,
    private readonly notify: (state: "saving" | "saved" | "conflict" | "error", message?: string) => void
  ) {
    this.revision = revision
  }
  enqueue(value: T | null): Promise<boolean> {
    if (!this.active) return Promise.resolve(false)
    this.pending = value
    if (!this.running) this.start()
    return this.wait()
  }
  private start() {
    this.running = this.drain().finally(() => {
      this.running = null
      if (this.pending !== undefined && this.active) this.start()
    })
  }
  private async wait(): Promise<boolean> {
    while (this.running) await this.running
    return this.active && !this.failed
  }
  private async drain(): Promise<void> {
    while (this.pending !== undefined && this.active) {
      const value = this.pending
      this.pending = undefined
      this.notify("saving")
      try {
        const result = await this.write(value, this.revision)
        if (!this.active) return
        if (!result.ok) {
          this.failed = true
          this.active = false
          this.notify(result.conflict ? "conflict" : "error", result.message)
          return
        }
        this.revision = result.revision
        if (this.pending === undefined) this.notify("saved")
      } catch {
        if (!this.active) return
        this.failed = true
        this.active = false
        this.notify("error", "Нет связи с сервером черновиков.")
      }
    }
  }
  close() {
    this.active = false
    this.pending = undefined
  }
}
