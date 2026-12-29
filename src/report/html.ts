import type { AuditReport, StepResult, ViewportRun } from "../types.js";

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function statusClass(status: string): string {
  if (status === "passed") return "ok";
  if (status === "blocked") return "warn";
  if (status === "skipped") return "skip";
  return "bad";
}

function renderStep(step: StepResult): string {
  const findings = step.findings
    .map(
      (f) => `<article class="finding ${esc(f.severity)}">
        <h4>${esc(f.check)} · ${esc(f.severity)}</h4>
        <p>${esc(f.message)}</p>
        <p><strong>Probable cause.</strong> ${esc(f.probableCause)}</p>
        <p><strong>Suggested next steps</strong> (these are hypotheses, not confirmed root causes):</p>
        <ul>${f.nextSteps.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
        <ul class="evidence">${f.evidence.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>
      </article>`,
    )
    .join("");

  const shot = step.evidence.screenshotDataUri
    ? `<img alt="Screenshot for ${esc(step.name)}" src="${step.evidence.screenshotDataUri}" />`
    : "<p class='muted'>No screenshot captured.</p>";

  return `<section class="step ${statusClass(step.status)}">
    <header>
      <h3>${esc(step.name)}</h3>
      <span class="pill">${esc(step.status)}</span>
      <span class="muted">${step.durationMs} ms · ${step.attempts} attempt(s)</span>
    </header>
    ${step.error ? `<p class="error">${esc(step.error)}</p>` : ""}
    ${step.notes.length ? `<p class="muted">${esc(step.notes.join(" · "))}</p>` : ""}
    <div class="shot">${shot}</div>
    ${
      step.evidence.consoleErrors.length
        ? `<details><summary>Console errors (${step.evidence.consoleErrors.length})</summary><pre>${esc(
            step.evidence.consoleErrors.map((e) => e.text).join("\n"),
          )}</pre></details>`
        : ""
    }
    ${
      step.evidence.httpErrors.length
        ? `<details><summary>HTTP errors (${step.evidence.httpErrors.length})</summary><pre>${esc(
            step.evidence.httpErrors.map((e) => `${e.status} ${e.method} ${e.url}`).join("\n"),
          )}</pre></details>`
        : ""
    }
    ${findings}
  </section>`;
}

function renderViewport(run: ViewportRun): string {
  return `<section class="viewport" id="${esc(run.viewport.name)}">
    <h2>${esc(run.viewport.name)} · ${run.viewport.width}×${run.viewport.height}</h2>
    <p class="pill ${statusClass(run.status)}">${esc(run.status)}</p>
    <p class="muted">${run.durationMs} ms${run.traceRel ? ` · trace ${esc(run.traceRel)}` : ""}${
      run.videoRel ? ` · video ${esc(run.videoRel)}` : ""
    }</p>
    ${run.steps.map(renderStep).join("\n")}
  </section>`;
}

export function renderHtmlReport(report: AuditReport): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>CheckoutPulse report · ${esc(report.status)}</title>
  <style>
    :root { --ink:#1c1917; --muted:#6b625b; --paper:#f7f3ee; --card:#fff; --line:#e7ddd2; --ok:#1f7a4d; --bad:#b42318; --warn:#b45309; --skip:#6b625b; }
    * { box-sizing: border-box; }
    body { margin:0; font-family: "IBM Plex Sans", "Segoe UI", sans-serif; background:var(--paper); color:var(--ink); overflow-wrap: anywhere; }
    main { width:min(980px, calc(100% - 24px)); margin: 0 auto; padding: 24px 0 64px; }
    img { max-width: 100%; height: auto; }
    h1,h2,h3,h4 { font-family: "IBM Plex Serif", Georgia, serif; }
    .hero { background: var(--card); border:1px solid var(--line); border-radius: 18px; padding: 20px; }
    .pill { display:inline-block; padding: 2px 8px; border-radius: 999px; background:#eee; text-transform:uppercase; font-size:12px; letter-spacing:.04em; }
    .ok .pill, .pill.ok { background:#d9f2e4; color:var(--ok); }
    .bad .pill, .pill.bad { background:#f8d7d3; color:var(--bad); }
    .warn .pill, .pill.warn { background:#fde8c8; color:var(--warn); }
    .muted { color: var(--muted); }
    .step { background:var(--card); border:1px solid var(--line); border-radius: 16px; padding: 16px; margin: 14px 0; }
    .step header { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
    .shot img { width:100%; border-radius: 12px; border:1px solid var(--line); margin-top: 10px; }
    .finding { border-left: 4px solid var(--bad); padding: 8px 12px; margin-top: 12px; background:#fff8f6; }
    .finding.warning { border-color: var(--warn); background:#fffaf0; }
    .error { color: var(--bad); }
    pre { overflow:auto; background:#1c1917; color:#f7f3ee; padding: 10px; border-radius: 10px; }
    nav a { margin-right: 12px; }
    @media (max-width: 480px) { main { width: calc(100% - 16px); } }
  </style>
</head>
<body>
  <main>
    <section class="hero">
      <p class="muted">CheckoutPulse ${esc(report.version)}</p>
      <h1>Checkout audit ${esc(report.status)}</h1>
      <p>${esc(report.targetUrl)}</p>
      <p class="muted">Generated ${esc(report.generatedAt)} · adapter ${esc(report.adapter)}</p>
      <p>${report.summary.stepsPassed} passed · ${report.summary.stepsFailed} failed · ${report.summary.stepsSkipped} skipped · ${report.summary.errors} errors · ${report.summary.warnings} warnings</p>
      <nav>${report.viewports.map((v) => `<a href="#${esc(v.viewport.name)}">${esc(v.viewport.name)}</a>`).join("")}</nav>
    </section>
    ${report.viewports.map(renderViewport).join("\n")}
    <section class="hero" style="margin-top:24px">
      <h2>Safety notes</h2>
      <p>${esc(report.safety.paymentPolicy)}</p>
      <p>${esc(report.safety.captchaPolicy)}</p>
      <ul>${report.safety.robotsNotes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
      <h2>Limitations</h2>
      <ul>${report.limitations.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>
    </section>
  </main>
</body>
</html>`;
}
