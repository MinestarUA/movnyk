import { useId, useRef } from "react";
import CloseButton from "./CloseButton";
import useModalDialog from "./useModalDialog";

const ConfirmDialog = ({
  title,
  message,
  confirmLabel = "Підтвердити",
  cancelLabel = "Скасувати",
  tone = "primary",
  onConfirm,
  onCancel,
}) => {
  const dialogRef = useRef(null);
  const titleId = useId();
  const messageId = useId();
  useModalDialog(dialogRef, onCancel);

  const isDestructive = tone === "error";
  const confirmBtnClass = `btn btn-sm ${isDestructive ? "btn-error" : "btn-primary"}`;

  return (
    <div
      className="fixed inset-0 z-[4000] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm animate-fade-in"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onClick={(e) => {
        e.stopPropagation();
        onCancel();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-sm rounded-box border border-base-content/15 bg-base-200 p-6 shadow-2xl focus:outline-none animate-fade-in-scale"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <h3 id={titleId} className="text-base font-bold text-base-content">
            {title}
          </h3>
          <CloseButton onClick={onCancel} />
        </div>
        <p id={messageId} className="text-sm leading-relaxed text-base-content/75">
          {message}
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button type="button" className="btn btn-sm btn-ghost" onClick={onCancel} data-autofocus={isDestructive || undefined}>
            {cancelLabel}
          </button>
          <button type="button" className={confirmBtnClass} onClick={onConfirm} data-autofocus={!isDestructive || undefined}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ConfirmDialog;
