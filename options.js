import {
  AccountConflictError,
  addAccount,
  clearAccountData,
  deleteAccount,
  deleteSite,
  getStatistics,
  loadAccountData,
  saveAccountData,
  sortAccountsByLastFilled,
  updateAccount
} from "./shared/storage.js";
import { showConfirm } from "./shared/dialog.js";
import { parseAndValidateImport } from "./shared/validator.js";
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
  status: document.querySelector("#status"),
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
  cancel: document.querySelector("#cancel-form")
};

let currentData = { version: 1, sites: {} };
let editing = null;
const collapsedOrigins = new Set();

function createButton(text, className, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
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
  elements.formTitle.textContent = account ? "编辑账号" : "添加账号";
  elements.formOrigin.value = origin;
  elements.formSiteName.value = siteName;
  elements.formSiteUrl.value = siteUrl;
  elements.formName.value = account?.name || "";
  setAuthType(account?.authType || "password");
  elements.formUsername.value = account?.username || "";
  elements.formPassword.value = account?.password || "";
  elements.formToken.value = account?.token || "";
  resetSecretVisibility();
  elements.togglePassword.hidden = !account || account.authType === "token";
  elements.toggleToken.hidden = !account || account.authType !== "token";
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

async function handleDeleteSite(origin, site) {
  const siteLabel = site.name || origin;
  const approved = await showConfirm({
    title: "删除网站账号",
    message: `确定删除“${siteLabel}”下的 ${site.accounts.length} 个账号吗？此操作无法撤销。`,
    confirmText: "删除",
    danger: true
  });
  if (!approved) return;

  try {
    await deleteSite(origin);
    collapsedOrigins.delete(origin);
    await refresh();
    setStatus(elements.status, "网站及其账号已删除", "success");
  } catch (error) {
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
  username.textContent = account.authType === "token" ? "Token 登录" : account.username;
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
  let visibleSites = 0;
  for (const [origin, site] of Object.entries(currentData.sites).sort(([a], [b]) => a.localeCompare(b))) {
    const siteMatches = origin.toLocaleLowerCase().includes(query) || site.name.toLocaleLowerCase().includes(query) || site.url.toLocaleLowerCase().includes(query);
    const visibleAccounts = sortAccountsByLastFilled(site.accounts).filter((account) => {
      if (!query || siteMatches) return true;
      return account.name.toLocaleLowerCase().includes(query) || (account.username || "").toLocaleLowerCase().includes(query);
    });
    if (visibleAccounts.length === 0) continue;

    visibleSites += 1;
    const group = document.createElement("section");
    group.className = "site-group";
    const heading = document.createElement("div");
    heading.className = "site-heading";
    const headingText = document.createElement("div");
    headingText.className = "site-heading-text";
    const siteName = document.createElement("span");
    siteName.className = "site-name";
    siteName.textContent = site.name || "未命名网站";
    const originTitle = document.createElement("a");
    originTitle.className = "site-origin";
    originTitle.textContent = site.url || origin;
    originTitle.href = site.url || origin;
    originTitle.target = "_blank";
    originTitle.rel = "noopener noreferrer";
    originTitle.title = "在新窗口打开网站";
    originTitle.addEventListener("click", async (event) => {
      event.preventDefault();
      try {
        await chrome.windows.create({ url: originTitle.href });
      } catch {
        setStatus(elements.status, "无法打开网站页面", "error");
      }
    });
    const deleteButton = createButton("删除", "danger site-delete", () => handleDeleteSite(origin, site));
    deleteButton.title = "删除该网站下全部账号";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "site-toggle";
    toggle.textContent = "⌄";
    toggle.setAttribute("aria-label", "折叠账号列表");
    headingText.append(siteName, originTitle);
    const spacer = document.createElement("span");
    spacer.className = "site-spacer";
    heading.append(headingText, deleteButton, spacer, toggle);
    const rows = document.createElement("div");
    rows.className = "site-accounts";
    visibleAccounts.forEach((account) => rows.append(createAccountRow(origin, site.name, site.url, account)));
    const isCollapsed = !query && collapsedOrigins.has(origin);
    rows.hidden = isCollapsed;
    group.classList.toggle("is-collapsed", isCollapsed);
    toggle.setAttribute("aria-expanded", String(!isCollapsed));
    toggle.addEventListener("click", () => {
      const nextCollapsed = !rows.hidden;
      rows.hidden = nextCollapsed;
      group.classList.toggle("is-collapsed", nextCollapsed);
      toggle.setAttribute("aria-expanded", String(!nextCollapsed));
      toggle.setAttribute("aria-label", nextCollapsed ? "展开账号列表" : "折叠账号列表");
      if (nextCollapsed) {
        collapsedOrigins.add(origin);
      } else {
        collapsedOrigins.delete(origin);
      }
    });
    group.append(heading, rows);
    elements.groups.append(group);
  }

  elements.empty.hidden = visibleSites !== 0;
  if (statistics.accountCount === 0) {
    elements.emptyTitle.textContent = "尚未保存任何账号";
    elements.emptyDescription.textContent = "点击“添加账号”开始使用。";
  } else {
    elements.emptyTitle.textContent = "没有匹配的账号";
    elements.emptyDescription.textContent = "请尝试其他搜索关键词。";
  }
}

async function refresh() {
  currentData = await loadAccountData();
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
    const account = { authType: elements.formAuthType.value, name: elements.formName.value.trim() };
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
elements.form.addEventListener("submit", saveForm);
elements.importButton.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", importJson);
elements.exportButton.addEventListener("click", exportJson);
elements.clear.addEventListener("click", clearAll);

refresh().catch((error) => setStatus(elements.status, `读取数据失败：${errorMessage(error)}`, "error"));
