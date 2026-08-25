(() => {
  const INSTALL_FLAG = "__localAccountFillerInstalledV4";
  if (globalThis[INSTALL_FLAG]) {
    return;
  }
  globalThis[INSTALL_FLAG] = true;
  document.querySelectorAll("[data-local-account-filler]").forEach((element) => element.remove());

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
    const shouldFill = (input) => Boolean(input) && (!payload.preserveExisting || input.value === "");
    if (payload.authType === "token") {
      if (!tokenInput) {
        return { ok: false, tokenFilled: false, message: "未找到可填写的 Token 输入框" };
      }
      const tokenFilled = shouldFill(tokenInput);
      if (tokenFilled) setInputValue(tokenInput, payload.token);
      return {
        ok: true,
        changed: tokenFilled,
        tokenFilled,
        message: tokenFilled ? "已填充" : "已有内容，未覆盖"
      };
    }
    if (!usernameInput && !passwordInput) {
      return {
        ok: false,
        usernameFilled: false,
        passwordFilled: false,
        message: "未找到可填写的用户名或密码输入框"
      };
    }
    if (
      payload.preserveExisting &&
      (
        Boolean(passwordInput?.value) ||
        (Boolean(usernameInput?.value) && usernameInput.value !== payload.username)
      )
    ) {
      return {
        ok: true,
        changed: false,
        usernameFilled: false,
        passwordFilled: false,
        message: "已有内容，未覆盖"
      };
    }

    const usernameFilled = shouldFill(usernameInput);
    const passwordFilled = shouldFill(passwordInput);
    if (usernameFilled) {
      setInputValue(usernameInput, payload.username);
    }
    if (passwordFilled) {
      setInputValue(passwordInput, payload.password);
    }

    const changed = usernameFilled || passwordFilled;
    let message = "已有内容，未覆盖";
    if (!changed) {
      message = "已有内容，未覆盖";
    } else if (!usernameInput) {
      message = "已填充密码，但未找到用户名输入框";
    } else if (!passwordInput) {
      message = "已填充用户名，但未找到密码输入框";
    } else if (payload.preserveExisting && changed && (!usernameFilled || !passwordFilled)) {
      message = "已补充空字段，已有内容未覆盖";
    } else {
      message = "已填充";
    }
    return {
      ok: true,
      changed,
      usernameFilled,
      passwordFilled,
      message
    };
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
    } catch {
      sendResponse({ ok: false, message: "页面输入框操作失败" });
    }
  });
})();
