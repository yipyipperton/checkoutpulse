import { cp, mkdir, readdir, readFile, writeFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "site-dist");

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

const indexPath = join(out, "index.html");
let html = await readFile(indexPath, "utf8");
const sampleNames = [];
try {
  for (const name of await readdir(join(out, "samples"))) {
    sampleNames.push(name);
  }
} catch {
  // no samples yet
}
html = html.replace("<!--SAMPLE_LIST-->", sampleNames.map((n) => `<li><a href="/samples/${n}/report.html">${n}</a></li>`).join("\n"));
await writeFile(indexPath, html);
process.stdout.write(`Static site written to ${out}\n`);
