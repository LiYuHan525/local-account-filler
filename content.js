(() => {
  const INSTALL_FLAG = "__localAccountFillerInstalledV2";
  if (globalThis[INSTALL_FLAG]) {
    return;
  }
  globalThis[INSTALL_FLAG] = true;

  const USERNAME_SELECTORS = [
    'input[autocomplete="username"]',
    'input[autocomplete="email"]',
    'input[type="email"]',
    'input[name*="username" i]',
    'input[name*="user" i]',
    'input[name*="account" i]',
    'input[name*="login" i]',
    'input[id*="username" i]',
    'input[id*="user" i]',
    'input[type="text"]'
  ];
  const TOKEN_SELECTORS = [
    'input[name*="token" i]',
    'input[id*="token" i]',
    'input[data-placeholder*="token" i]',
    'input[placeholder*="token" i]',
    'input[aria-label*="token" i]'
  ];
  let inlineWidgetCleanup = null;

  function isHiddenByTree(input) {
    for (let node = input; node && node.nodeType === Node.ELEMENT_NODE; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (
        node.hidden ||
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse" ||
        Number(style.opacity) === 0
      ) {
        return true;
      }
    }
    return false;
  }

  function isEditableVisible(input) {
    if (!(input instanceof HTMLInputElement)) {
      return false;
    }
    if (input.disabled || input.readOnly || input.type === "hidden" || isHiddenByTree(input)) {
      return false;
    }
    const rect = input.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && input.getClientRects().length > 0;
  }

  function isUsernameInput(input) {
    const type = (input.getAttribute("type") || "text").toLowerCase();
    return ["text", "email", "tel", "url", "search"].includes(type) && isEditableVisible(input);
  }

  function looksLikeConfirmationPassword(input) {
    const autocomplete = (input.autocomplete || "").toLowerCase();
    if (autocomplete === "new-password") {
      return true;
    }
    const description = [
      input.name,
      input.id,
      input.placeholder,
      input.getAttribute("aria-label") || ""
    ].join(" ").toLowerCase();
    return /(confirm|confirmation|repeat|retype|again|verify|确认|重复|再次)/i.test(description);
  }

  function findPasswordInput() {
    const preferred = Array.from(document.querySelectorAll('input[autocomplete="current-password"]'));
    const fallback = Array.from(document.querySelectorAll('input[type="password"]'));
    return [...preferred, ...fallback].find((input, index, all) => {
      return all.indexOf(input) === index && isEditableVisible(input) && !looksLikeConfirmationPassword(input) && !isTokenInput(input);
    }) || null;
  }

  function isTokenInput(input) {
    return isEditableVisible(input) && ["text", "password", "search"].includes((input.type || "text").toLowerCase()) && TOKEN_SELECTORS.some((selector) => input.matches(selector));
  }

  function findTokenInput() {
    for (const selector of TOKEN_SELECTORS) {
      const input = Array.from(document.querySelectorAll(selector)).find(isTokenInput);
      if (input) return input;
    }
    return null;
  }

  function centerDistance(first, second) {
    const firstRect = first.getBoundingClientRect();
    const secondRect = second.getBoundingClientRect();
    const x = firstRect.left + firstRect.width / 2 - (secondRect.left + secondRect.width / 2);
    const y = firstRect.top + firstRect.height / 2 - (secondRect.top + secondRect.height / 2);
    return Math.hypot(x, y);
  }

  function findUsernameInput(passwordInput) {
    const ranked = new Map();
    USERNAME_SELECTORS.forEach((selector, selectorRank) => {
      document.querySelectorAll(selector).forEach((input) => {
        if (isUsernameInput(input) && !ranked.has(input)) {
          ranked.set(input, selectorRank);
        }
      });
    });

    const candidates = Array.from(ranked, ([input, selectorRank], domRank) => ({
      input,
      selectorRank,
      domRank,
      sameForm: Boolean(passwordInput && input.form && input.form === passwordInput.form),
      distance: passwordInput ? centerDistance(input, passwordInput) : 0
    }));

    candidates.sort((left, right) => {
      if (left.sameForm !== right.sameForm) {
        return left.sameForm ? -1 : 1;
      }
      return left.selectorRank - right.selectorRank || left.distance - right.distance || left.domRank - right.domRank;
    });
    return candidates[0]?.input || null;
  }

  function findFields() {
    const passwordInput = findPasswordInput();
    return {
      usernameInput: findUsernameInput(passwordInput),
      passwordInput,
      tokenInput: findTokenInput()
    };
  }

  function setInputValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (!setter) {
      throw new Error("浏览器不支持原生输入框赋值");
    }
    input.focus({ preventScroll: true });
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    input.blur();
  }

  function readFields(preferredAuthType) {
    const { usernameInput, passwordInput, tokenInput } = findFields();
    const passwordMode = Boolean(usernameInput || passwordInput);
    const authType = passwordMode && tokenInput
      ? (preferredAuthType === "token" ? "token" : "password")
      : passwordMode ? "password" : tokenInput ? "token" : "none";
    return {
      ok: authType !== "none",
      authType,
      usernameFound: Boolean(usernameInput),
      passwordFound: Boolean(passwordInput),
      username: usernameInput?.value || "",
      password: passwordInput?.value || "",
      tokenFound: Boolean(tokenInput),
      token: tokenInput?.value || ""
    };
  }

  function fillFields(payload) {
    const { usernameInput, passwordInput, tokenInput } = findFields();
    if (payload.authType === "token") {
      if (!tokenInput) {
        return { ok: false, tokenFilled: false, message: "未找到可填写的 Token 输入框" };
      }
      setInputValue(tokenInput, payload.token);
      return { ok: true, tokenFilled: true, message: "已填充" };
    }
    if (!usernameInput && !passwordInput) {
      return {
        ok: false,
        usernameFilled: false,
        passwordFilled: false,
        message: "未找到可填写的用户名或密码输入框"
      };
    }

    if (usernameInput) {
      setInputValue(usernameInput, payload.username);
    }
    if (passwordInput) {
      setInputValue(passwordInput, payload.password);
    }

    let message = "已填充";
    if (!usernameInput) {
      message = "已填充密码，但未找到用户名输入框";
    } else if (!passwordInput) {
      message = "已填充用户名，但未找到密码输入框";
    }
    return {
      ok: true,
      usernameFilled: Boolean(usernameInput),
      passwordFilled: Boolean(passwordInput),
      message
    };
  }

  function removeInlineWidget() {
    inlineWidgetCleanup?.();
    inlineWidgetCleanup = null;
  }

  function accountLabel(account) {
    return account.name?.trim() || (account.authType === "token" ? "Token" : account.username);
  }

  function notifyInlineFilled(origin, account) {
    try {
      chrome.runtime.sendMessage(
        { type: "markInlineFilled", origin, identity: account.identity },
        () => void chrome.runtime.lastError
      );
    } catch {
      // 扩展被重新加载时忽略记录失败，不影响已经完成的填充。
    }
  }

  function configureInlineFill(origin, accounts) {
    removeInlineWidget();
    const { usernameInput, passwordInput, tokenInput } = findFields();
    const availableAccounts = accounts.filter((account) => {
      return account.authType === "token"
        ? Boolean(tokenInput)
        : Boolean(usernameInput || passwordInput);
    });
    const anchor = passwordInput || tokenInput || usernameInput;
    if (!anchor || availableAccounts.length === 0) {
      return { ok: true, shown: false };
    }

    const host = document.createElement("div");
    host.setAttribute("data-local-account-filler", "");
    host.style.position = "fixed";
    host.style.zIndex = "2147483647";
    host.style.pointerEvents = "auto";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .wrap { position: relative; font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
      button { box-sizing: border-box; border: 0; font: inherit; cursor: pointer; }
      .fill {
        min-width: 54px; height: 30px; padding: 0 10px; border-radius: 8px;
        color: #fff; background: #3267c8; box-shadow: 0 4px 14px rgba(38, 70, 130, .24);
        font-size: 12px; font-weight: 700; white-space: nowrap;
      }
      .fill:hover { background: #2858ad; }
      .menu {
        position: absolute; top: 36px; right: 0; display: grid; width: 220px;
        overflow: hidden; border: 1px solid #d7deea; border-radius: 10px;
        background: #fff; box-shadow: 0 12px 30px rgba(25, 39, 62, .2);
      }
      .menu[hidden] { display: none; }
      .account { display: grid; gap: 2px; padding: 9px 11px; color: #1f2d44; background: #fff; text-align: left; }
      .account + .account { border-top: 1px solid #edf0f4; }
      .account:hover { background: #eef4ff; }
      .name { overflow: hidden; font-size: 13px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
      .username { overflow: hidden; color: #65738a; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
    `;
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    const fillButton = document.createElement("button");
    fillButton.type = "button";
    fillButton.className = "fill";
    fillButton.textContent = "填充";
    const menu = document.createElement("div");
    menu.className = "menu";
    menu.hidden = true;

    function fillAccount(account) {
      const result = fillFields(account);
      menu.hidden = true;
      fillButton.textContent = result.ok ? "已填充" : "未找到";
      if (result.ok) notifyInlineFilled(origin, account);
      setTimeout(() => {
        if (host.isConnected) fillButton.textContent = "填充";
      }, 3000);
    }

    availableAccounts.forEach((account) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "account";
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = accountLabel(account);
      const username = document.createElement("span");
      username.className = "username";
      username.textContent = account.authType === "token" ? "Token 登录" : account.username;
      option.append(name, username);
      option.addEventListener("click", () => fillAccount(account));
      menu.append(option);
    });

    fillButton.addEventListener("click", () => {
      if (availableAccounts.length === 1) {
        fillAccount(availableAccounts[0]);
      } else {
        menu.hidden = !menu.hidden;
      }
    });
    wrap.append(fillButton, menu);
    shadow.append(style, wrap);
    document.documentElement.append(host);

    const updatePosition = () => {
      if (!anchor.isConnected) {
        removeInlineWidget();
        return;
      }
      const rect = anchor.getBoundingClientRect();
      const buttonWidth = 60;
      const gap = 6;
      const left = rect.right + gap + buttonWidth <= innerWidth
        ? rect.right + gap
        : Math.max(4, rect.right - buttonWidth - 4);
      host.style.left = `${left}px`;
      host.style.top = `${Math.max(4, rect.top + (rect.height - 30) / 2)}px`;
      host.hidden = rect.bottom < 0 || rect.top > innerHeight;
    };
    const closeMenu = (event) => {
      if (!event.composedPath().includes(host)) menu.hidden = true;
    };
    updatePosition();
    addEventListener("resize", updatePosition);
    addEventListener("scroll", updatePosition, true);
    document.addEventListener("click", closeMenu, true);
    inlineWidgetCleanup = () => {
      removeEventListener("resize", updatePosition);
      removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("click", closeMenu, true);
      host.remove();
    };
    return { ok: true, shown: true, accountCount: availableAccounts.length };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    try {
      if (message?.type === "readFields") {
        sendResponse(readFields(message.authType));
        return;
      }
      if (message?.type === "fillFields") {
        sendResponse(fillFields(message));
        return;
      }
      if (message?.type === "configureInlineFill") {
        sendResponse(configureInlineFill(message.origin, Array.isArray(message.accounts) ? message.accounts : []));
      }
    } catch {
      sendResponse({ ok: false, message: "页面输入框操作失败" });
    }
  });
})();
