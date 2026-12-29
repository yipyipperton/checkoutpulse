#!/usr/bin/env node
import { defaultConfig, parseAdapter, parseViewports } from "../config.js";
import { runAudit } from "../engine/runner.js";
import { startFixtureServer } from "../fixture/server.js";
import { writeReport } from "../report/write.js";
import { startUiServer } from "../ui/server.js";
import { flagBool, flagString, parseArgs } from "./args.js";
import { HELP } from "./help.js";

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.command === "help" || parsed.flags.help || parsed.command === "--help") {
    process.stdout.write(HELP);
    return;
  }

  if (parsed.command === "fixture") {
    const port = Number(flagString(parsed.flags, "port") ?? process.env.FIXTURE_PORT ?? 4173);
    await startFixtureServer(port);
    process.stdout.write(`Northline Goods fixture store at http://127.0.0.1:${port}\n`);
    return;
  }

  if (parsed.command === "ui") {
    const port = Number(flagString(parsed.flags, "port") ?? process.env.CHECKOUTPULSE_UI_PORT ?? 4174);
    await startUiServer(port);
    return;
  }

  if (parsed.command !== "audit") {
    process.stderr.write(`Unknown command: ${parsed.command}\n\n${HELP}`);
    process.exitCode = 1;
    return;
  }

  const url = flagString(parsed.flags, "url");
  if (!url) {
    process.stderr.write("Missing --url\n");
    process.exitCode = 1;
    return;
  }

  const config = defaultConfig({
    url,
    adapter: parseAdapter(flagString(parsed.flags, "adapter")),
    authorized: flagBool(parsed.flags, "authorized"),
    respectRobots: !flagBool(parsed.flags, "ignore-robots"),
    coupon: flagString(parsed.flags, "coupon"),
    outDir: flagString(parsed.flags, "out"),
    headed: flagBool(parsed.flags, "headed"),
    viewports: parseViewports(flagString(parsed.flags, "viewport")),
    productPath: flagString(parsed.flags, "product-path"),
    recordTrace: !flagBool(parsed.flags, "no-trace"),
    recordVideo: !flagBool(parsed.flags, "no-video"),
  });

  const report = await runAudit(config);
  const paths = await writeReport(report, config.outDir);
  process.stdout.write(`Audit ${report.status}\nHTML ${paths.html}\nJSON ${paths.json}\n`);
  if (report.status !== "passed") process.exitCode = 2;
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
