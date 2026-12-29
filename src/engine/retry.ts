export function isTransientError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /timeout|timed out|net::|NS_ERROR|ECONNRESET|ECONNREFUSED|Navigation|Target closed|frame was detached/i.test(message);
}

export async function backoff(attempt: number): Promise<void> {
  const ms = Math.min(2000, 400 * 2 ** attempt);
  await new Promise((resolve) => setTimeout(resolve, ms));
}
