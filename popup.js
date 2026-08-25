import {
  AccountConflictError,
  addAccount,
  deleteAccount,
  loadAccountGroups,
  loadAccountData,
  markAccountFilled,
  sortAccountsByLastFilled,
  updateAccount
} from "./shared/storage.js";
import { showConfirm } from "./shared/dialog.js";
import { defaultGroupForAccounts, groupLabel } from "./shared/grouping.js";
import {
  accountDisplayName,
  clearElement,
  errorMessage,
  getHttpOrigin,
  normalizeOriginInput,
  normalizeSiteUrlInput
} from "./shared/utils.js";

const elements = {
  shell: document.querySelector(".popup-shell"),
  pageHeader: document.querySelector(".page-header"),
  title: document.querySelector("#page-title"),
  domain: document.querySelector("#page-domain"),
  toast: document.querySelector("#toast"),
  unsupported: document.querySelector("#unsupported"),
  viewAllAccounts: document.querySelector("#view-all-accounts"),
  siteSection: document.querySelector("#site-section"),
  search: document.querySelector("#popup-search"),
  list: document.querySelector("#account-list"),
  empty: document.querySelector("#empty-site"),
  emptyMessage: document.querySelector("#empty-message"),
  add: document.querySelector("#add-account"),
  formPanel: document.querySelector("#account-form-panel"),
  back: document.querySelector("#back-form"),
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
  usernameField: document.querySelector("#username-field"),
  passwordField: document.querySelector("#password-field"),
  tokenField: document.querySelector("#token-field"),
  togglePassword: document.querySelector("#toggle-password"),
  toggleToken: document.querySelector("#toggle-token"),
  readPage: document.querySelector("#read-page"),
  deleteFormAccount: document.querySelector("#delete-form-account"),
  cancel: document.querySelector("#cancel-form"),
  manage: document.querySelector("#manage-all")
};

let activeTab = null;
let currentOrigin = "";
let currentSiteName = "";
let currentSiteUrl = "";
let currentPageUrl = "";
let currentData = { version: 1, sites: {} };
let availableGroups = [""];
let editing = null;
let groupTouched = false;
let toastTimer = null;

function resetPasswordVisibility() {
  elements.formPassword.type = "password";
  elements.togglePassword.textContent = "显示";
  elements.togglePassword.setAttribute("aria-pressed", "false");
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

function showToast(message, type = "success") {
  clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.className = `toast ${type}`;
  elements.toast.hidden = false;
  toastTimer = setTimeout(() => {
    elements.toast.hidden = true;
  }, 3000);
}

async function callPage(message) {
  if (!activeTab?.id || !currentOrigin) {
    throw new Error("当前页面不支持此操作");
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId: activeTab.id }, files: ["content.js"] });
    return await chrome.tabs.sendMessage(activeTab.id, message);
  } catch {
    throw new Error("无法访问当前页面，请刷新网页后重试");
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

function renderGroupOptions() {
  const selected = elements.formGroup.value;
  clearElement(elements.formGroup);
  for (const group of availableGroups) {
    const option = document.createElement("option");
    option.value = group;
    option.textContent = groupLabel(group);
    elements.formGroup.append(option);
  }
  if (availableGroups.includes(selected)) elements.formGroup.value = selected;
}

function showForm(account = null, origin = currentOrigin, siteName = currentSiteName, siteUrl = currentSiteUrl) {
  editing = account ? { origin, identity: account.authType === "token" ? `token:${account.token}` : `password:${account.username}`, account } : null;
  groupTouched = false;
  elements.formTitle.textContent = account ? "编辑账号" : "添加账号";
  elements.formOrigin.value = origin;
  elements.formSiteName.value = siteName || (origin === currentOrigin ? activeTab?.title?.trim() : "") || "";
  elements.formSiteUrl.value = siteUrl || (origin === currentOrigin ? currentPageUrl : "");
  elements.formName.value = account?.name || "";
  elements.formGroup.value = account?.group ?? defaultGroupForAccounts(currentData.sites[origin]?.accounts || []);
  setAuthType(account?.authType || "password");
  elements.formUsername.value = account?.username || "";
  elements.formPassword.value = account?.password || "";
  elements.formToken.value = account?.token || "";
  resetPasswordVisibility();
  elements.deleteFormAccount.hidden = !account;
  elements.shell.classList.add("form-open");
  elements.pageHeader.hidden = true;
  elements.formPanel.hidden = false;
  elements.siteSection.hidden = true;
  elements.add.disabled = true;
  (account?.authType === "token" ? elements.formToken : elements.formUsername).focus();
}

function hideForm() {
  editing = null;
  elements.form.reset();
  resetPasswordVisibility();
  elements.formToken.type = "password";
  elements.toggleToken.textContent = "显示";
  elements.toggleToken.setAttribute("aria-pressed", "false");
  elements.togglePassword.hidden = true;
  elements.toggleToken.hidden = true;
  elements.deleteFormAccount.hidden = true;
  elements.shell.classList.remove("form-open");
  elements.pageHeader.hidden = false;
  elements.formPanel.hidden = true;
  elements.siteSection.hidden = !currentOrigin;
  elements.add.disabled = false;
}

async function handleFill(origin, account, button) {
  button.disabled = true;
  try {
    const response = await callPage({
      type: "fillFields",
      authType: account.authType,
      username: account.username,
      password: account.password,
      token: account.token
    });
    if (!response?.ok) {
      throw new Error(response?.message || "未能填充页面输入框");
    }
    await markAccountFilled(origin, account.authType === "token" ? `token:${account.token}` : `password:${account.username}`);
    await renderAccounts();
    showToast(response.message, "success");
  } catch (error) {
    showToast(errorMessage(error), "error");
  } finally {
    button.disabled = false;
  }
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
    await deleteAccount(origin, account.authType === "token" ? `token:${account.token}` : `password:${account.username}`);
    hideForm();
    await renderAccounts();
    showToast("账号已删除", "success");
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

function renderCard(origin, site, account, showSite) {
  const card = document.createElement("article");
  card.className = "account-card";

  const info = document.createElement("div");
  info.className = "account-info";

  const name = document.createElement("p");
  name.className = "account-name";
  name.textContent = accountDisplayName(account);
  const username = document.createElement("p");
  username.className = "account-username";
  username.textContent = `${groupLabel(account.group)} · ${account.authType === "token" ? "Token 登录" : account.username}`;
  const siteLabel = document.createElement("p");
  siteLabel.className = "account-site";
  siteLabel.textContent = site.name ? `${site.name} · ${origin}` : origin;
  siteLabel.hidden = !showSite;
  const actions = document.createElement("div");
  actions.className = "card-actions";

  const fillButton = createButton("填充", "primary", () => handleFill(origin, account, fillButton));
  actions.append(fillButton, createButton("编辑", "secondary", () => showForm(account, origin, site.name, site.url)));
  info.append(name, username, siteLabel);
  card.append(info, actions);
  return card;
}

async function renderAccounts() {
  clearElement(elements.list);
  currentData = await loadAccountData();
  availableGroups = await loadAccountGroups(currentData);
  renderGroupOptions();
  const site = currentOrigin ? currentData.sites[currentOrigin] : null;
  currentSiteName = site?.name || "";
  currentSiteUrl = site?.url || "";
  const query = elements.search.value.trim().toLocaleLowerCase();
  const results = [];

  if (query) {
    for (const [origin, candidateSite] of Object.entries(currentData.sites).sort(([left], [right]) => left.localeCompare(right))) {
      for (const account of sortAccountsByLastFilled(candidateSite.accounts)) {
        if (
          account.name.toLocaleLowerCase().includes(query) ||
          account.group.toLocaleLowerCase().includes(query) ||
          (account.username || "").toLocaleLowerCase().includes(query)
        ) {
          results.push({ origin, site: candidateSite, account });
        }
      }
    }
  } else {
    for (const account of sortAccountsByLastFilled(site?.accounts || [])) {
      results.push({ origin: currentOrigin, site: site || { name: "", accounts: [] }, account });
    }
  }

  results.sort((left, right) => (right.account.lastFilledAt || 0) - (left.account.lastFilledAt || 0));

  elements.emptyMessage.textContent = query ? "未找到匹配账号" : "当前网站尚未保存账号";
  elements.empty.hidden = results.length !== 0;
  elements.add.hidden = false;
  results.forEach(({ origin, site: resultSite, account }) => {
    elements.list.append(renderCard(origin, resultSite, account, Boolean(query)));
  });
  return site;
}

async function autoFillFirstAccount(site) {
  const unavailableAuthTypes = new Set();
  for (const account of sortAccountsByLastFilled(site?.accounts || [])) {
    if (unavailableAuthTypes.has(account.authType)) continue;
    let response;
    try {
      response = await callPage({
        type: "fillFields",
        authType: account.authType,
        username: account.username,
        password: account.password,
        token: account.token,
        preserveExisting: true
      });
    } catch {
      return;
    }
    if (!response?.ok) {
      unavailableAuthTypes.add(account.authType);
      continue;
    }
    if (response.changed === false) {
      return;
    }
    try {
      await markAccountFilled(
        currentOrigin,
        account.authType === "token" ? `token:${account.token}` : `password:${account.username}`
      );
      await renderAccounts();
    } catch {
      // 页面已经填充完成，排序时间回写失败不应把成功状态改成错误。
    }
    showToast("已填充", "success");
    return;
  }
}

async function saveForm(event) {
  event.preventDefault();
  const submitButton = elements.form.querySelector('button[type="submit"]');
  submitButton.disabled = true;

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
        if (!(error instanceof AccountConflictError)) {
          throw error;
        }
        const shouldUpdate = await showConfirm({
          title: "账号已存在",
          message: "相同网站和认证信息的账号已存在，是否更新现有账号？",
          confirmText: "更新账号"
        });
        if (!shouldUpdate) {
          return;
        }
        await updateAccount(origin, account.authType === "token" ? `token:${account.token}` : `password:${account.username}`, origin, siteName, siteUrl, account);
      }
    }

    hideForm();
    await renderAccounts();
    showToast("账号保存成功", "success");
  } catch (error) {
    showToast(errorMessage(error), "error");
  } finally {
    submitButton.disabled = false;
  }
}

async function readFromPage() {
  elements.readPage.disabled = true;
  try {
    const response = await callPage({ type: "readFields", authType: elements.formAuthType.value });
    if (!response?.ok) {
      throw new Error("未找到可读取的用户名或密码输入框");
    }
    if (response.authType === "token") {
      setAuthType("token");
      if (response.tokenFound) elements.formToken.value = response.token;
      showToast("已从当前页面读取 Token，请确认后保存", "success");
      return;
    }
    setAuthType("password");
    if (response.usernameFound) {
      elements.formUsername.value = response.username;
    }
    if (response.passwordFound) {
      elements.formPassword.value = response.password;
    }
    const missing = [];
    if (!response.usernameFound) missing.push("用户名");
    if (!response.passwordFound) missing.push("密码");
    const message = missing.length
      ? `已读取可识别字段，未识别到${missing.join("和")}`
      : "已从当前页面读取账号和密码，请确认后保存";
    showToast(message, missing.length ? "info" : "success");
  } catch (error) {
    showToast(errorMessage(error), "error");
  } finally {
    elements.readPage.disabled = false;
  }
}

async function init() {
  try {
    [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    elements.title.textContent = activeTab?.title || "未命名页面";
    currentOrigin = getHttpOrigin(activeTab?.url || "");
    currentPageUrl = currentOrigin ? normalizeSiteUrlInput(activeTab?.url || "", currentOrigin) : "";
    elements.domain.textContent = currentOrigin || "本地账号填充器";
    elements.unsupported.hidden = Boolean(currentOrigin);
    elements.siteSection.hidden = !currentOrigin;
    if (currentOrigin) {
      const site = await renderAccounts();
      await autoFillFirstAccount(site);
    }
  } catch (error) {
    elements.title.textContent = "读取页面失败";
    showToast(errorMessage(error), "error");
  }
}

elements.add.addEventListener("click", () => showForm());
elements.search.addEventListener("input", () => renderAccounts());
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
elements.cancel.addEventListener("click", hideForm);
elements.back.addEventListener("click", hideForm);
elements.togglePassword.addEventListener("click", () => {
  const willShow = elements.formPassword.type === "password";
  elements.formPassword.type = willShow ? "text" : "password";
  elements.togglePassword.textContent = willShow ? "隐藏" : "显示";
  elements.togglePassword.setAttribute("aria-pressed", String(willShow));
});
elements.toggleToken.addEventListener("click", () => {
  const willShow = elements.formToken.type === "password";
  elements.formToken.type = willShow ? "text" : "password";
  elements.toggleToken.textContent = willShow ? "隐藏" : "显示";
  elements.toggleToken.setAttribute("aria-pressed", String(willShow));
});
elements.authTypeButtons.forEach((button) => {
  button.addEventListener("click", () => setAuthType(button.dataset.authType));
});
elements.deleteFormAccount.addEventListener("click", () => {
  if (editing?.account) handleDelete(editing.origin, editing.account);
});
elements.form.addEventListener("submit", saveForm);
elements.readPage.addEventListener("click", readFromPage);
elements.manage.addEventListener("click", () => chrome.runtime.openOptionsPage());
elements.viewAllAccounts.addEventListener("click", () => chrome.runtime.openOptionsPage());

init();
