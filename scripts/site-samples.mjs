import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

export function sampleReportHref(name) {
  return `/samples/${name}/report`;
}

export async function listSampleRuns(samplesDir) {
  let entries = [];
  try {
    entries = await readdir(samplesDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const names = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const reportPath = join(samplesDir, entry.name, "report.html");
    try {
      const info = await stat(reportPath);
      if (info.isFile()) names.push(entry.name);
    } catch {
      // Directories without a report are not sample runs.
    }
  }
  return names.sort((a, b) => a.localeCompare(b));
}

export function renderSampleList(names) {
  return names.map((name) => `<li><a href="${sampleReportHref(name)}">${name}</a></li>`).join("\n");
}

export async function resolveSiteFile(siteRoot, urlPath) {
  const pathname = decodeURIComponent((urlPath.split("?")[0] || "/").replace(/\/+$/, "") || "/");
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
  const candidates = [];

  if (relative.endsWith(".html")) {
    candidates.push(relative);
    candidates.push(relative.slice(0, -".html".length));
  } else {
    candidates.push(relative);
    candidates.push(`${relative}.html`);
    candidates.push(join(relative, "index.html"));
  }

  for (const candidate of candidates) {
    const abs = join(siteRoot, candidate);
    try {
      const info = await stat(abs);
      if (info.isFile()) return abs;
    } catch {
      // Try the next clean-URL candidate.
    }
  }
  return undefined;
}

export function collectSampleLinks(html) {
  const links = new Set();
  const pattern = /(?:href|src)=["'](\/samples\/[^"']+)["']/g;
  for (const match of html.matchAll(pattern)) {
    links.add(match[1]);
  }
  return [...links];
}

export async function assertSampleLinksResolve(siteRoot, html) {
  const links = collectSampleLinks(html);
  if (links.length === 0) {
    throw new Error("Generated site has no sample report links.");
  }
  const missing = [];
  for (const link of links) {
    if (link.includes("index.html")) {
      missing.push(`${link} (samples/index.html is not a sample run)`);
      continue;
    }
    const resolved = await resolveSiteFile(siteRoot, link);
    if (!resolved) missing.push(link);
  }
  if (missing.length > 0) {
    throw new Error(`Sample links do not resolve to existing files:\n${missing.join("\n")}`);
  }
  return links;
}
