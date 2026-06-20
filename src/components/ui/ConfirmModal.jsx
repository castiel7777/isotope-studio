import { useEffect } from "react";

import "./ConfirmModal.css";

function ConfirmModal({
  open,
  title,
  message,
  confirmText = "დადასტურება",
  cancelText = "გაუქმება",
  onConfirm,
  onCancel,
  isProcessing = false,
  variant = "danger"
}) {
  useEffect(() => {
    if (!open) {
      return undefined;
    }

    function handleEscape(event) {
      if (event.key === "Escape" && !isProcessing) {
        onCancel?.();
      }
    }

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [open, onCancel, isProcessing]);

  if (!open) {
    return null;
  }

  return (
    <div className="confirm-modal-backdrop" role="presentation" onClick={() => !isProcessing && onCancel?.()}>
      <section
        className="confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title || "confirmation"}
        onClick={(event) => event.stopPropagation()}
      >
        <h3>{title || "დადასტურება"}</h3>
        <p>{message || "დარწმუნებული ხართ?"}</p>

        <div className="confirm-modal-actions">
          <button type="button" onClick={onCancel} disabled={isProcessing}>
            {cancelText}
          </button>
          <button
            type="button"
            className={variant === "danger" ? "danger" : "primary"}
            onClick={onConfirm}
            disabled={isProcessing}
          >
            {isProcessing ? "იტვირთება..." : confirmText}
          </button>
        </div>
      </section>
    </div>
  );
}

export default ConfirmModal;
