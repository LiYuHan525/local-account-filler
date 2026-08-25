function showDialog({ title, message, buttons, dismissValue }) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "confirm-overlay";
    overlay.setAttribute("role", "presentation");

    const dialog = document.createElement("section");
    dialog.className = "confirm-dialog";
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-modal", "true");

    const heading = document.createElement("h2");
    heading.className = "confirm-title";
    heading.textContent = title;
    const description = document.createElement("p");
    description.className = "confirm-message";
    description.textContent = message;
    const actions = document.createElement("div");
    actions.className = "confirm-actions";
    const renderedButtons = buttons.map(({ text, className, value }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = className;
      button.textContent = text;
      button.addEventListener("click", () => finish(value));
      return button;
    });

    function finish(result) {
      document.removeEventListener("keydown", handleKeydown);
      overlay.remove();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
      resolve(result);
    }

    function handleKeydown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(dismissValue);
      }
    }

    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) finish(dismissValue);
    });
    document.addEventListener("keydown", handleKeydown);
    actions.append(...renderedButtons);
    dialog.append(heading, description, actions);
    overlay.append(dialog);
    document.body.append(overlay);
    renderedButtons[0].focus();
  });
}

export function showConfirm({
  title = "请确认",
  message,
  confirmText = "确认",
  cancelText = "取消",
  danger = false
}) {
  return showDialog({
    title,
    message,
    dismissValue: false,
    buttons: [
      { text: cancelText, className: "ghost", value: false },
      { text: confirmText, className: danger ? "danger confirm-danger" : "primary", value: true }
    ]
  });
}

export function showChoice({
  title,
  message,
  localText = "使用本地",
  remoteText = "使用远程"
}) {
  return showDialog({
    title,
    message,
    dismissValue: null,
    buttons: [
      { text: "取消同步", className: "ghost", value: null },
      { text: remoteText, className: "secondary", value: "remote" },
      { text: localText, className: "primary", value: "local" }
    ]
  });
}
