import { useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";

/** Not a photo id: PhotoBrowser, which puts those in the hash, has to leave this one alone */
export const VIEW_HASH = "#view";

/**
 * Gives a fullscreen view its own history entry, so the Back button (or swipe) on a phone closes it
 * instead of leaving the page. Returns the function that closes it from inside.
 */
export function useBackToClose(open: boolean, close: () => void): () => void {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const state = useRef<"idle" | "opening" | "open">("idle");

  useEffect(() => {
    if (open && state.current === "idle") {
      state.current = "opening";
      navigate({ hash: VIEW_HASH }, { preventScrollReset: true });
    }
    if (!open) state.current = "idle";
  }, [open, navigate]);

  useEffect(() => {
    if (state.current === "opening" && hash === VIEW_HASH) state.current = "open";
    else if (state.current === "open" && hash !== VIEW_HASH) { state.current = "idle"; close(); }
  }, [hash, close]);

  return useCallback(() => { if (state.current === "open") navigate(-1); else close(); }, [navigate, close]);
}
