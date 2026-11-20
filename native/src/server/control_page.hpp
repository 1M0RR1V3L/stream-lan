#pragma once

#include <string_view>

namespace stream_lan::server {

inline constexpr std::string_view kControlPageHtml = R"HTML(<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>stream-lan Host Control</title>
  <style>
    :root { color-scheme: dark light; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; padding: 24px; background: #0f172a; color: #f8fafc; }
    main { max-width: 480px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; }
    h1 { margin: 0 0 16px; font-size: 1.25rem; }
    dl { display: grid; grid-template-columns: 96px 1fr; gap: 8px 12px; margin: 0 0 20px; }
    dt { color: #94a3b8; font-size: 0.875rem; }
    dd { margin: 0; font-weight: 500; word-break: break-word; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 0.875rem; background: #166534; color: #dcfce7; }
    .badge[data-state="paused"] { background: #854d0e; color: #fef9c3; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; }
    button { border: 1px solid #475569; background: #334155; color: #f8fafc; border-radius: 8px; padding: 10px 14px; font-size: 0.9rem; font-weight: 500; cursor: pointer; }
    button:hover:not(:disabled) { background: #475569; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .primary { background: #2563eb; border-color: #3b82f6; }
    .primary:hover:not(:disabled) { background: #1d4ed8; }
    .error { margin: 0 0 16px; padding: 10px 12px; border-radius: 8px; background: #7f1d1d; color: #fecaca; font-size: 0.875rem; }
  </style>
</head>
<body>
  <main>
    <h1>stream-lan Host Control</h1>
    <p id="error" class="error" role="alert" hidden></p>
    <dl>
      <dt>State</dt>
      <dd><span id="state" class="badge" data-state="sharing">Sharing</span></dd>
      <dt>Viewers</dt>
      <dd id="viewers">0</dd>
      <dt>Source</dt>
      <dd id="source">Loading...</dd>
    </dl>
    <div class="actions">
      <button id="choose-btn" class="primary" type="button">Choose what to share</button>
      <button id="pause-btn" type="button">Pause</button>
      <button id="resume-btn" type="button">Resume</button>
    </div>
  </main>
  <script>
    const token = new URLSearchParams(window.location.search).get("token") || "";
    const stateEl = document.getElementById("state");
    const viewersEl = document.getElementById("viewers");
    const sourceEl = document.getElementById("source");
    const errorEl = document.getElementById("error");
    const chooseBtn = document.getElementById("choose-btn");
    const pauseBtn = document.getElementById("pause-btn");
    const resumeBtn = document.getElementById("resume-btn");

    function showError(message) {
      if (message) {
        errorEl.textContent = message;
        errorEl.hidden = false;
      } else {
        errorEl.textContent = "";
        errorEl.hidden = true;
      }
    }

    function render(data) {
      const paused = data.state === "paused";
      const label = paused ? "Paused" : "Sharing";
      stateEl.textContent = data.switching ? `${label} (switching source...)` : label;
      stateEl.dataset.state = paused ? "paused" : "sharing";
      viewersEl.textContent = `${data.viewers} / ${data.maxViewers}`;
      sourceEl.textContent = data.source || "Unknown";
      showError(data.error || "");
      chooseBtn.disabled = Boolean(data.switching);
      pauseBtn.disabled = paused;
      resumeBtn.disabled = !paused;
    }

    async function call(path, method) {
      const response = await fetch(`${path}?token=${encodeURIComponent(token)}`, { method });
      if (!response.ok) {
        throw new Error(`Request failed (${response.status})`);
      }
      render(await response.json());
    }

    async function refresh() {
      try {
        await call("/control/status", "GET");
      } catch (error) {
        showError(error.message);
      }
    }

    chooseBtn.addEventListener("click", () => {
      call("/control/source", "POST").catch((error) => showError(error.message));
    });
    pauseBtn.addEventListener("click", () => {
      call("/control/pause", "POST").catch((error) => showError(error.message));
    });
    resumeBtn.addEventListener("click", () => {
      call("/control/resume", "POST").catch((error) => showError(error.message));
    });

    refresh();
    setInterval(refresh, 1000);
  </script>
</body>
</html>
)HTML";

}  // namespace stream_lan::server
