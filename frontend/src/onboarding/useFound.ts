import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type { ProviderSignIn } from "../types/api";

export const OLLAMA_URL = "http://127.0.0.1:11434/v1";

export type CliApp = "claude" | "codex" | "gemini";
export const CLI_APPS: CliApp[] = ["claude", "codex", "gemini"];

export interface Found {
  /** Missing while still being checked. */
  apps: Partial<Record<CliApp, ProviderSignIn>>;
  /** Ollama's models, null when it isn't running, undefined while being checked. */
  ollama: string[] | null | undefined;
}

/** What is already on this Mac. Looks again when the window comes back to the front, because
 *  that is when someone returns from installing or signing in. */
export function useFound(): Found & { refresh: () => void } {
  const [found, setFound] = useState<Found>({ apps: {}, ollama: undefined });

  const refresh = useCallback(() => {
    for (const app of CLI_APPS) {
      api
        .getSignIn(app)
        .then((status) => setFound((prev) => ({ ...prev, apps: { ...prev.apps, [app]: status } })))
        .catch(() => undefined);
    }
    api
      .testAdhocEndpoint({ base_url: OLLAMA_URL })
      .then((result) => setFound((prev) => ({ ...prev, ollama: result.ok ? result.models : null })))
      .catch(() => setFound((prev) => ({ ...prev, ollama: null })));
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  return { ...found, refresh };
}
