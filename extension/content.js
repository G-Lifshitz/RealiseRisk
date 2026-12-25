// content.js
// Listens for messages from background/popup to get selected text
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "GET_SELECTION") {
    const selection = window.getSelection()?.toString().trim() || "";
    sendResponse({ selection });
  }
  return true;
});
