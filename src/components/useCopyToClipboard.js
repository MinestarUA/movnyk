import { useCallback } from "react";
import { useToast } from "./Toast";

// Resolves to whether the text was copied; a failure, including a missing
// navigator.clipboard, is reported to the user here.
const useCopyToClipboard = () => {
  const toast = useToast();
  return useCallback(
    async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {
        console.error("Clipboard write failed:", error);
        toast("Не вдалося скопіювати до буфера обміну.", "error");
        return false;
      }
    },
    [toast]
  );
};

export default useCopyToClipboard;
