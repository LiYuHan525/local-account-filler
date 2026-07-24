import { markAccountFilled } from "./shared/storage.js";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "markInlineFilled") {
    return;
  }

  markAccountFilled(message.origin, message.identity)
    .then(() => sendResponse({ ok: true }))
    .catch(() => sendResponse({ ok: false }));
  return true;
});
