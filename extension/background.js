// background.js
importScripts("settings.js");
const API_BASE = RiskLensSettings.API;

// Create context menus on install
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "risklens-text",
    title: "Analyze with RiskLens",
    contexts: ["selection"]
  });
  chrome.contextMenus.create({
    id: "risklens-image",
    title: "Analyze image with RiskLens",
    contexts: ["image"]
  });
  chrome.contextMenus.create({
    id: "risklens-page",
    title: "Analyze this page with RiskLens",
    contexts: ["page"]
  });
});

// Handle context menu clicks
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "risklens-text" && info.selectionText) {
    await chrome.storage.session.set({
      pendingAnalysis: { type: "text", content: info.selectionText }
    });
    await chrome.action.openPopup();
  } else if (info.menuItemId === "risklens-image" && info.srcUrl) {
    await chrome.storage.session.set({
      pendingAnalysis: { type: "image_url", content: info.srcUrl }
    });
    await chrome.action.openPopup();
  } else if (info.menuItemId === "risklens-page" && tab?.url) {
    await chrome.storage.session.set({
      pendingAnalysis: { type: "url", content: tab.url }
    });
    await chrome.action.openPopup();
  }
});

// Handle API calls from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only our own pages may spend the user's credit, not the content script inside a website.
  if (!sender.url?.startsWith(chrome.runtime.getURL(""))) return;
  if (message.type === "ANALYZE_TEXT") {
    analyzeText(message.payload).then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }
  if (message.type === "ANALYZE_URL") {
    analyzeUrl(message.payload).then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }
  if (message.type === "ANALYZE_IMAGE_BYTES") {
    analyzeImageBytes(message.payload).then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }
  if (message.type === "GET_CURRENT_URL") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      sendResponse({ url: tabs[0]?.url || "" });
    });
    return true;
  }
});

async function analyzeText({ text, metadata }) {
  const resp = await fetch(`${API_BASE}/analyze/text`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await RiskLensSettings.headers()) },
    body: JSON.stringify({ text, metadata: metadata || {} })
  });
  return resp.json();
}

async function analyzeUrl({ url, metadata }) {
  const resp = await fetch(`${API_BASE}/analyze/url`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await RiskLensSettings.headers()) },
    body: JSON.stringify({ url, metadata: metadata || {} })
  });
  return resp.json();
}

async function analyzeImageBytes({ base64, filename, metadata }) {
  // Convert base64 back to blob
  const byteChars = atob(base64);
  const byteArr = new Uint8Array(byteChars.length);
  for (let i = 0; i < byteChars.length; i++) byteArr[i] = byteChars.charCodeAt(i);
  const blob = new Blob([byteArr], { type: "application/octet-stream" });

  const form = new FormData();
  form.append("file", blob, filename || "image.png");
  if (metadata) form.append("metadata", JSON.stringify(metadata));

  const resp = await fetch(`${API_BASE}/analyze/image`, {
    method: "POST",
    headers: await RiskLensSettings.headers(),
    body: form
  });
  return resp.json();
}
