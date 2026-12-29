import { cp, mkdir, readFile, rm, writeFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertSampleLinksResolve,
  listSampleRuns,
  renderSampleList,
  sampleReportHref,
} from "./site-samples.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "site-dist");

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(join(root, "site"), out, { recursive: true });

const samplesDir = join(root, "samples");
try {
  await stat(samplesDir);
  await cp(samplesDir, join(out, "samples"), { recursive: true });
} catch {
  await mkdir(join(out, "samples"), { recursive: true });
}

const shots = join(root, "docs", "screenshots");
try {
  await stat(shots);
  await cp(shots, join(out, "screenshots"), { recursive: true });
} catch {
  // Screenshots are added after the first verified run.
}

const sampleNames = await listSampleRuns(join(out, "samples"));
const indexPath = join(out, "index.html");
let html = await readFile(indexPath, "utf8");
html = html.replace("<!--SAMPLE_LIST-->", renderSampleList(sampleNames));
if (sampleNames.includes("healthy")) {
  html = html.replace("/samples/healthy/report.html", sampleReportHref("healthy"));
  html = html.replace('src="/samples/healthy/report"', `src="${sampleReportHref("healthy")}"`);
}
await writeFile(indexPath, html);
await assertSampleLinksResolve(out, html);
process.stdout.write(`Static site written to ${out} with ${sampleNames.length} sample run(s)\n`);
