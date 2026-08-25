export function accountDisplayName(account) {
  return account.name.trim() || (account.authType === "token" ? "Token" : account.username);
}

export function normalizeOriginInput(value) {
  const text = value.trim();
  let url;

  try {
    url = new URL(text);
  } catch {
    throw new Error("网站 origin 格式无效");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("网站 origin 必须使用 http 或 https");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("请只填写网站 origin，例如 https://example.com");
  }

  return url.origin;
}

export function getHttpOrigin(urlText) {
  try {
    const url = new URL(urlText);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : "";
  } catch {
    return "";
  }
}

export function normalizeSiteUrlInput(value, expectedOrigin = "") {
  const text = value.trim();
  if (!text) return "";

  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("网站页面地址格式无效");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("网站页面地址必须使用 http 或 https");
  }
  if (expectedOrigin && url.origin !== expectedOrigin) {
    throw new Error("网站页面地址必须与网站 origin 一致");
  }
  url.search = "";
  if (url.hash.includes("?")) {
    url.hash = url.hash.slice(0, url.hash.indexOf("?"));
  }
  return url.href;
}

export function formatDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function errorMessage(error, fallback = "操作失败") {
  return error instanceof Error && error.message ? error.message : fallback;
}

const statusTimers = new WeakMap();

export function setStatus(element, message, type = "info") {
  clearTimeout(statusTimers.get(element));
  element.textContent = message;
  element.className = `toast ${type}`;
  element.hidden = !message;
  if (message) {
    statusTimers.set(element, setTimeout(() => {
      element.hidden = true;
      statusTimers.delete(element);
    }, 3000));
  }
}

export function clearElement(element) {
  while (element.firstChild) {
    element.removeChild(element.firstChild);
  }
}
