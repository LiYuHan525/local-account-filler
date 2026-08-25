import {
  AccountConflictError,
  addAccount,
  clearAccountData,
  createAccountGroup,
  deleteAccountGroup,
  deleteAccount,
  getStatistics,
  loadAccountGroups,
  loadAccountData,
  moveSiteGroup,
  renameAccountGroup,
  saveAccountData,
  sortAccountsByLastFilled,
  updateAccount
} from "./shared/storage.js";
import { showChoice, showConfirm } from "./shared/dialog.js";
import {
  defaultGroupForAccounts,
  groupLabel,
  mergeAccountDataUnion
} from "./shared/grouping.js";
import { parseAndValidateImport } from "./shared/validator.js";
import {
  decryptAccountData,
  encryptAccountData,
  loadWebDavConfig,
  readWebDavVault,
  saveWebDavConfig,
  validateWebDavUrl,
  webDavPermissionOrigin,
  writeWebDavVault
} from "./shared/webdav.js";
import {
  accountDisplayName,
  clearElement,
  errorMessage,
  formatDate,
  normalizeOriginInput,
  normalizeSiteUrlInput,
  setStatus
} from "./shared/utils.js";

const elements = {
  siteCount: document.querySelector("#site-count"),
  accountCount: document.querySelector("#account-count"),
  search: document.querySelector("#search"),
  add: document.querySelector("#add-account"),
  importButton: document.querySelector("#import-json"),
  exportButton: document.querySelector("#export-json"),
  clear: document.querySelector("#clear-all"),
  fileInput: document.querySelector("#file-input"),
  quickWebDavSync: document.querySelector("#quick-webdav-sync"),
  openWebDav: document.querySelector("#open-webdav"),
  webdavOverlay: document.querySelector("#webdav-overlay"),
  closeWebDav: document.querySelector("#close-webdav"),
  webdavLastSync: document.querySelector("#webdav-last-sync"),
  webdavLastSyncSummary: document.querySelector("#webdav-last-sync-summary"),
  webdavUrl: document.querySelector("#webdav-url"),
  webdavUsername: document.querySelector("#webdav-username"),
  webdavPassword: document.querySelector("#webdav-password"),
  webdavMasterPassword: document.querySelector("#webdav-master-password"),
  webdavSaveConfig: document.querySelector("#webdav-save-config"),
  webdavMerge: document.querySelector("#webdav-merge"),
  webdavUpload: document.querySelector("#webdav-upload"),
  webdavDownload: document.querySelector("#webdav-download"),
  webdavSecretToggles: document.querySelectorAll("[data-toggle-secret]"),
  status: document.querySelector("#status"),
  groupSwitcher: document.querySelector("#account-group-switcher"),
  addGroup: document.querySelector("#add-group"),
  editGroup: document.querySelector("#edit-group"),
  groups: document.querySelector("#account-groups"),
  empty: document.querySelector("#empty-state"),
  emptyTitle: document.querySelector("#empty-title"),
  emptyDescription: document.querySelector("#empty-description"),
  overlay: document.querySelector("#form-overlay"),
  formTitle: document.querySelector("#form-title"),
  form: document.querySelector("#account-form"),
  formOrigin: document.querySelector("#form-origin"),
  formSiteName: document.querySelector("#form-site-name"),
  formSiteUrl: document.querySelector("#form-site-url"),
  formName: document.querySelector("#form-name"),
  formGroup: document.querySelector("#form-group"),
  formAuthType: document.querySelector("#form-auth-type"),
  authTypeButtons: document.querySelectorAll("[data-auth-type]"),
  formUsername: document.querySelector("#form-username"),
  formPassword: document.querySelector("#form-password"),
  formToken: document.querySelector("#form-token"),
  togglePassword: document.querySelector("#toggle-password"),
  toggleToken: document.querySelector("#toggle-token"),
  usernameField: document.querySelector("#username-field"),
  passwordField: document.querySelector("#password-field"),
  tokenField: document.querySelector("#token-field"),
  cancel: document.querySelector("#cancel-form"),
  groupOverlay: document.querySelector("#group-form-overlay"),
  groupFormTitle: document.querySelector("#group-form-title"),
  groupForm: document.querySelector("#group-form"),
  groupName: document.querySelector("#group-name"),
  cancelGroupForm: document.querySelector("#cancel-group-form"),
  deleteGroup: document.querySelector("#delete-group")
};

let currentData = { version: 1, sites: {} };
let availableGroups = [""];
let selectedAccountGroup = null;
let editing = null;
let groupTouched = false;
let editingGroup = "";
const collapsedOrigins = new Set();

function formatSyncTime(timestamp) {
  if (!timestamp) return "尚未同步";
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (elapsedSeconds < 60) return "刚刚";
  const elapsedMinutes = Math.floor(elapsedSeconds / 60);
  if (elapsedMinutes < 60) return `${elapsedMinutes} 分钟之前`;
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return `${elapsedHours} 小时之前`;
  return `${Math.floor(elapsedHours / 24)} 天之前`;
}

function readableWebDavUrl(url) {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

function renderLastSyncTime(timestamp) {
  const text = formatSyncTime(timestamp);
  const exactTime = timestamp
    ? `上次同步：${new Date(timestamp).toLocaleString("zh-CN", { hour12: false })}`
    : "";
  elements.webdavLastSync.textContent = text;
  elements.webdavLastSyncSummary.textContent = text;
  elements.webdavLastSync.title = exactTime;
  elements.webdavLastSyncSummary.title = exactTime;
}

function renderWebDavConfig(config) {
  elements.webdavUrl.value = readableWebDavUrl(config.url);
  elements.webdavUsername.value = config.username;
  elements.webdavPassword.value = config.password || "";
  elements.webdavMasterPassword.value = config.masterPassword || "";
  renderLastSyncTime(config.lastSyncedAt);
}

async function openWebDavDialog() {
  try {
    renderWebDavConfig(await loadWebDavConfig());
    elements.webdavOverlay.hidden = false;
    elements.webdavUrl.focus();
  } catch (error) {
    setStatus(elements.status, `读取同步配置失败：${errorMessage(error)}`, "error");
  }
}

function closeWebDavDialog() {
  elements.webdavPassword.value = "";
  elements.webdavMasterPassword.value = "";
  elements.webdavSecretToggles.forEach((button) => {
    const input = document.querySelector(`#${button.dataset.toggleSecret}`);
    input.type = "password";
    button.textContent = "显示";
  });
  elements.webdavOverlay.hidden = true;
}

function renderGroupControls() {
  const formSelection = elements.formGroup.value;
  clearElement(elements.formGroup);
  clearElement(elements.groupSwitcher);

  for (const group of availableGroups) {
    const formOption = document.createElement("option");
    formOption.value = group;
    formOption.textContent = groupLabel(group);
    elements.formGroup.append(formOption);
  }

  const hasUngroupedAccounts = Object.values(currentData.sites)
    .some((site) => site.accounts.some((account) => !account.group));
  const switchGroups = [
    null,
    ...availableGroups.filter(Boolean),
    ...(hasUngroupedAccounts ? [""] : [])
  ];
  if (selectedAccountGroup !== null && !switchGroups.includes(selectedAccountGroup)) {
    selectedAccountGroup = null;
  }
  for (const group of switchGroups) {
    const switchButton = document.createElement("button");
    switchButton.type = "button";
    switchButton.textContent = group === null ? "全部" : groupLabel(group);
    switchButton.setAttribute("aria-pressed", String(group === selectedAccountGroup));
    switchButton.addEventListener("click", () => {
      selectedAccountGroup = group;
      renderGroupControls();
      render();
    });
    elements.groupSwitcher.append(switchButton);
  }
  if (availableGroups.includes(formSelection)) elements.formGroup.value = formSelection;
  elements.editGroup.disabled = !selectedAccountGroup;
}

function webDavConnection() {
  const url = validateWebDavUrl(elements.webdavUrl.value);
  const username = elements.webdavUsername.value;
  const password = elements.webdavPassword.value;
  const masterPassword = elements.webdavMasterPassword.value;
  if (!username) throw new Error("WebDAV 用户名不能为空");
  if (!password) throw new Error("WebDAV 密码不能为空");
  if (masterPassword.length < 8) throw new Error("保险库主密码至少需要 8 个字符");
  return { url, username, password, masterPassword };
}

async function requestWebDavAccess(url) {
  const granted = await chrome.permissions.request({
    origins: [webDavPermissionOrigin(url)]
  });
  if (!granted) throw new Error("未授予 WebDAV 服务器访问权限");
}

async function confirmInsecureWebDav(connection) {
  if (new URL(connection.url).protocol === "https:") return true;
  const stored = await loadWebDavConfig();
  if (
    stored.url === connection.url &&
    stored.username === connection.username &&
    stored.insecureHttpConfirmed
  ) {
    return true;
  }
  return showConfirm({
    title: "WebDAV 使用 HTTP",
    message: "虽然账号保险库会加密，但 WebDAV 用户名和密码可能在传输中被窃听。确定继续吗？",
    confirmText: "仍然继续",
    danger: true
  });
}

function setWebDavBusy(busy) {
  elements.quickWebDavSync.disabled = busy;
  elements.openWebDav.disabled = busy;
  elements.webdavSaveConfig.disabled = busy;
  elements.webdavMerge.disabled = busy;
  elements.webdavUpload.disabled = busy;
  elements.webdavDownload.disabled = busy;
}

async function saveCompletedWebDavConfig(connection, etag) {
  const previous = await loadWebDavConfig();
  const config = await saveWebDavConfig({
    url: connection.url,
    username: connection.username,
    password: connection.password,
    masterPassword: connection.masterPassword,
    etag,
    lastSyncedAt: Date.now(),
    insecureHttpConfirmed: new URL(connection.url).protocol === "http:"
  });
  if (previous.url) {
    const previousOrigin = webDavPermissionOrigin(previous.url);
    const currentOrigin = webDavPermissionOrigin(connection.url);
    if (previousOrigin !== currentOrigin) {
      try {
        await chrome.permissions.remove({ origins: [previousOrigin] });
      } catch {
        // 同步已经成功，旧权限清理失败不应把成功状态改成失败。
      }
    }
  }
  renderWebDavConfig(config);
}

async function saveWebDavSettings() {
  setWebDavBusy(true);
  try {
    const connection = webDavConnection();
    const previous = await loadWebDavConfig();
    const sameTarget = previous.url === connection.url && previous.username === connection.username;
    if (!await confirmInsecureWebDav(connection)) return;
    const config = await saveWebDavConfig({
      ...connection,
      etag: sameTarget ? previous.etag : "",
      lastSyncedAt: sameTarget ? previous.lastSyncedAt : 0,
      insecureHttpConfirmed: new URL(connection.url).protocol === "http:"
    });
    if (previous.url) {
      const previousOrigin = webDavPermissionOrigin(previous.url);
      const currentOrigin = webDavPermissionOrigin(connection.url);
      if (previousOrigin !== currentOrigin) {
        try {
          await chrome.permissions.remove({ origins: [previousOrigin] });
        } catch {
          // 设置已经保存，旧权限清理失败不应影响保存结果。
        }
      }
    }
    renderWebDavConfig(config);
    setStatus(elements.status, "WebDAV 设置已加密保存到本机", "success");
  } catch (error) {
    setStatus(elements.status, `保存同步设置失败：${errorMessage(error)}`, "error");
  } finally {
    setWebDavBusy(false);
  }
}

async function uploadWebDav() {
  setWebDavBusy(true);
  try {
    const connection = webDavConnection();
    await requestWebDavAccess(connection.url);
    if (!await confirmInsecureWebDav(connection)) return;

    const remote = await readWebDavVault(connection);
    const latest = await loadAccountData();
    const statistics = getStatistics(latest);
    const approved = await showConfirm({
      title: "本地覆盖远程",
      message: `本地共有 ${statistics.siteCount} 个网站、${statistics.accountCount} 个账号。\n\n此操作会用全部本地数据替换远程保险库，不会合并远程独有账号。是否继续？`,
      confirmText: "覆盖远程",
      danger: true
    });
    if (!approved) return;

    const text = await encryptAccountData(latest, connection.masterPassword);
    const written = await writeWebDavVault({
      ...connection,
      text,
      etag: remote.exists ? remote.etag : "",
      createOnly: !remote.exists
    });
    await saveCompletedWebDavConfig(connection, written.etag);
    setStatus(elements.status, "本地数据已覆盖远程保险库", "success");
  } catch (error) {
    setStatus(elements.status, `覆盖远程失败：${errorMessage(error)}`, "error");
  } finally {
    setWebDavBusy(false);
  }
}

class SyncCancelledError extends Error {}

function syncConflictMessage({ origin, local, remote, fields }) {
  const accountName = local.name || remote.name || (
    local.authType === "token" ? "Token 登录" : local.username
  );
  const labels = {
    name: "账号名称",
    group: "分组",
    password: "密码（内容已隐藏）"
  };
  return `网站：${origin}\n账号：${accountName}\n冲突字段：${fields.map((field) => labels[field]).join("、")}\n\n请选择本次同步使用哪一侧的数据。`;
}

async function mergeWebDav() {
  setWebDavBusy(true);
  try {
    const connection = webDavConnection();
    await requestWebDavAccess(connection.url);
    if (!await confirmInsecureWebDav(connection)) return;

    const local = await loadAccountData();
    const remoteVault = await readWebDavVault(connection);
    const remote = remoteVault.exists
      ? await decryptAccountData(remoteVault.text, connection.masterPassword)
      : { version: 1, sites: {} };
    let conflictCount = 0;
    const merged = await mergeAccountDataUnion(local, remote, async (conflict) => {
      conflictCount += 1;
      const choice = await showChoice({
        title: `处理同步冲突 ${conflictCount}`,
        message: syncConflictMessage(conflict)
      });
      if (!choice) throw new SyncCancelledError("同步已取消");
      return choice;
    });
    const text = await encryptAccountData(merged, connection.masterPassword);
    const written = await writeWebDavVault({
      ...connection,
      text,
      etag: remoteVault.exists ? remoteVault.etag : "",
      createOnly: !remoteVault.exists
    });
    await saveAccountData(merged);
    await saveCompletedWebDavConfig(connection, written.etag);
    await refresh();
    setStatus(elements.status, "本地与远程数据已合并同步", "success");
  } catch (error) {
    if (error instanceof SyncCancelledError) {
      setStatus(elements.status, "已取消合并同步，数据未写入", "info");
    } else {
      setStatus(elements.status, `合并同步失败：${errorMessage(error)}`, "error");
    }
  } finally {
    setWebDavBusy(false);
  }
}

async function quickMergeWebDav() {
  setWebDavBusy(true);
  try {
    const config = await loadWebDavConfig();
    const configured = (
      config.url &&
      config.username &&
      config.password &&
      config.masterPassword.length >= 8
    );
    if (!configured) {
      setStatus(elements.status, "请先点击“设置”完成 WebDAV 配置", "info");
      return;
    }
    renderWebDavConfig(config);
    await mergeWebDav();
  } catch (error) {
    setStatus(elements.status, `读取同步配置失败：${errorMessage(error)}`, "error");
  } finally {
    closeWebDavDialog();
    setWebDavBusy(false);
  }
}

async function downloadWebDav() {
  setWebDavBusy(true);
  try {
    const connection = webDavConnection();
    await requestWebDavAccess(connection.url);
    if (!await confirmInsecureWebDav(connection)) return;

    const remote = await readWebDavVault(connection);
    if (!remote.exists) throw new Error("远程保险库不存在，请先上传本地数据");
    const remoteData = await decryptAccountData(remote.text, connection.masterPassword);
    const statistics = getStatistics(remoteData);
    const approved = await showConfirm({
      title: "远程覆盖本地",
      message: `远程共有 ${statistics.siteCount} 个网站、${statistics.accountCount} 个账号。\n\n此操作会用全部远程数据替换本地数据，不会保留本地独有账号。是否继续？`,
      confirmText: "覆盖本地",
      danger: true
    });
    if (!approved) return;

    await saveAccountData(remoteData);
    await saveCompletedWebDavConfig(connection, remote.etag);
    await refresh();
    setStatus(elements.status, "远程数据已覆盖本地账号", "success");
  } catch (error) {
    setStatus(elements.status, `覆盖本地失败：${errorMessage(error)}`, "error");
  } finally {
    setWebDavBusy(false);
  }
}

function createButton(text, className, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}

function createLinkIcon() {
  const namespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(namespace, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", "currentColor");
  icon.setAttribute("stroke-width", "2");
  icon.setAttribute("stroke-linecap", "round");
  icon.setAttribute("stroke-linejoin", "round");
  for (const pathData of [
    "M9 17H7A5 5 0 0 1 7 7h2",
    "M15 7h2a5 5 0 1 1 0 10h-2",
    "M8 12h8"
  ]) {
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", pathData);
    icon.append(path);
  }
  return icon;
}

function openGroupForm(group = "") {
  editingGroup = group;
  elements.groupFormTitle.textContent = group ? "编辑分组" : "添加分组";
  elements.groupName.setCustomValidity("");
  elements.groupName.value = group;
  elements.deleteGroup.hidden = !group;
  elements.groupOverlay.hidden = false;
  elements.groupName.focus();
}

function closeGroupForm() {
  editingGroup = "";
  elements.groupForm.reset();
  elements.deleteGroup.hidden = true;
  elements.groupOverlay.hidden = true;
}

async function saveGroupForm(event) {
  event.preventDefault();
  const submit = elements.groupForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const wasEditing = Boolean(editingGroup);
    const group = wasEditing
      ? await renameAccountGroup(editingGroup, elements.groupName.value)
      : await createAccountGroup(elements.groupName.value);
    selectedAccountGroup = group;
    closeGroupForm();
    await refresh();
    setStatus(elements.status, wasEditing ? "分组已更新" : "分组已添加", "success");
  } catch (error) {
    elements.groupName.setCustomValidity(errorMessage(error));
    elements.groupName.reportValidity();
  } finally {
    submit.disabled = false;
  }
}

async function deleteCurrentGroup() {
  if (!editingGroup) return;
  const group = editingGroup;
  const accountCount = Object.values(currentData.sites)
    .reduce((sum, site) => sum + site.accounts.filter((account) => account.group === group).length, 0);
  const approved = await showConfirm({
    title: "删除分组",
    message: `确定删除“${group}”吗？其中的 ${accountCount} 个账号会移动到“未分组”，账号数据不会删除。`,
    confirmText: "删除分组",
    danger: true
  });
  if (!approved) return;
  try {
    await deleteAccountGroup(group);
    selectedAccountGroup = "";
    closeGroupForm();
    await refresh();
    setStatus(elements.status, "分组已删除，账号已移入未分组", "success");
  } catch (error) {
    setStatus(elements.status, errorMessage(error), "error");
  }
}

function accountIdentity(account) {
  return account.authType === "token" ? `token:${account.token}` : `password:${account.username}`;
}

function setAuthType(authType) {
  const isToken = authType === "token";
  elements.formAuthType.value = isToken ? "token" : "password";
  elements.authTypeButtons.forEach((button) => {
    const active = button.dataset.authType === elements.formAuthType.value;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  elements.usernameField.hidden = isToken;
  elements.passwordField.hidden = isToken;
  elements.tokenField.hidden = !isToken;
  elements.formUsername.required = !isToken;
  elements.formPassword.required = !isToken;
  elements.formToken.required = isToken;
  elements.togglePassword.hidden = isToken;
  elements.toggleToken.hidden = !isToken;
  elements.formName.placeholder = isToken ? "可留空，将显示 Token" : "可留空，将显示用户名";
}

function resetSecretVisibility() {
  elements.formPassword.type = "password";
  elements.formToken.type = "password";
  elements.togglePassword.textContent = "显示";
  elements.toggleToken.textContent = "显示";
}

function openForm(origin = "", siteName = "", siteUrl = "", account = null) {
  editing = account ? { origin, identity: accountIdentity(account) } : null;
  groupTouched = false;
  elements.formTitle.textContent = account ? "编辑账号" : "添加账号";
  elements.formOrigin.value = origin;
  elements.formSiteName.value = siteName;
  elements.formSiteUrl.value = siteUrl;
  elements.formName.value = account?.name || "";
  elements.formGroup.value = account?.group ?? (
    origin ? defaultGroupForAccounts(currentData.sites[origin]?.accounts || []) : (selectedAccountGroup || "")
  );
  setAuthType(account?.authType || "password");
  elements.formUsername.value = account?.username || "";
  elements.formPassword.value = account?.password || "";
  elements.formToken.value = account?.token || "";
  resetSecretVisibility();
  elements.overlay.hidden = false;
  elements.formOrigin.focus();
}

function closeForm() {
  editing = null;
  elements.form.reset();
  resetSecretVisibility();
  elements.togglePassword.hidden = true;
  elements.toggleToken.hidden = true;
  elements.overlay.hidden = true;
}

async function handleDelete(origin, account) {
  const label = accountDisplayName(account);
  const approved = await showConfirm({
    title: "删除账号",
    message: account.authType === "token" ? `确定删除“${label}”吗？此操作无法撤销。` : `确定删除“${label}”（${account.username}）吗？此操作无法撤销。`,
    confirmText: "删除",
    danger: true
  });
  if (!approved) {
    return;
  }
  try {
    await deleteAccount(origin, accountIdentity(account));
    await refresh();
    setStatus(elements.status, "账号已删除", "success");
  } catch (error) {
    setStatus(elements.status, errorMessage(error), "error");
  }
}

async function handleMoveSiteGroup(origin, site, fromGroup, toGroup, accountCount, select) {
  if (fromGroup === toGroup) return;
  const approved = await showConfirm({
    title: "修改网站分组",
    message: `将“${site.name || origin}”在“${groupLabel(fromGroup)}”中的 ${accountCount} 个账号移动到“${groupLabel(toGroup)}”，是否继续？`,
    confirmText: "移动分组"
  });
  if (!approved) {
    select.value = fromGroup;
    return;
  }
  try {
    await moveSiteGroup(origin, fromGroup, toGroup);
    selectedAccountGroup = toGroup;
    await refresh();
    setStatus(elements.status, "网站账号已移动到新分组", "success");
  } catch (error) {
    select.value = fromGroup;
    setStatus(elements.status, errorMessage(error), "error");
  }
}

async function writePlaintextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // 继续使用兼容的用户手势复制方式。
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) {
    throw new Error("剪贴板不可用");
  }
}

async function copyAccountInfo(account) {
  const text = account.authType === "token"
    ? `账号名称：${account.name}\nToken：${account.token}`
    : `账号名称：${account.name}\n用户名：${account.username}\n密码：${account.password}`;
  try {
    await writePlaintextToClipboard(text);
    setStatus(elements.status, "账号信息已复制到剪贴板（含明文密码）", "success");
  } catch {
    setStatus(elements.status, "复制失败，请手动复制账号信息", "error");
  }
}

function createAccountRow(origin, siteName, siteUrl, account) {
  const row = document.createElement("div");
  row.className = "account-row";

  const name = document.createElement("p");
  name.className = "account-name";
  name.textContent = accountDisplayName(account);
  const username = document.createElement("p");
  username.className = "account-username";
  const identity = account.authType === "token" ? "Token 登录" : account.username;
  username.textContent = selectedAccountGroup === null ? `${groupLabel(account.group)} · ${identity}` : identity;
  const actions = document.createElement("div");
  actions.className = "row-actions";
  actions.append(
    createButton("复制", "ghost copy-account", () => copyAccountInfo(account)),
    createButton("编辑", "secondary", () => openForm(origin, siteName, siteUrl, account)),
    createButton("删除", "danger", () => handleDelete(origin, account))
  );
  row.append(name, username, actions);
  return row;
}

function render() {
  clearElement(elements.groups);
  const statistics = getStatistics(currentData);
  elements.siteCount.textContent = String(statistics.siteCount);
  elements.accountCount.textContent = String(statistics.accountCount);

  const query = elements.search.value.trim().toLocaleLowerCase();
  let visibleSiteCount = 0;
  for (const [origin, site] of Object.entries(currentData.sites).sort(([a], [b]) => a.localeCompare(b))) {
    const siteMatches = (
      origin.toLocaleLowerCase().includes(query) ||
      site.name.toLocaleLowerCase().includes(query) ||
      site.url.toLocaleLowerCase().includes(query)
    );
    const groupAccounts = sortAccountsByLastFilled(site.accounts)
      .filter((account) => selectedAccountGroup === null || account.group === selectedAccountGroup);
    const visibleAccounts = groupAccounts.filter((account) => {
      if (!query || siteMatches) return true;
      return account.name.toLocaleLowerCase().includes(query) || (account.username || "").toLocaleLowerCase().includes(query);
    });
    if (visibleAccounts.length === 0) continue;

    visibleSiteCount += 1;
    const siteGroup = document.createElement("section");
    siteGroup.className = "site-group";
    const heading = document.createElement("div");
    heading.className = "site-heading";
    const headingText = document.createElement("div");
    headingText.className = "site-heading-text";
    const siteName = document.createElement("span");
    siteName.className = "site-name";
    siteName.textContent = site.name || "未命名网站";
    const originTitle = document.createElement("a");
    const siteHref = site.url || origin;
    originTitle.className = "site-origin";
    originTitle.href = siteHref;
    originTitle.target = "_blank";
    originTitle.rel = "noopener noreferrer";
    originTitle.title = `${siteHref}\n在新标签页打开网站`;
    originTitle.setAttribute("aria-label", `在新标签页打开 ${siteHref}`);
    originTitle.append(createLinkIcon());
    originTitle.addEventListener("click", async (event) => {
      event.preventDefault();
      try {
        await chrome.tabs.create({ url: originTitle.href, active: true });
      } catch {
        setStatus(elements.status, "无法打开网站页面", "error");
      }
    });
    const groupSelect = document.createElement("select");
    groupSelect.className = "site-group-select";
    groupSelect.setAttribute("aria-label", "修改网站分组");
    for (const group of availableGroups) {
      const option = document.createElement("option");
      option.value = group;
      option.textContent = groupLabel(group);
      groupSelect.append(option);
    }
    const siteGroups = [...new Set(groupAccounts.map((account) => account.group))];
    const siteSourceGroup = selectedAccountGroup ?? (siteGroups.length === 1 ? siteGroups[0] : null);
    groupSelect.value = siteSourceGroup ?? "";
    groupSelect.hidden = siteSourceGroup === null;
    groupSelect.addEventListener("change", () => {
      handleMoveSiteGroup(
        origin,
        site,
        siteSourceGroup,
        groupSelect.value,
        groupAccounts.length,
        groupSelect
      );
    });
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "site-toggle";
    toggle.textContent = "⌄";
    toggle.setAttribute("aria-label", "折叠账号列表");
    headingText.append(siteName, originTitle);
    const spacer = document.createElement("span");
    spacer.className = "site-spacer";
    heading.append(headingText, groupSelect, spacer, toggle);
    const rows = document.createElement("div");
    rows.className = "site-accounts";
    visibleAccounts.forEach((account) => rows.append(createAccountRow(origin, site.name, site.url, account)));
    const collapsedKey = `${selectedAccountGroup ?? "__all__"}\u0000${origin}`;
    const isCollapsed = !query && collapsedOrigins.has(collapsedKey);
    rows.hidden = isCollapsed;
    siteGroup.classList.toggle("is-collapsed", isCollapsed);
    toggle.setAttribute("aria-expanded", String(!isCollapsed));
    toggle.addEventListener("click", () => {
      const nextCollapsed = !rows.hidden;
      rows.hidden = nextCollapsed;
      siteGroup.classList.toggle("is-collapsed", nextCollapsed);
      toggle.setAttribute("aria-expanded", String(!nextCollapsed));
      toggle.setAttribute("aria-label", nextCollapsed ? "展开账号列表" : "折叠账号列表");
      if (nextCollapsed) collapsedOrigins.add(collapsedKey);
      else collapsedOrigins.delete(collapsedKey);
    });
    siteGroup.append(heading, rows);
    elements.groups.append(siteGroup);
  }

  elements.empty.hidden = visibleSiteCount !== 0;
  if (statistics.accountCount === 0) {
    elements.emptyTitle.textContent = "尚未保存任何账号";
    elements.emptyDescription.textContent = "点击“添加账号”开始使用。";
  } else {
    elements.emptyTitle.textContent = query ? "没有匹配的账号" : "当前分组没有账号";
    elements.emptyDescription.textContent = query ? "请尝试其他搜索关键词。" : "可以添加账号，或从网站的分组选择器移动账号。";
  }
}

async function refresh() {
  currentData = await loadAccountData();
  availableGroups = await loadAccountGroups(currentData);
  renderGroupControls();
  render();
}

async function saveForm(event) {
  event.preventDefault();
  const submit = elements.form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const origin = normalizeOriginInput(elements.formOrigin.value);
    const siteName = elements.formSiteName.value.trim();
    const siteUrl = normalizeSiteUrlInput(elements.formSiteUrl.value, origin);
    const account = {
      authType: elements.formAuthType.value,
      group: elements.formGroup.value.trim(),
      name: elements.formName.value.trim()
    };
    if (account.authType === "token") {
      account.token = elements.formToken.value;
      if (!account.token) throw new Error("Token 不能为空");
    } else {
      account.username = elements.formUsername.value.trim();
      account.password = elements.formPassword.value;
      if (!account.username) throw new Error("用户名不能为空");
      if (!account.password) throw new Error("密码不能为空");
    }

    if (editing) {
      await updateAccount(editing.origin, editing.identity, origin, siteName, siteUrl, account);
    } else {
      try {
        await addAccount(origin, siteName, siteUrl, account);
      } catch (error) {
        if (!(error instanceof AccountConflictError)) throw error;
        const shouldUpdate = await showConfirm({
          title: "账号已存在",
          message: "相同网站和认证信息的账号已存在，是否更新现有账号？",
          confirmText: "更新账号"
        });
        if (!shouldUpdate) return;
        await updateAccount(origin, accountIdentity(account), origin, siteName, siteUrl, account);
      }
    }

    closeForm();
    await refresh();
    setStatus(elements.status, "账号保存成功", "success");
  } catch (error) {
    setStatus(elements.status, errorMessage(error), "error");
  } finally {
    submit.disabled = false;
  }
}

async function importJson() {
  const file = elements.fileInput.files?.[0];
  elements.fileInput.value = "";
  if (!file) return;

  elements.importButton.disabled = true;
  try {
    const imported = parseAndValidateImport(await file.text());
    const statistics = getStatistics(imported);
    const approved = await showConfirm({
      title: "确认导入 JSON",
      message: `文件包含 ${statistics.siteCount} 个网站、${statistics.accountCount} 个账号。\n\n导入会完整覆盖当前数据，是否继续？`,
      confirmText: "覆盖并导入",
      danger: true
    });
    if (!approved) {
      setStatus(elements.status, "已取消导入，当前数据未改变", "info");
      return;
    }
    await saveAccountData(imported);
    await refresh();
    setStatus(elements.status, "JSON 导入成功", "success");
  } catch (error) {
    setStatus(elements.status, `导入失败：${errorMessage(error)}`, "error");
  } finally {
    elements.importButton.disabled = false;
  }
}

async function exportJson() {
  const approved = await showConfirm({
    title: "导出明文密码",
    message: "导出文件将包含所有明文密码。文件不会上传到任何位置，请妥善保管。",
    confirmText: "继续导出",
    danger: true
  });
  if (!approved) {
    return;
  }
  elements.exportButton.disabled = true;
  let objectUrl = "";
  try {
    const latest = await loadAccountData();
    const json = `${JSON.stringify(latest, null, 2)}\n`;
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    objectUrl = URL.createObjectURL(blob);
    await chrome.downloads.download({
      url: objectUrl,
      filename: `local-accounts-${formatDate()}.json`,
      saveAs: false
    });
    setStatus(elements.status, "JSON 已开始下载，请妥善保管明文密码文件", "success");
  } catch (error) {
    setStatus(elements.status, `导出失败：${errorMessage(error)}`, "error");
  } finally {
    if (objectUrl) setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    elements.exportButton.disabled = false;
  }
}

async function clearAll() {
  const statistics = getStatistics(currentData);
  if (statistics.accountCount === 0) {
    setStatus(elements.status, "当前没有可清空的账号", "info");
    return;
  }
  const firstApproval = await showConfirm({
    title: "清空全部账号",
    message: `将删除 ${statistics.siteCount} 个网站下的 ${statistics.accountCount} 个账号，是否继续？`,
    confirmText: "继续",
    danger: true
  });
  if (!firstApproval) return;
  const finalApproval = await showConfirm({
    title: "再次确认清空",
    message: "清空后无法撤销。确定删除全部本地账号数据吗？",
    confirmText: "清空全部",
    danger: true
  });
  if (!finalApproval) return;

  try {
    await clearAccountData();
    await refresh();
    setStatus(elements.status, "全部账号数据已清空", "success");
  } catch (error) {
    setStatus(elements.status, errorMessage(error), "error");
  }
}

elements.search.addEventListener("input", render);
elements.add.addEventListener("click", () => openForm());
elements.formGroup.addEventListener("change", () => {
  groupTouched = true;
});
elements.formOrigin.addEventListener("input", () => {
  if (editing || groupTouched) return;
  try {
    const origin = normalizeOriginInput(elements.formOrigin.value);
    const accounts = currentData.sites[origin]?.accounts;
    if (accounts?.length) elements.formGroup.value = defaultGroupForAccounts(accounts);
  } catch {
    // origin 尚未输入完整时保持当前分组。
  }
});
elements.cancel.addEventListener("click", closeForm);
elements.authTypeButtons.forEach((button) => {
  button.addEventListener("click", () => setAuthType(button.dataset.authType));
});
elements.togglePassword.addEventListener("click", () => {
  const show = elements.formPassword.type === "password";
  elements.formPassword.type = show ? "text" : "password";
  elements.togglePassword.textContent = show ? "隐藏" : "显示";
});
elements.toggleToken.addEventListener("click", () => {
  const show = elements.formToken.type === "password";
  elements.formToken.type = show ? "text" : "password";
  elements.toggleToken.textContent = show ? "隐藏" : "显示";
});
elements.overlay.addEventListener("click", (event) => {
  if (event.target === elements.overlay) closeForm();
});
elements.addGroup.addEventListener("click", () => openGroupForm());
elements.editGroup.addEventListener("click", () => {
  if (selectedAccountGroup) openGroupForm(selectedAccountGroup);
});
elements.cancelGroupForm.addEventListener("click", closeGroupForm);
elements.deleteGroup.addEventListener("click", deleteCurrentGroup);
elements.groupForm.addEventListener("submit", saveGroupForm);
elements.groupName.addEventListener("input", () => elements.groupName.setCustomValidity(""));
elements.groupOverlay.addEventListener("click", (event) => {
  if (event.target === elements.groupOverlay) closeGroupForm();
});
elements.form.addEventListener("submit", saveForm);
elements.importButton.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", importJson);
elements.exportButton.addEventListener("click", exportJson);
elements.clear.addEventListener("click", clearAll);
elements.quickWebDavSync.addEventListener("click", quickMergeWebDav);
elements.openWebDav.addEventListener("click", openWebDavDialog);
elements.closeWebDav.addEventListener("click", closeWebDavDialog);
elements.webdavOverlay.addEventListener("click", (event) => {
  if (event.target === elements.webdavOverlay) closeWebDavDialog();
});
elements.webdavSaveConfig.addEventListener("click", saveWebDavSettings);
elements.webdavMerge.addEventListener("click", mergeWebDav);
elements.webdavUpload.addEventListener("click", uploadWebDav);
elements.webdavDownload.addEventListener("click", downloadWebDav);
elements.webdavSecretToggles.forEach((button) => {
  button.addEventListener("click", () => {
    const input = document.querySelector(`#${button.dataset.toggleSecret}`);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.textContent = show ? "隐藏" : "显示";
  });
});

Promise.all([
  refresh(),
  loadWebDavConfig().then((config) => renderLastSyncTime(config.lastSyncedAt))
])
  .catch((error) => setStatus(elements.status, `读取数据失败：${errorMessage(error)}`, "error"));
