import { createPortal } from "react-dom";

// Rendered into the body: a filtered or clipped ancestor would confine the fixed overlay.
const FileDropOverlay = ({ children }) =>
  createPortal(
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-4 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-accent-pink bg-base-100/85 px-4 text-center backdrop-blur-sm animate-fade-in"
    >
      <div className="flex flex-col items-center gap-3">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/15 text-accent-pink">
          <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 16.5V9m0 0L8.25 12.75M12 9l3.75 3.75" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 15.75V18a2.25 2.25 0 002.25 2.25h13.5A2.25 2.25 0 0021 18v-2.25" />
          </svg>
        </div>
        <p className="text-xl font-semibold text-base-content">{children}</p>
      </div>
    </div>,
    document.body
  );

export default FileDropOverlay;
