import {
  normalizeAccountDataShape,
  validateAccount,
  validateAccountData,
  validateOrigin
} from "./validator.js";

const STORAGE_KEY = "accountData";

export class AccountConflictError extends Error {
  constructor(message = "相同网站和用户名的账号已存在") {
    super(message);
    this.name = "AccountConflictError";
  }
}

function emptyData() {
  return { version: 1, sites: {} };
}

function copy(value) {
  return structuredClone(value);
}

function cleanAccount(account) {
  const cleaned = { authType: account.authType, name: typeof account.name === "string" ? account.name.trim() : account.name };
  if (account.authType === "token") cleaned.token = account.token;
  else {
    cleaned.username = typeof account.username === "string" ? account.username.trim() : account.username;
    cleaned.password = account.password;
  }
  if (Object.prototype.hasOwnProperty.call(account, "lastFilledAt")) {
    cleaned.lastFilledAt = account.lastFilledAt;
  }
  validateAccount(cleaned);
  return cleaned;
}

export function accountIdentity(account) {
  return account.authType === "token" ? `token:${account.token}` : `password:${account.username}`;
}

function cleanSiteName(siteName) {
  if (typeof siteName !== "string") {
    throw new Error("网站名称必须是字符串");
  }
  return siteName.trim();
}

function cleanSiteUrl(siteUrl, origin) {
  if (typeof siteUrl !== "string") throw new Error("网站页面地址必须是字符串");
  if (!siteUrl) return "";
  const url = new URL(siteUrl);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.origin !== origin || url.search || url.hash.includes("?")) {
    throw new Error("网站页面地址无效");
  }
  return siteUrl;
}

export async function loadAccountData() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  if (stored[STORAGE_KEY] === undefined) {
    return emptyData();
  }
  const normalized = normalizeAccountDataShape(stored[STORAGE_KEY]);
  validateAccountData(normalized);
  if (normalized !== stored[STORAGE_KEY]) {
    await chrome.storage.local.set({ [STORAGE_KEY]: copy(normalized) });
  }
  return copy(normalized);
}

export async function saveAccountData(data) {
  validateAccountData(data);
  await chrome.storage.local.set({ [STORAGE_KEY]: copy(data) });
}

export async function addAccount(origin, siteName, siteUrl, account) {
  const canonicalOrigin = validateOrigin(origin);
  const cleanedSiteName = cleanSiteName(siteName);
  const cleanedSiteUrl = cleanSiteUrl(siteUrl, canonicalOrigin);
  const cleaned = cleanAccount(account);
  const data = await loadAccountData();
  const site = data.sites[canonicalOrigin] || { name: "", url: "", accounts: [] };
  const accounts = site.accounts;

  if (accounts.some((item) => item.authType === cleaned.authType && accountIdentity(item) === accountIdentity(cleaned))) {
    throw new AccountConflictError();
  }

  data.sites[canonicalOrigin] = {
    name: cleanedSiteName || site.name,
    url: cleanedSiteUrl || site.url,
    accounts: [...accounts, cleaned]
  };
  await saveAccountData(data);
  return cleaned;
}

export async function updateAccount(oldOrigin, oldIdentity, newOrigin, siteName, siteUrl, account) {
  validateOrigin(oldOrigin);
  const canonicalOrigin = validateOrigin(newOrigin);
  const cleanedSiteName = cleanSiteName(siteName);
  const cleanedSiteUrl = cleanSiteUrl(siteUrl, canonicalOrigin);
  const cleaned = cleanAccount(account);
  const data = await loadAccountData();
  const oldSite = data.sites[oldOrigin];
  const oldAccounts = oldSite?.accounts;
  const oldIndex = oldAccounts?.findIndex((item) => accountIdentity(item) === oldIdentity) ?? -1;

  if (oldIndex < 0) {
    throw new Error("要编辑的账号已不存在，请刷新后重试");
  }
  const oldAccount = oldAccounts[oldIndex];

  const targetSite = data.sites[canonicalOrigin];
  const targetAccounts = targetSite?.accounts || [];
  const conflicts = targetAccounts.some((item) => {
    const isOriginal = canonicalOrigin === oldOrigin && accountIdentity(item) === oldIdentity;
    return item.authType === cleaned.authType && accountIdentity(item) === accountIdentity(cleaned) && !isOriginal;
  });
  if (conflicts) {
    throw new AccountConflictError("新的网站和认证信息与其他账号冲突");
  }

  if (Object.prototype.hasOwnProperty.call(oldAccount, "lastFilledAt")) {
    cleaned.lastFilledAt = oldAccount.lastFilledAt;
  }

  oldAccounts.splice(oldIndex, 1);
  if (oldAccounts.length === 0) {
    delete data.sites[oldOrigin];
  }

  if (!data.sites[canonicalOrigin]) {
    data.sites[canonicalOrigin] = { name: cleanedSiteName, url: cleanedSiteUrl, accounts: [] };
  } else {
    data.sites[canonicalOrigin].name = cleanedSiteName;
    data.sites[canonicalOrigin].url = cleanedSiteUrl;
  }
  data.sites[canonicalOrigin].accounts.push(cleaned);
  await saveAccountData(data);
  return cleaned;
}

export async function deleteAccount(origin, identity) {
  validateOrigin(origin);
  const data = await loadAccountData();
  const accounts = data.sites[origin]?.accounts;
  const index = accounts?.findIndex((item) => accountIdentity(item) === identity) ?? -1;

  if (index < 0) {
    throw new Error("要删除的账号已不存在，请刷新后重试");
  }

  accounts.splice(index, 1);
  if (accounts.length === 0) {
    delete data.sites[origin];
  }
  if (Object.keys(data.sites).length === 0) {
    await chrome.storage.local.remove(STORAGE_KEY);
  } else {
    await saveAccountData(data);
  }
}

export async function deleteSite(origin) {
  validateOrigin(origin);
  const data = await loadAccountData();
  if (!data.sites[origin]) {
    throw new Error("要删除的网站已不存在，请刷新后重试");
  }
  delete data.sites[origin];
  if (Object.keys(data.sites).length === 0) {
    await chrome.storage.local.remove(STORAGE_KEY);
  } else {
    await saveAccountData(data);
  }
}

export async function markAccountFilled(origin, identity, filledAt = Date.now()) {
  validateOrigin(origin);
  if (!Number.isSafeInteger(filledAt) || filledAt < 0) {
    throw new Error("填充时间无效");
  }
  const data = await loadAccountData();
  const account = data.sites[origin]?.accounts.find((item) => accountIdentity(item) === identity);
  if (!account) {
    throw new Error("要更新的账号已不存在，请刷新后重试");
  }
  account.lastFilledAt = filledAt;
  await saveAccountData(data);
}

export async function clearAccountData() {
  await chrome.storage.local.remove(STORAGE_KEY);
}

export function getStatistics(data) {
  const origins = Object.keys(data.sites);
  return {
    siteCount: origins.length,
    accountCount: origins.reduce((sum, origin) => sum + data.sites[origin].accounts.length, 0)
  };
}

export function sortAccountsByLastFilled(accounts) {
  return [...accounts].sort((left, right) => (right.lastFilledAt || 0) - (left.lastFilledAt || 0));
}
