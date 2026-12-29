import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertSampleLinksResolve,
  collectSampleLinks,
  listSampleRuns,
  renderSampleList,
  resolveSiteFile,
  sampleReportHref,
} from "../../scripts/site-samples.mjs";

describe("sample site links", () => {
  it("lists only directories that contain report.html", async () => {
    const dir = await mkdtemp(join(tmpdir(), "checkoutpulse-samples-"));
    await mkdir(join(dir, "healthy"));
    await writeFile(join(dir, "healthy", "report.html"), "<html>healthy</html>");
    await mkdir(join(dir, "empty-run"));
    await writeFile(join(dir, "index.html"), "<html>not a run</html>");
    await writeFile(join(dir, "notes.txt"), "ignore");

    await expect(listSampleRuns(dir)).resolves.toEqual(["healthy"]);
    expect(renderSampleList(["healthy"])).toContain('href="/samples/healthy/report"');
    expect(renderSampleList(["healthy"])).not.toContain("index.html");
    expect(sampleReportHref("price-mismatch")).toBe("/samples/price-mismatch/report");
  });

  it("resolves clean URLs to report.html files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "checkoutpulse-site-"));
    await mkdir(join(dir, "samples", "healthy"), { recursive: true });
    await writeFile(join(dir, "samples", "healthy", "report.html"), "<html>report</html>");
    await writeFile(join(dir, "index.html"), '<a href="/samples/healthy/report">healthy</a>');

    await expect(resolveSiteFile(dir, "/samples/healthy/report")).resolves.toBe(
      join(dir, "samples", "healthy", "report.html"),
    );
    await expect(resolveSiteFile(dir, "/samples/healthy/report.html")).resolves.toBe(
      join(dir, "samples", "healthy", "report.html"),
    );
    await expect(resolveSiteFile(dir, "/samples/index.html/report")).resolves.toBeUndefined();
  });

  it("fails when a sample link does not resolve", async () => {
    const dir = await mkdtemp(join(tmpdir(), "checkoutpulse-site-"));
    await writeFile(join(dir, "index.html"), '<a href="/samples/index.html/report">broken</a>');
    const html = await readFile(join(dir, "index.html"), "utf8");
    expect(collectSampleLinks(html)).toEqual(["/samples/index.html/report"]);
    await expect(assertSampleLinksResolve(dir, html)).rejects.toThrow(/do not resolve|index\.html/);
  });
});
