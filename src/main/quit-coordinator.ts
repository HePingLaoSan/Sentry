/** Coalesce native, tray and window quit requests until pending footage is saved. */
export class QuitCoordinator {
  private pending: Promise<void> | null = null;

  request(prepare: () => Promise<void>, exit: () => void): Promise<void> {
    if (this.pending) return this.pending;
    const task = Promise.resolve().then(prepare).then(exit);
    this.pending = task;
    void task.then(
      () => { if (this.pending === task) this.pending = null; },
      () => { if (this.pending === task) this.pending = null; }
    );
    return task;
  }
}
