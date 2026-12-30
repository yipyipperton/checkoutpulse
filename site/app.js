const list = document.getElementById("sample-list");
const frame = document.getElementById("report-frame");

if (list && frame) {
  list.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (!link) return;
    event.preventDefault();
    frame.src = link.getAttribute("href");
    for (const item of list.querySelectorAll("a")) item.classList.remove("active");
    link.classList.add("active");
  });
}

const form = document.getElementById("scan-form");
const urlInput = document.getElementById("scan-url");
const button = document.getElementById("scan-button");
const progress = document.getElementById("scan-progress");
const statusEl = document.getElementById("scan-status");
const errorEl = document.getElementById("scan-error");
const reportEl = document.getElementById("scan-report");

const progressSteps = ["open", "product", "cart", "checkout"];
let progressTimer = 0;

function setProgress(index) {
  if (!progress) return;
  progress.hidden = false;
  const items = progress.querySelectorAll("li");
  items.forEach((item, i) => {
    item.classList.toggle("active", i === index);
    item.classList.toggle("done", i < index);
  });
}

function startProgress() {
  let index = 0;
  setProgress(0);
  progressTimer = window.setInterval(() => {
    index = Math.min(index + 1, progressSteps.length - 1);
    setProgress(index);
  }, 4500);
}

function stopProgress(report) {
  window.clearInterval(progressTimer);
  if (!progress || !report) return;
  const steps = (report.viewports || []).flatMap((viewport) => viewport.steps || []);
  const passed = (id) => steps.some((step) => step.id === id && step.status === "passed");
  const done = [
    passed("open_store"),
    passed("find_product"),
    passed("add_to_cart"),
    Boolean(report.checkoutReached),
  ];
  const items = progress.querySelectorAll("li");
  items.forEach((item, index) => {
    item.classList.toggle("done", Boolean(done[index]));
    item.classList.toggle("active", !done[index] && (index === 0 || Boolean(done[index - 1])));
  });
}

function friendlyError(message) {
  const text = String(message || "The scan could not finish.");
  if (/bot protection|captcha/i.test(text)) return "Blocked by bot protection. CheckoutPulse does not bypass CAPTCHA or challenge pages.";
  if (/robots\.txt/i.test(text)) return text;
  if (/private|loopback|metadata|not allowed|resolves/i.test(text)) return "That address is blocked. Use a public http or https store URL.";
  if (/too many scans|scanned recently/i.test(text)) return text;
  if (/resolve/i.test(text)) return "That hostname could not be resolved. Check the URL and try again.";
  return text;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderReport(report) {
  if (!reportEl) return;
  const issues = Array.isArray(report.issues) ? report.issues : [];
  const viewports = Array.isArray(report.viewports) ? report.viewports : [];
  const stepsHtml = viewports
    .map((viewport) => {
      const steps = (viewport.steps || [])
        .map((step) => {
          const shot = step.screenshotJpeg
            ? `<img src="${step.screenshotJpeg}" alt="${escapeHtml(step.name)} screenshot" />`
            : "";
          const error = step.error ? `<p class="step-error">${escapeHtml(step.error)}</p>` : "";
          return `<li class="step ${escapeHtml(step.status)}">
            <div>
              <strong>${escapeHtml(step.name)}</strong>
              <span>${escapeHtml(step.status)} · ${Number(step.durationMs) || 0} ms</span>
              ${error}
            </div>
            ${shot}
          </li>`;
        })
        .join("");
      if (viewport.skipped) {
        return `<section class="viewport-block">
          <h3>${escapeHtml(viewport.viewport)} · skipped</h3>
          <p>${escapeHtml(viewport.skipReason || "This viewport was skipped.")}</p>
        </section>`;
      }
      return `<section class="viewport-block">
        <h3>${escapeHtml(viewport.viewport)} · ${viewport.width}×${viewport.height} · ${escapeHtml(viewport.status)}</h3>
        <p>Checkout reached: ${viewport.checkoutReached ? "yes" : "no"}</p>
        <ol class="timeline">${steps}</ol>
      </section>`;
    })
    .join("");

  const issuesHtml =
    issues.length === 0
      ? "<p>No issues were recorded on the visited pages.</p>"
      : issues
          .map(
            (issue) => `<article class="issue">
              <h4>${escapeHtml(issue.message)}</h4>
              <p><strong>Probable cause.</strong> ${escapeHtml(issue.probableCause)}</p>
              <p><strong>Suggested fix.</strong> ${escapeHtml((issue.suggestedFix || []).join(" "))}</p>
              ${(issue.evidence || []).length ? `<ul>${(issue.evidence || []).slice(0, 3).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}
            </article>`,
          )
          .join("");

  reportEl.hidden = false;
  reportEl.innerHTML = `
    <h3>Scan report</h3>
    <p class="report-meta">${escapeHtml(report.status)} · ${escapeHtml(report.platform)} · checkout ${report.checkoutReached ? "reachable" : "not reached"} · stopped before checkout submit</p>
    <p class="report-meta">Mobile: ${report.mobile?.ran ? escapeHtml(report.mobile.status || "ran") : escapeHtml(report.mobile?.reason || "Mobile was skipped for time.")}</p>
    <p>${escapeHtml((report.notes || []).join(" "))}</p>
    ${stepsHtml}
    <h3>Issues</h3>
    ${issuesHtml}
    ${(report.debug || []).length ? `<h3>Debug</h3><ul>${(report.debug || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}
    <p class="muted">${escapeHtml((report.limitations || []).join(" "))}</p>
  `;
}

if (form && urlInput && button) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const url = urlInput.value.trim();
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = "";
    }
    if (reportEl) {
      reportEl.hidden = true;
      reportEl.innerHTML = "";
    }
    if (!/^https?:\/\//i.test(url)) {
      if (errorEl) {
        errorEl.hidden = false;
        errorEl.textContent = "Paste a full http or https store URL.";
      }
      return;
    }

    button.disabled = true;
    if (statusEl) statusEl.textContent = "Scanning. This can take up to about 110 seconds.";
    startProgress();

    try {
      let response;
      let data = {};
      const queuedUntil = Date.now() + 90_000;
      let delay = 2000;
      while (true) {
        response = await fetch("/api/scan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url }),
        });
        data = await response.json().catch(() => ({}));
        const busy = response.status === 429 && /busy/i.test(data.error || "");
        if (!busy || Date.now() + delay > queuedUntil) break;
        if (statusEl) statusEl.textContent = "Queued. Waiting for the scanner…";
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(Math.round(delay * 1.5), 12_000);
      }
      if (!response.ok) {
        throw new Error(data.error || "The scan could not finish.");
      }
      stopProgress(data);
      if (statusEl) {
        statusEl.textContent =
          data.notes?.[0] ||
          (data.status === "stopped"
            ? data.issues?.find((issue) => issue.check === "robots_disallow")?.message || "The scan stopped because robots.txt disallows the cart or checkout."
            : data.status === "blocked"
              ? data.issues?.[0]?.message || "The scan stopped before checkout."
              : data.status === "inconclusive"
                ? "CheckoutPulse couldn't complete every step. The report marks those steps as inconclusive."
                : "Scan finished. The public scan stopped on the checkout page.");
      }
      renderReport(data);
    } catch (err) {
      stopProgress();
      if (statusEl) statusEl.textContent = "";
      if (errorEl) {
        errorEl.hidden = false;
        errorEl.textContent = friendlyError(err instanceof Error ? err.message : err);
      }
    } finally {
      button.disabled = false;
    }
  });
}
