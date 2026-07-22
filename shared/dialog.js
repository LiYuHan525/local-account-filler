export function showConfirm({
  title = "请确认",
  message,
  confirmText = "确认",
  cancelText = "取消",
  danger = false
}) {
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
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "ghost";
    cancelButton.textContent = cancelText;
    const confirmButton = document.createElement("button");
    confirmButton.type = "button";
    confirmButton.className = danger ? "danger confirm-danger" : "primary";
    confirmButton.textContent = confirmText;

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
        finish(false);
      }
    }

    cancelButton.addEventListener("click", () => finish(false));
    confirmButton.addEventListener("click", () => finish(true));
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) finish(false);
    });
    document.addEventListener("keydown", handleKeydown);
    actions.append(cancelButton, confirmButton);
    dialog.append(heading, description, actions);
    overlay.append(dialog);
    document.body.append(overlay);
    cancelButton.focus();
  });
}
