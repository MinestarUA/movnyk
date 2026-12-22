import { useEffect, useState } from "react";

// Dragged text must keep working in the fields, so only file drags are handled.
const hasFiles = (e) => Boolean(e.dataTransfer?.types.includes("Files"));

// The browser opens a file dropped on the page, leaving the app. Captures the
// events first and refuses the file; useFileDrop then accepts it where it can.
export const useFileDropGuard = () => {
  useEffect(() => {
    const refuse = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    const types = ["dragenter", "dragover", "drop"];
    for (const type of types) window.addEventListener(type, refuse, { capture: true });
    return () => {
      for (const type of types) window.removeEventListener(type, refuse, { capture: true });
    };
  }, []);
};

// Passes the first file dropped anywhere in the window to `onFile`. Returns
// whether a file is being dragged over the window now.
const useFileDrop = (onFile, enabled = true) => {
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;
    const handleDragOver = (e) => {
      if (!hasFiles(e)) return;
      e.dataTransfer.dropEffect = "copy";
      setIsDragging(true);
    };
    const handleDragLeave = (e) => {
      // Moving between elements also fires dragleave; only leaving the window has no related target.
      if (e.relatedTarget === null) setIsDragging(false);
    };
    const handleDrop = (e) => {
      if (!hasFiles(e)) return;
      setIsDragging(false);
      const [file] = e.dataTransfer.files;
      if (file) onFile(file);
    };
    window.addEventListener("dragover", handleDragOver);
    window.addEventListener("dragleave", handleDragLeave);
    window.addEventListener("drop", handleDrop);
    return () => {
      window.removeEventListener("dragover", handleDragOver);
      window.removeEventListener("dragleave", handleDragLeave);
      window.removeEventListener("drop", handleDrop);
    };
  }, [onFile, enabled]);

  // A drag that ended while disabled leaves the flag set, so drop it here.
  if (!enabled && isDragging) setIsDragging(false);

  return isDragging;
};

export default useFileDrop;
