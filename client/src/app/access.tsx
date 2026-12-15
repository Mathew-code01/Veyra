// ============================================================================
// FILE: client/src/app/access.tsx
//
// PURPOSE:
// Loads the authoritative access facts (onboarding progress from the main
// process, account/session state and provider readiness) and exposes the route
// access matrix to the shell.
// ============================================================================

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  loadOnboardingRecord,
  persistOnboardingRecord,
  type OnboardingPersistResult,
} from "@/lib/onboarding";
import { normalizeOnboardingRecord, type OnboardingRecord } from "@shared/onboarding/state";

import {
  evaluateRouteAccess,
  type AccessDecision,
  type AccessFacts,
  type RouteFeature,
} from "./accessPolicy";

interface AccessContextValue {
  readonly loading: boolean;
  readonly onboarding: OnboardingRecord;
  readonly facts: AccessFacts;
  readonly can: (feature: RouteFeature) => AccessDecision;
  readonly saveOnboarding: (
    record: OnboardingRecord,
    options?: { readonly deferActivation?: boolean },
  ) => Promise<OnboardingPersistResult>;
  readonly refresh: () => Promise<void>;
}

const FALLBACK_FACTS: AccessFacts = {
  onboarded: false,
  initialized: true,
  activeProfileId: undefined,
  secureStorageAvailable: false,
  updateRequired: false,
  authenticated: false,
  configuredProviders: 0,
};

const AccessContext = createContext<AccessContextValue | null>(null);

export function AccessProvider({ children }: { readonly children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [onboarding, setOnboarding] = useState<OnboardingRecord>(() =>
    normalizeOnboardingRecord(undefined).record,
  );
  const [facts, setFacts] = useState<AccessFacts>(FALLBACK_FACTS);

  const refresh = useCallback(async () => {
    const loaded = await loadOnboardingRecord();
    setOnboarding(loaded.record);

    let initialized = true;
    let activeProfileId: string | undefined = "local-preview";
    let secureStorageAvailable = false;
    let updateRequired = false;
    let authenticated = false;
    let configuredProviders = 0;
    let executionMode: string | undefined;

    try {
      if (window.veyra?.app?.getAccess) {
        const snapshot = await window.veyra.app.getAccess();
        initialized = snapshot.facts.initialized;
        activeProfileId = snapshot.facts.activeProfileId;
        secureStorageAvailable = snapshot.facts.secureStorageAvailable;
        updateRequired = snapshot.facts.updateRequired;
        if (snapshot.onboarding && !loaded.record.completedAt && snapshot.onboarding.completedAt) {
          // The main process had a completed record that the renderer missed.
          const normalized = normalizeOnboardingRecord(snapshot.onboarding).record;
          setOnboarding(normalized);
        }
      } else {
        activeProfileId = "browser-preview";
      }
    } catch {
      // Keep safe defaults; local features remain usable if the bridge is down.
    }

    try {
      if (window.veyra?.platform?.getState) {
        const state = await window.veyra.platform.getState();
        authenticated = state.authenticated;
      }
    } catch {
      // Signed-out local workspace remains valid.
    }

    try {
      if (window.veyra?.providers?.getStatus) {
        const result = await window.veyra.providers.getStatus();
        if (result.success && result.data) {
          configuredProviders = result.data.providers.filter((provider) => provider.configured).length;
          executionMode = result.data.executionMode;
        }
      }
    } catch {
      // Provider readiness is supplementary to navigation.
    }

    setFacts({
      onboarded: false,
      initialized,
      activeProfileId,
      secureStorageAvailable,
      updateRequired,
      authenticated,
      configuredProviders,
      executionMode,
    });
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const saveOnboarding = useCallback(
    async (
      record: OnboardingRecord,
      options?: { readonly deferActivation?: boolean },
    ): Promise<OnboardingPersistResult> => {
      const normalized = normalizeOnboardingRecord(record).record;
      // Optimistic local state keeps step transitions instant. The final
      // completion is written durably but activated only after the success
      // screen, so EntryGate does not replace the wizard mid-celebration.
      if (!options?.deferActivation) setOnboarding(normalized);
      const result = await persistOnboardingRecord(record);
      if (!options?.deferActivation) setOnboarding(result.record);
      return result;
    },
    [],
  );

  const value = useMemo<AccessContextValue>(() => {
    const effectiveFacts: AccessFacts = {
      ...facts,
      onboarded: Boolean(onboarding.completedAt),
    };
    return {
      loading,
      onboarding,
      facts: effectiveFacts,
      can: (feature) => evaluateRouteAccess(feature, effectiveFacts),
      saveOnboarding,
      refresh,
    };
  }, [facts, loading, onboarding, refresh, saveOnboarding]);

  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>;
}

export function useAccess(): AccessContextValue {
  const context = useContext(AccessContext);
  if (!context) {
    throw new Error("useAccess must be used inside AccessProvider.");
  }
  return context;
}
