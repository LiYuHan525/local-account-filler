const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const PASSWORD_ACCOUNT_KEYS = new Set(["authType", "group", "name", "username", "password", "lastFilledAt"]);
const TOKEN_ACCOUNT_KEYS = new Set(["authType", "group", "name", "token", "lastFilledAt"]);
const SITE_KEYS = new Set(["name", "url", "accounts"]);

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertNoDangerousKeys(value, path = "根对象") {
  if (value === null || typeof value !== "object") {
    return;
  }

  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) {
      throw new Error(`${path}.${key}：包含不允许的危险键`);
    }
    assertNoDangerousKeys(value[key], `${path}.${key}`);
  }
}

export function validateOrigin(origin, path = "origin", requireCanonical = true) {
  if (typeof origin !== "string" || !origin) {
    throw new Error(`${path}：必须是非空字符串`);
  }

  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new Error(`${path}：不是合法 URL`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${path}：必须使用 http 或 https`);
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${path}：必须是纯 origin，不能包含路径、查询、片段或凭据`);
  }
  if (requireCanonical && url.origin !== origin) {
    throw new Error(`${path}：必须使用规范 origin ${url.origin}`);
  }

  return url.origin;
}

export function validateAccount(account, path = "账号") {
  if (!isPlainObject(account)) {
    throw new Error(`${path}：必须是普通对象`);
  }

  const authType = account.authType;
  if (authType !== "password" && authType !== "token") {
    throw new Error(`${path}.authType：必须是 password 或 token`);
  }
  const allowedKeys = authType === "token" ? TOKEN_ACCOUNT_KEYS : PASSWORD_ACCOUNT_KEYS;
  const keys = Object.keys(account);
  for (const key of keys) {
    if (DANGEROUS_KEYS.has(key)) {
      throw new Error(`${path}.${key}：包含不允许的危险键`);
    }
    if (!allowedKeys.has(key)) {
      throw new Error(`${path}.${key}：不支持此字段`);
    }
  }
  const requiredKeys = authType === "token"
    ? ["authType", "group", "name", "token"]
    : ["authType", "group", "name", "username", "password"];
  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(account, key)) {
      throw new Error(`${path}.${key}：缺少必填字段`);
    }
  }
  if (typeof account.name !== "string") {
    throw new Error(`${path}.name：必须是字符串`);
  }
  if (typeof account.group !== "string") {
    throw new Error(`${path}.group：必须是字符串`);
  }
  if (authType === "password") {
    if (typeof account.username !== "string" || !account.username.trim()) {
      throw new Error(`${path}.username：必须是非空字符串`);
    }
    if (typeof account.password !== "string" || account.password.length === 0) {
      throw new Error(`${path}.password：必须是非空字符串`);
    }
  } else if (typeof account.token !== "string" || account.token.length === 0) {
    throw new Error(`${path}.token：必须是非空字符串`);
  }
  if (
    Object.prototype.hasOwnProperty.call(account, "lastFilledAt") &&
    (!Number.isSafeInteger(account.lastFilledAt) || account.lastFilledAt < 0)
  ) {
    throw new Error(`${path}.lastFilledAt：必须是非负整数时间戳`);
  }

  return account;
}

export function normalizeAccountDataShape(data) {
  assertNoDangerousKeys(data);
  if (!isPlainObject(data) || !isPlainObject(data.sites)) {
    return data;
  }

  let changed = false;
  const sites = Object.create(null);
  for (const [origin, site] of Object.entries(data.sites)) {
    const normalizedSite = Array.isArray(site) ? { name: "", url: "", accounts: site } : site;
    if (Array.isArray(site)) {
      sites[origin] = normalizedSite;
      changed = true;
    } else if (isPlainObject(site) && (!Object.prototype.hasOwnProperty.call(site, "name") || !Object.prototype.hasOwnProperty.call(site, "url"))) {
      sites[origin] = { ...site, name: typeof site.name === "string" ? site.name : "", url: typeof site.url === "string" ? site.url : "" };
      changed = true;
    } else {
      sites[origin] = normalizedSite;
    }
    if (Array.isArray(sites[origin]?.accounts)) {
      let accountsChanged = false;
      const accounts = sites[origin].accounts.map((account) => {
        if (!isPlainObject(account)) return account;
        let normalizedAccount = account;
        if (!Object.prototype.hasOwnProperty.call(account, "authType")) {
          normalizedAccount = { authType: "password", ...normalizedAccount };
          changed = true;
          accountsChanged = true;
        }
        if (!Object.prototype.hasOwnProperty.call(account, "group")) {
          normalizedAccount = { group: "", ...normalizedAccount };
          changed = true;
          accountsChanged = true;
        } else if (typeof account.group === "string") {
          const group = account.group.trim() === "未分组" ? "" : account.group.trim();
          if (account.group !== group) {
            normalizedAccount = { ...normalizedAccount, group };
            changed = true;
            accountsChanged = true;
          }
        }
        return normalizedAccount;
      });
      if (accountsChanged) {
        sites[origin] = { ...sites[origin], accounts };
      }
    }
  }
  return changed ? { ...data, sites } : data;
}

export function validateAccountData(data) {
  assertNoDangerousKeys(data);

  if (!isPlainObject(data)) {
    throw new Error("根对象：必须是普通对象");
  }
  const rootKeys = Object.keys(data);
  if (rootKeys.length !== 2 || !rootKeys.includes("version") || !rootKeys.includes("sites")) {
    throw new Error("根对象：只允许 version 和 sites 字段");
  }
  if (data.version !== 1) {
    throw new Error("version：必须等于 1");
  }
  if (!isPlainObject(data.sites)) {
    throw new Error("sites：必须是普通对象");
  }

  for (const [origin, site] of Object.entries(data.sites)) {
    validateOrigin(origin, `sites[${JSON.stringify(origin)}]`);
    const sitePath = `sites[${JSON.stringify(origin)}]`;
    if (!isPlainObject(site)) {
      throw new Error(`${sitePath}：必须是普通对象`);
    }
    for (const key of Object.keys(site)) {
      if (!SITE_KEYS.has(key)) {
        throw new Error(`${sitePath}.${key}：不支持此字段`);
      }
    }
    if (typeof site.name !== "string") {
      throw new Error(`${sitePath}.name：必须是字符串`);
    }
    if (typeof site.url !== "string") {
      throw new Error(`${sitePath}.url：必须是字符串`);
    }
    if (site.url) {
      let pageUrl;
      try {
        pageUrl = new URL(site.url);
      } catch {
        throw new Error(`${sitePath}.url：不是合法 URL`);
      }
      if ((pageUrl.protocol !== "http:" && pageUrl.protocol !== "https:") || pageUrl.origin !== origin) {
        throw new Error(`${sitePath}.url：必须是当前 origin 下的 HTTP 或 HTTPS 地址`);
      }
      if (pageUrl.search || pageUrl.hash.includes("?")) {
        throw new Error(`${sitePath}.url：不能包含查询参数`);
      }
    }
    if (!Array.isArray(site.accounts)) {
      throw new Error(`${sitePath}.accounts：必须是数组`);
    }
    if (site.accounts.length === 0) {
      throw new Error(`${sitePath}.accounts：账号数组不能为空`);
    }

    const identities = new Set();
    site.accounts.forEach((account, index) => {
      const path = `${sitePath}.accounts[${index}]`;
      validateAccount(account, path);
      const identity = account.authType === "token" ? `token:${account.token}` : `password:${account.username}`;
      if (identities.has(identity)) {
        throw new Error(`${path}：同一 origin 下不能重复相同认证信息`);
      }
      identities.add(identity);
    });
  }

  return data;
}

export function parseAndValidateImport(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    const position = detail.match(/position\s+(\d+)/i);
    const lineColumn = detail.match(/line\s+(\d+)\s+column\s+(\d+)/i);
    if (position) {
      throw new Error(`JSON 语法错误，位置 ${position[1]}`);
    }
    if (lineColumn) {
      throw new Error(`JSON 语法错误，第 ${lineColumn[1]} 行第 ${lineColumn[2]} 列`);
    }
    throw new Error("JSON 语法错误，请检查文件格式");
  }
  const normalized = normalizeAccountDataShape(parsed);
  return validateAccountData(normalized);
}
