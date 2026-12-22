import { useEffect, useState } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

// Esc closes the dialog, Tab stays inside it, and closing hands focus back to
// the button that opened it. Focus starts on the element marked
// data-autofocus or autoFocus, else on the dialog itself, which needs tabIndex={-1}.
const useModalDialog = (dialogRef, onRequestClose, active = true) => {
  // Read during the first render, before autoFocus moves focus into the dialog.
  const [opener] = useState(() => document.activeElement);
  useEffect(() => () => opener?.focus?.(), [opener]);

  useEffect(() => {
    if (!active) return;
    const dialog = dialogRef.current;
    if (!dialog || dialog.contains(document.activeElement)) return;
    (dialog.querySelector("[data-autofocus]") ?? dialog).focus();
  }, [dialogRef, active]);

  // Listens on the window so Esc and Tab also work when a click left focus on the page body.
  useEffect(() => {
    if (!active) return undefined;
    const handleKeyDown = (e) => {
      if (e.isComposing) return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (e.key === "Escape") {
        if (e.repeat) return;
        onRequestClose();
      } else if (e.key === "Tab") {
        const focusable = dialog.querySelectorAll(FOCUSABLE);
        if (focusable.length === 0) {
          e.preventDefault();
          dialog.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const activeEl = document.activeElement;
        const focusIsInside = dialog.contains(activeEl);
        // The dialog itself holds focus right after opening; Shift+Tab from
        // there would otherwise leave for the page behind the backdrop.
        const atStart = activeEl === first || activeEl === dialog;
        if (!focusIsInside || (e.shiftKey && atStart)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (!e.shiftKey && activeEl === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dialogRef, onRequestClose, active]);
};

export default useModalDialog;
