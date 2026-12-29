import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AuditReport } from "../types.js";
import { renderHtmlReport } from "./html.js";

export async function writeReport(report: AuditReport, outDir: string): Promise<{ html: string; json: string }> {
  await mkdir(outDir, { recursive: true });
  const jsonPath = join(outDir, "report.json");
  const htmlPath = join(outDir, "report.html");
  const jsonSafe: AuditReport = {
    ...report,
    viewports: report.viewports.map((viewport) => ({
      ...viewport,
      steps: viewport.steps.map((step) => ({
        ...step,
        evidence: {
          ...step.evidence,
          screenshotDataUri: undefined,
        },
      })),
    })),
  };
  await writeFile(jsonPath, JSON.stringify(jsonSafe, null, 2));
  await writeFile(htmlPath, renderHtmlReport(report));
  return { html: htmlPath, json: jsonPath };
}
