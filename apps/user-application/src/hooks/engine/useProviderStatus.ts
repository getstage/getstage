import { useCallback, useEffect, useMemo } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ProviderId,
  ProviderListResponse,
  ProviderStatusRecord,
} from "@stage/data-ops/contracts";
import { resolveProviderStatusSnapshot } from "@/lib/engine/providerPreflight";
import { engineQueryKeys } from "./queryKeys";
import { useDesktopBridge } from "../useDesktopBridge";

const ENGINE_UNAVAILABLE_MESSAGE = "Stage Engine is unavailable. Refresh to check this provider.";

const FALLBACK_PROVIDER_LIST: ProviderListResponse = {
  apiVersion: "v1",
  providers: [
    unavailableProvider("claude", "Claude"),
    unavailableProvider("codex", "Codex"),
  ],
};

function unavailableProvider(id: ProviderId, label: string): ProviderStatusRecord {
  return {
    id,
    label,
    kind: "cli",
    installed: true,
    authenticated: false,
    authStatus: "unknown",
    enabled: true,
    version: null,
    status: "error",
    updateAvailable: null,
    updateStatus: "idle",
    checkedAt: 0,
    models: [],
    setupHint: ENGINE_UNAVAILABLE_MESSAGE,
    message: ENGINE_UNAVAILABLE_MESSAGE,
    error: {
      code: "io_error",
      message: ENGINE_UNAVAILABLE_MESSAGE,
      providerId: id,
      retryable: true,
    },
  };
}

export function useProviderStatus() {
  const desktop = useDesktopBridge();

  const query = useQuery({
    queryKey: engineQueryKeys.providers(),
    queryFn: () => desktop.engine.listProviders(),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const snapshot = useMemo(
    () =>
      resolveProviderStatusSnapshot({
        data: query.data,
        isError: query.isError,
      }),
    [query.data, query.isError],
  );

  const providerList = query.data ?? FALLBACK_PROVIDER_LIST;

  return { ...query, providerList, snapshot };
}

export function useProviderUpdate() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: engineQueryKeys.providerUpdate(),
    mutationFn: async (providerId: ProviderId) => {
      return desktop.engine.updateProvider(providerId);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: engineQueryKeys.providers() });
    },
  });
}

export function useProviderUpdates() {
  const { providerList } = useProviderStatus();
  const providerUpdate = useProviderUpdate();
  // Global, so leaving Integrations during a long download keeps "Updating…" and blocks a second start.
  const isUpdating = useIsMutating({ mutationKey: engineQueryKeys.providerUpdate() }) > 0;

  const providersWithUpdates = useMemo(
    () => providerList.providers.filter((provider) => provider.updateAvailable === true),
    [providerList.providers],
  );

  const updateAll = useCallback(
    async (hooks?: {
      onStart?: (providerLabel: string) => void;
      onResult?: (
        providerLabel: string,
        result: Awaited<ReturnType<typeof providerUpdate.mutateAsync>>,
      ) => void;
    }) => {
      for (const provider of providersWithUpdates) {
        hooks?.onStart?.(provider.label);
        const result = await providerUpdate.mutateAsync(provider.id);
        hooks?.onResult?.(provider.label, result);
        if (result.status === "failed") {
          throw new Error(
            result.error?.detail ??
              result.error?.message ??
              result.message ??
              `Could not update ${provider.label}.`,
          );
        }
      }
    },
    [providersWithUpdates, providerUpdate],
  );

  return {
    providersWithUpdates,
    isUpdating,
    updateAll,
  };
}

/** While a Claude/Codex setup screen is open: install and log in for the user, and check until it's ready. */
export function useProviderCliAutoSetup(providerId: ProviderId | null, ready: boolean) {
  const desktop = useDesktopBridge();
  const { refetch } = useProviderStatus();
  useEffect(() => {
    if (!providerId || ready) return;
    let stopped = false;
    let timer: number | undefined;
    // The plain status check (no update check), the next one only after the last has finished.
    const check = async () => {
      await refetch();
      if (!stopped) timer = window.setTimeout(() => void check(), 3000);
    };
    // On failure the screen keeps its manual steps.
    void desktop.engine.setUpProvider(providerId).catch(() => undefined).finally(() => void check());
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [desktop, providerId, ready, refetch]);
}

export function useProviderRefresh() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => desktop.engine.refreshProviders(),
    onSuccess: (response) => {
      queryClient.setQueryData(engineQueryKeys.providers(), response);
    },
  });
}
