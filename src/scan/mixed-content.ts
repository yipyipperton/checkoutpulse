export interface MixedContentCandidate {
  tagName: string;
  rel?: string;
  src?: string;
  href?: string;
}

const SUBRESOURCE_TAGS = new Set(["script", "img", "iframe", "source", "video", "audio", "embed", "object", "track", "input"]);

export function isHttpsPage(pageUrl: string): boolean {
  try {
    return new URL(pageUrl).protocol === "https:";
  } catch {
    return pageUrl.startsWith("https:");
  }
}

export function mixedContentUrl(pageUrl: string, candidate: MixedContentCandidate): string | undefined {
  if (!isHttpsPage(pageUrl)) return undefined;
  const tag = candidate.tagName.toLowerCase();
  if (tag === "a" || tag === "area") return undefined;
  if (tag === "link") {
    const rel = (candidate.rel ?? "").toLowerCase();
    if (!/\b(stylesheet|preload|modulepreload|icon|apple-touch-icon)\b/.test(rel)) return undefined;
    return candidate.href?.startsWith("http://") ? candidate.href : undefined;
  }
  if (!SUBRESOURCE_TAGS.has(tag) && tag !== "image") return undefined;
  const value = candidate.src || (tag === "object" ? candidate.href : undefined);
  return value?.startsWith("http://") ? value : undefined;
}

export function collectMixedContent(pageUrl: string, candidates: MixedContentCandidate[]): string[] {
  const found: string[] = [];
  for (const candidate of candidates) {
    const url = mixedContentUrl(pageUrl, candidate);
    if (url && !found.includes(url)) found.push(url);
  }
  return found.slice(0, 8);
}

export function mixedContentFromConsole(message: string): string | undefined {
  if (!/mixed content/i.test(message)) return undefined;
  const match = message.match(/https?:\/\/[^\s'"]+/i);
  return match?.[0];
}
