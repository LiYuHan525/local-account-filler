import { normalizeAccountDataShape, validateAccountData } from "./validator.js";

const CONFIG_KEY = "webdavConfig";
const DEVICE_KEY = "webdavDeviceKey";
const VAULT_FORMAT = "local-account-filler-vault";
const VAULT_VERSION = 1;
const PBKDF2_ITERATIONS = 600000;
const MAX_VAULT_BYTES = 20 * 1024 * 1024;
const DEFAULT_VAULT_FILENAME = "local-account-filler.vault";
const AAD = new TextEncoder().encode(`${VAULT_FORMAT}:${VAULT_VERSION}`);
const LOCAL_SECRET_AAD = new TextEncoder().encode("local-account-filler-webdav-secrets:1");

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(value, field) {
  if (typeof value !== "string" || !value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error(`${field} 格式无效`);
  }
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    throw new Error(`${field} 格式无效`);
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertExactKeys(value, expected, field) {
  if (!isPlainObject(value)) throw new Error(`${field} 格式无效`);
  const keys = Object.keys(value);
  if (keys.length !== expected.length || keys.some((key) => !expected.includes(key))) {
    throw new Error(`${field} 包含不支持的字段`);
  }
}

function parseVault(text) {
  if (typeof text !== "string" || !text || text.length > MAX_VAULT_BYTES) {
    throw new Error("远程保险库文件为空或过大");
  }
  let vault;
  try {
    vault = JSON.parse(text);
  } catch {
    throw new Error("远程文件不是有效的加密保险库");
  }
  assertExactKeys(vault, ["format", "version", "kdf", "cipher", "ciphertext"], "保险库");
  assertExactKeys(vault.kdf, ["name", "hash", "iterations", "salt"], "保险库 kdf");
  assertExactKeys(vault.cipher, ["name", "iv"], "保险库 cipher");
  if (vault.format !== VAULT_FORMAT || vault.version !== VAULT_VERSION) {
    throw new Error("不支持此保险库版本");
  }
  if (
    vault.kdf.name !== "PBKDF2" ||
    vault.kdf.hash !== "SHA-256" ||
    !Number.isSafeInteger(vault.kdf.iterations) ||
    vault.kdf.iterations < 100000 ||
    vault.kdf.iterations > 2000000
  ) {
    throw new Error("保险库密钥派生参数无效");
  }
  if (vault.cipher.name !== "AES-GCM") {
    throw new Error("保险库加密算法无效");
  }
  const salt = base64ToBytes(vault.kdf.salt, "保险库 salt");
  const iv = base64ToBytes(vault.cipher.iv, "保险库 iv");
  const ciphertext = base64ToBytes(vault.ciphertext, "保险库 ciphertext");
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 17) {
    throw new Error("保险库加密参数长度无效");
  }
  return { vault, salt, iv, ciphertext };
}

async function deriveKey(masterPassword, salt, iterations) {
  if (typeof masterPassword !== "string" || masterPassword.length < 8) {
    throw new Error("保险库主密码至少需要 8 个字符");
  }
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(masterPassword),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptAccountData(data, masterPassword) {
  validateAccountData(data);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(masterPassword, salt, PBKDF2_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 },
    key,
    plaintext
  ));
  return JSON.stringify({
    format: VAULT_FORMAT,
    version: VAULT_VERSION,
    kdf: {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt)
    },
    cipher: {
      name: "AES-GCM",
      iv: bytesToBase64(iv)
    },
    ciphertext: bytesToBase64(ciphertext)
  }, null, 2);
}

export async function decryptAccountData(text, masterPassword) {
  const { vault, salt, iv, ciphertext } = parseVault(text);
  const key = await deriveKey(masterPassword, salt, vault.kdf.iterations);
  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: AAD, tagLength: 128 },
      key,
      ciphertext
    );
  } catch {
    throw new Error("主密码错误或远程保险库已损坏");
  }
  let data;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
  } catch {
    throw new Error("远程保险库中的账号数据无效");
  }
  const normalized = normalizeAccountDataShape(data);
  validateAccountData(normalized);
  return normalized;
}

export function validateWebDavUrl(value) {
  const text = typeof value === "string" ? value.trim() : "";
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error("WebDAV 文件地址格式无效");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("WebDAV 文件地址必须使用 HTTP 或 HTTPS");
  }
  if (url.username || url.password || url.hash || url.search) {
    throw new Error("WebDAV 文件地址不能包含凭据、查询参数或片段");
  }
  if (!url.pathname.toLowerCase().endsWith(".vault")) {
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/${DEFAULT_VAULT_FILENAME}`;
  }
  return url.href;
}

export function webDavPermissionOrigin(urlText) {
  const url = new URL(validateWebDavUrl(urlText));
  return `${url.origin}/*`;
}

async function loadDeviceSecretKey(createIfMissing = false) {
  const stored = await chrome.storage.local.get(DEVICE_KEY);
  if (typeof stored[DEVICE_KEY] === "string") {
    try {
      const raw = base64ToBytes(stored[DEVICE_KEY], "本机同步密钥");
      if (raw.length === 32) {
        return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
      }
    } catch {
      // 损坏的本机密钥会在下次成功同步时重新生成。
    }
  }
  if (!createIfMissing) return null;
  const raw = crypto.getRandomValues(new Uint8Array(32));
  await chrome.storage.local.set({ [DEVICE_KEY]: bytesToBase64(raw) });
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptLocalSecrets(password, masterPassword) {
  const key = await loadDeviceSecretKey(true);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify({ password, masterPassword }));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: LOCAL_SECRET_AAD, tagLength: 128 },
    key,
    plaintext
  ));
  return {
    version: 1,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(ciphertext)
  };
}

async function decryptLocalSecrets(encrypted) {
  if (!isPlainObject(encrypted) || encrypted.version !== 1) return null;
  const key = await loadDeviceSecretKey();
  if (!key) return null;
  try {
    const iv = base64ToBytes(encrypted.iv, "本机同步凭据 iv");
    const ciphertext = base64ToBytes(encrypted.ciphertext, "本机同步凭据密文");
    if (iv.length !== 12 || ciphertext.length < 17) return null;
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: LOCAL_SECRET_AAD, tagLength: 128 },
      key,
      ciphertext
    );
    const secrets = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
    if (
      !isPlainObject(secrets) ||
      typeof secrets.password !== "string" ||
      typeof secrets.masterPassword !== "string"
    ) {
      return null;
    }
    return secrets;
  } catch {
    return null;
  }
}

export async function loadWebDavConfig() {
  const stored = await chrome.storage.local.get(CONFIG_KEY);
  const config = stored[CONFIG_KEY];
  if (!isPlainObject(config)) {
    return {
      url: "",
      username: "",
      password: "",
      masterPassword: "",
      etag: "",
      lastSyncedAt: 0,
      insecureHttpConfirmed: false
    };
  }
  const secrets = await decryptLocalSecrets(config.encryptedSecrets);
  return {
    url: typeof config.url === "string" ? config.url : "",
    username: typeof config.username === "string" ? config.username : "",
    password: secrets?.password || "",
    masterPassword: secrets?.masterPassword || "",
    etag: typeof config.etag === "string" ? config.etag : "",
    lastSyncedAt: Number.isSafeInteger(config.lastSyncedAt) && config.lastSyncedAt >= 0 ? config.lastSyncedAt : 0,
    insecureHttpConfirmed: (
      config.insecureHttpConfirmed === true ||
      (config.insecureHttpConfirmed === undefined && isPlainObject(config.encryptedSecrets))
    )
  };
}

export async function saveWebDavConfig(config) {
  const url = validateWebDavUrl(config.url);
  if (typeof config.username !== "string") throw new Error("WebDAV 用户名格式无效");
  if (typeof config.password !== "string" || !config.password) throw new Error("WebDAV 密码不能为空");
  if (typeof config.masterPassword !== "string" || config.masterPassword.length < 8) {
    throw new Error("保险库主密码至少需要 8 个字符");
  }
  const cleaned = {
    url,
    username: config.username,
    etag: typeof config.etag === "string" ? config.etag : "",
    lastSyncedAt: Number.isSafeInteger(config.lastSyncedAt) && config.lastSyncedAt >= 0 ? config.lastSyncedAt : 0,
    insecureHttpConfirmed: config.insecureHttpConfirmed === true,
    encryptedSecrets: await encryptLocalSecrets(config.password, config.masterPassword)
  };
  await chrome.storage.local.set({ [CONFIG_KEY]: cleaned });
  return {
    url: cleaned.url,
    username: cleaned.username,
    password: config.password,
    masterPassword: config.masterPassword,
    etag: cleaned.etag,
    lastSyncedAt: cleaned.lastSyncedAt,
    insecureHttpConfirmed: cleaned.insecureHttpConfirmed
  };
}

function basicAuthorization(username, password) {
  if (typeof username !== "string" || !username) throw new Error("WebDAV 用户名不能为空");
  if (username.includes(":")) throw new Error("WebDAV 用户名不能包含冒号");
  if (typeof password !== "string" || !password) throw new Error("WebDAV 密码不能为空");
  return `Basic ${bytesToBase64(new TextEncoder().encode(`${username}:${password}`))}`;
}

async function webDavFetch(url, options) {
  try {
    return await fetch(url, options);
  } catch {
    throw new Error("无法连接 WebDAV 服务器");
  }
}

function responseError(response) {
  if (response.status === 401 || response.status === 403) {
    return new Error("WebDAV 认证失败，请检查用户名和密码");
  }
  if (response.status === 412) {
    return new Error("远程保险库已被其他设备修改，请先下载后再上传");
  }
  return new Error(`WebDAV 请求失败（HTTP ${response.status}）`);
}

function strongEtag(response) {
  const etag = response.headers.get("etag") || "";
  return /^W\//i.test(etag) ? "" : etag;
}

export async function readWebDavVault({ url, username, password }) {
  const target = validateWebDavUrl(url);
  const response = await webDavFetch(target, {
    method: "GET",
    headers: {
      Authorization: basicAuthorization(username, password),
      Accept: "application/json",
      "Cache-Control": "no-store"
    },
    cache: "no-store",
    credentials: "omit",
    redirect: "error"
  });
  if (response.status === 404) {
    return { exists: false, etag: "", text: "" };
  }
  if (!response.ok) throw responseError(response);
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_VAULT_BYTES) throw new Error("远程保险库文件过大");
  const text = await response.text();
  if (text.length > MAX_VAULT_BYTES) throw new Error("远程保险库文件过大");
  return {
    exists: true,
    etag: strongEtag(response),
    text
  };
}

export async function writeWebDavVault({ url, username, password, text, etag, createOnly = false }) {
  const target = validateWebDavUrl(url);
  if (typeof text !== "string" || !text) throw new Error("待上传的保险库为空");
  const headers = {
    Authorization: basicAuthorization(username, password),
    "Content-Type": "application/json;charset=utf-8",
    "Cache-Control": "no-store"
  };
  if (etag) headers["If-Match"] = etag;
  else if (createOnly) headers["If-None-Match"] = "*";
  const response = await webDavFetch(target, {
    method: "PUT",
    headers,
    body: text,
    cache: "no-store",
    credentials: "omit",
    redirect: "error"
  });
  if (!response.ok) throw responseError(response);
  return { etag: strongEtag(response) };
}
