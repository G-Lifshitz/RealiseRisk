// popup.js
const $ = id => document.getElementById(id);

// ── State ──
let activeTab = "url";
let pendingImageFile = null;

// ── Ensure clean initial state ──
showPanel("inputPanel");

// ── Tab switching ──
document.querySelectorAll(".tab").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach(c => c.classList.remove("active"));
    btn.classList.add("active");
    activeTab = btn.dataset.tab;
    $(`tab-${activeTab}`).classList.add("active");
  });
});

// ── Current URL button ──
$("useCurrentUrl").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "GET_CURRENT_URL" }, ({ url }) => {
    if (url) $("urlInput").value = url;
  });
});

// ── Paste selection button ──
$("pasteSelection").addEventListener("click", () => {
  chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
    if (!tabs[0]?.id) return;
    chrome.tabs.sendMessage(tabs[0].id, { type: "GET_SELECTION" }, res => {
      if (res?.selection) $("textInput").value = res.selection;
    });
  });
});

// ── Drop zone ──
const dropZone = $("dropZone");

dropZone.addEventListener("click", () => $("fileInput").click());

dropZone.addEventListener("dragover", e => {
  e.preventDefault();
  dropZone.classList.add("drag-over");
});

dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-over"));

dropZone.addEventListener("drop", e => {
  e.preventDefault();
  dropZone.classList.remove("drag-over");
  const file = e.dataTransfer.files[0];
  if (file) setImageFile(file);
});

$("fileInput").addEventListener("change", e => {
  const file = e.target.files[0];
  if (file) setImageFile(file);
});

$("clearImage").addEventListener("click", () => {
  pendingImageFile = null;
  $("imagePreview").hidden = true;
  $("dropZone").hidden = false;
  $("fileInput").value = "";
});

function setImageFile(file) {
  pendingImageFile = file;
  const reader = new FileReader();
  reader.onload = e => {
    $("previewImg").src = e.target.result;
    $("imagePreview").hidden = false;
    $("dropZone").hidden = true;
  };
  reader.readAsDataURL(file);
}

// ── Check for pending analysis (from context menu) ──
window.addEventListener("load", async () => {
  const result = await chrome.storage.session.get("pendingAnalysis");
  const pending = result?.pendingAnalysis;
  if (!pending) return;
  await chrome.storage.session.remove("pendingAnalysis");

  if (pending.type === "text") {
    switchTab("text");
    $("textInput").value = pending.content;
  } else if (pending.type === "url") {
    switchTab("url");
    $("urlInput").value = pending.content;
  } else if (pending.type === "image_url") {
    // For context menu image, analyze the URL as a URL
    switchTab("url");
    $("urlInput").value = pending.content;
  }
});

function switchTab(tab) {
  document.querySelectorAll(".tab").forEach(b => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  document.querySelectorAll(".tab-content").forEach(c => {
    c.classList.toggle("active", c.id === `tab-${tab}`);
  });
  activeTab = tab;
}

// ── Analyze button ──
$("analyzeBtn").addEventListener("click", runAnalysis);

async function runAnalysis() {
  try {
    if (activeTab === "url") {
      const url = $("urlInput").value.trim();
      if (!url) return showError("Please enter a URL.");
      const isVideo = /^(https?:\/\/)?([\w-]+\.)*(tiktok\.com|youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.watch|reddit\.com|twitch\.tv|vimeo\.com)([/?#:]|$)/i.test(url);
      showLoading(isVideo ? "Downloading & transcribing video\u2026" : null);
      const res = await chrome.runtime.sendMessage({
        type: "ANALYZE_URL",
        payload: { url, metadata: { platform: "web" } }
      });
      handleResult(res);

    } else if (activeTab === "text") {
      const text = $("textInput").value.trim();
      if (!text) return showError("Please enter some text.");
      showLoading();
      const res = await chrome.runtime.sendMessage({
        type: "ANALYZE_TEXT",
        payload: { text, metadata: { platform: "clipboard" } }
      });
      handleResult(res);

    } else if (activeTab === "image") {
      if (!pendingImageFile) return showError("Please select an image.");
      showLoading();
      const base64 = await fileToBase64(pendingImageFile);
      const res = await chrome.runtime.sendMessage({
        type: "ANALYZE_IMAGE_BYTES",
        payload: {
          base64,
          filename: pendingImageFile.name,
          metadata: { platform: "screenshot" }
        }
      });
      handleResult(res);
    }
  } catch (e) {
    showError(e?.message || "Failed to communicate with the extension background. Is the backend running?");
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ── Handle API result ──
function handleResult(res) {
  if (!res || res.error) {
    const err = res?.error;
    const msg = typeof err === "string" ? err
      : (err?.message || (err?.details?.exception) || JSON.stringify(err) || "Unknown error.");
    return showError(msg);
  }
  renderResults(res);
}

// ── Render results ──
function renderResults(data) {
  // Risk badge
  const badge = $("riskBadge");
  const level = data.overall_risk?.level || "unknown";
  badge.textContent = level.toUpperCase();
  badge.className = `risk-badge ${level}`;

  // Update header tag
  $("statusTag").textContent = "ANALYZED";

  // Summary
  $("summaryText").textContent = data.summary || "No summary available.";

  // Claims
  const claims = data.claims || [];
  $("claimsCount").textContent = claims.length;
  const claimsList = $("claimsList");
  claimsList.innerHTML = "";

  if (claims.length === 0) {
    claimsList.innerHTML = `<p class="signal-item">No specific claims extracted.</p>`;
  } else {
    claims.forEach(claim => {
      const card = document.createElement("div");
      card.className = "claim-card";

      const harmClass = `harm-${claim.potential_harm || "low"}`;

      card.innerHTML = `
        <p class="claim-text">${escHtml(claim.claim_text)}</p>
        <div class="claim-meta">
          <span class="pill">${escHtml(claim.claim_type)}</span>
          <span class="pill">${escHtml(claim.topic)}</span>
          <span class="pill ${harmClass}">harm: ${escHtml(claim.potential_harm)}</span>
        </div>
        ${claim.risk_signals?.length ? `
          <div class="claim-signals">
            <div class="claim-signals-label">RISK SIGNALS</div>
            ${claim.risk_signals.map(s => `<div class="signal-item">${escHtml(s)}</div>`).join("")}
          </div>` : ""}
        ${claim.recommended_verification_steps?.length ? `
          <div class="claim-steps">
            <div class="claim-steps-label">VERIFY</div>
            ${claim.recommended_verification_steps.map(s => `<div class="step-item">${escHtml(s)}</div>`).join("")}
          </div>` : ""}
      `;
      claimsList.appendChild(card);
    });
  }

  // AI detection
  const aiBody = $("aiDetectionBody");
  const aiData = data.ai_generated;
  if (aiData) {
    const verdictClass = { likely_ai: "harm-high", possibly_ai: "harm-medium", unclear: "", likely_human: "harm-low" }[aiData.verdict] || "";
    const verdictLabel = { likely_ai: "LIKELY AI-GENERATED", possibly_ai: "POSSIBLY AI-GENERATED", unclear: "UNCLEAR", likely_human: "LIKELY HUMAN-WRITTEN" }[aiData.verdict] || aiData.verdict.toUpperCase();
    aiBody.innerHTML = `
      <div class="ai-verdict ${verdictClass}">
        <span class="ai-verdict-label">${verdictLabel}</span>
        <span class="ai-verdict-conf">${Math.round(aiData.confidence * 100)}%</span>
      </div>
      ${aiData.signals?.length ? `
        <div class="claim-signals" style="margin-top:6px">
          <div class="claim-signals-label">SIGNALS</div>
          ${aiData.signals.map(s => `<div class="signal-item">${escHtml(s)}</div>`).join("")}
        </div>` : ""}
    `;
  } else {
    aiBody.innerHTML = `<div class="signal-item">AI detection unavailable.</div>`;
  }

  // Web sources (SERPAPI)
  const webSection = $("webSection");
  const webSourcesBody = $("webSourcesBody");
  webSourcesBody.innerHTML = "";
  const webSources = data.web_sources || [];
  if (webSources.length) {
    webSection.style.display = "";
    webSources.forEach(entry => {
      const group = document.createElement("div");
      group.className = "signal-group";
      group.innerHTML = `
        <div class="signal-group-label">${escHtml(entry.claim)}</div>
        ${entry.snippets.map(s => `<div class="signal-item">${escHtml(s)}</div>`).join("")}
      `;
      webSourcesBody.appendChild(group);
    });
  } else {
    webSection.style.display = "none";
  }

  // Manipulation signals
  const manip = data.manipulation_signals || {};
  const manipBody = $("manipulationBody");
  manipBody.innerHTML = "";
  const manipGroups = [
    ["LANGUAGE", manip.language_cues],
    ["STRUCTURE", manip.structure_cues],
    ["SOURCE", manip.source_cues],
    ["ENGAGEMENT", manip.engagement_cues],
  ];
  let hasManip = false;
  manipGroups.forEach(([label, items]) => {
    if (!items?.length) return;
    hasManip = true;
    const group = document.createElement("div");
    group.className = "signal-group";
    group.innerHTML = `
      <div class="signal-group-label">${label}</div>
      ${items.map(s => `<div class="signal-item">${escHtml(s)}</div>`).join("")}
    `;
    manipBody.appendChild(group);
  });
  if (!hasManip) manipBody.innerHTML = `<p class="signal-item">No manipulation signals detected.</p>`;

  // Transparency
  const trans = data.transparency || {};
  const transBody = $("transparencyBody");
  transBody.innerHTML = `
    <div class="transparency-row">
      <span class="t-label">Byline present</span>
      <span class="t-value ${trans.byline_present ? 'yes' : 'no'}">${trans.byline_present ? "YES" : "NO"}</span>
    </div>
    <div class="transparency-row">
      <span class="t-label">Date present</span>
      <span class="t-value ${trans.date_present ? 'yes' : 'no'}">${trans.date_present ? "YES" : "NO"}</span>
    </div>
    <div class="transparency-row">
      <span class="t-label">Sources cited</span>
      <span class="t-value neutral">${escHtml(trans.primary_sources_cited || "unknown").toUpperCase()}</span>
    </div>
    ${trans.evidence_quality_notes?.map(n => `<div class="signal-item" style="margin-top:6px">${escHtml(n)}</div>`).join("") || ""}
  `;

  // Limits
  const limits = data.uncertainty_and_limits || [];
  const limitsBody = $("limitsBody");
  limitsBody.innerHTML = limits.length
    ? limits.map(l => `<div class="signal-item">${escHtml(l)}</div>`).join("")
    : `<div class="signal-item">No additional limitations noted.</div>`;

  showPanel("resultsPanel");
}

// ── UI state helpers ──
function showLoading(msg) {
  $("statusTag").textContent = "SCANNING";
  const lt = $("loadingText");
  if (lt) lt.firstChild.textContent = msg || "Analyzing content";
  showPanel("loadingPanel");
}

function showError(msg) {
  $("statusTag").textContent = "ERROR";
  $("errorText").textContent = msg;
  showPanel("errorPanel");
}

function showPanel(id) {
  ["inputPanel", "settingsPanel", "loadingPanel", "resultsPanel", "errorPanel"].forEach(p => {
    $(p).hidden = $(p).id !== id;
  });
}

$("settingsBtn").addEventListener("click", () => {
  $("statusTag").textContent = "SETTINGS";
  showPanel("settingsPanel");
  renderSettingsPanel($("settingsBody"));
});

$("settingsBackBtn").addEventListener("click", () => {
  $("statusTag").textContent = "READY";
  $("settingsBody").replaceChildren(); // don't leave a key in the page
  showPanel("inputPanel");
});

$("backBtn").addEventListener("click", () => {
  $("statusTag").textContent = "READY";
  showPanel("inputPanel");
});

$("errorBackBtn").addEventListener("click", () => {
  $("statusTag").textContent = "READY";
  showPanel("inputPanel");
});

function escHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
