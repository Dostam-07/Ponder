import { useEffect, useState } from "react";
import { api } from "../lib/api";

export interface Preflight {
  online: boolean;
  /** null until health answers (or when offline) */
  ollamaReachable: boolean | null;
  openrouterKeyed: boolean;
}

/**
 * Offline + local model preflight (P2.3). Honest states only: "unknown" until the
 * local health endpoint answers, and the banner says what to run rather than
 * letting generation fail silently later.
 */
export function usePreflight(): Preflight {
  const [online, setOnline] = useState(navigator.onLine);
  const [ollamaReachable, setOllamaReachable] = useState<boolean | null>(null);
  const [openrouterKeyed, setOpenrouterKeyed] = useState(false);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  useEffect(() => {
    if (!online) return;
    let alive = true;
    const check = () => {
      api
        .health()
        .then((h) => {
          if (!alive) return;
          setOllamaReachable(!!h.ollama_reachable);
          setOpenrouterKeyed(!!h.openrouter_keyed);
        })
        .catch(() => {
          if (alive) setOllamaReachable(null);
        });
    };
    check();
    const timer = window.setInterval(check, 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [online]);

  return { online, ollamaReachable, openrouterKeyed };
}
