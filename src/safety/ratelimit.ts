export class RateLimiter {
  private last = 0;

  constructor(private readonly minIntervalMs: number) {}

  async wait(): Promise<void> {
    if (this.minIntervalMs <= 0) return;
    const now = Date.now();
    const delta = now - this.last;
    if (this.last > 0 && delta < this.minIntervalMs) {
      await new Promise((resolve) => setTimeout(resolve, this.minIntervalMs - delta));
    }
    this.last = Date.now();
  }
}
