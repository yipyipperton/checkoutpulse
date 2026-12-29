export class AbortLog {
  private readonly urls = new Set<string>();

  record(url: string): void {
    this.urls.add(url);
    try {
      const parsed = new URL(url);
      this.urls.add(`${parsed.origin}${parsed.pathname}`);
    } catch {
      // Keep the raw URL only.
    }
  }

  has(url: string): boolean {
    if (this.urls.has(url)) return true;
    try {
      const parsed = new URL(url);
      return this.urls.has(`${parsed.origin}${parsed.pathname}`);
    } catch {
      return false;
    }
  }

  matchesText(text: string): boolean {
    for (const url of this.urls) {
      if (url && text.includes(url)) return true;
    }
    return false;
  }
}

export function isFailedToLoadResource(message: string): boolean {
  return /failed to load resource/i.test(message);
}

export function isAccountOrAuthLink(href: string): boolean {
  try {
    const path = new URL(href).pathname.toLowerCase();
    return /\/(account|login|log-in|signin|sign-in|signup|sign-up|customer_authentication|auth|oauth|challenge)(\/|$)/i.test(path);
  } catch {
    return /account|login|customer_authentication|signin/i.test(href);
  }
}
