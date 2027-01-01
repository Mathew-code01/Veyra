import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { InstallationGuidance } from "@/components/onboarding/InstallationGuidance";
import { PageContainer } from "@/components/layout/PageContainer";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Bot, Cpu, ExternalLink, KeyRound, RefreshCw, ShieldCheck, Sparkles } from "lucide-react";

import { UpdatesSettings } from "./UpdatesSettings";

import type {
  ProviderStatus,
  ProvidersGetStatusResult,
} from "../../../../desktop/ipc/providers.ipc";

const PROVIDER_LINKS: Record<string, { keyUrl: string; note: string }> = {
  openai: { keyUrl: "https://platform.openai.com/api-keys", note: "OpenAI API key" },
  anthropic: { keyUrl: "https://console.anthropic.com/settings/keys", note: "Anthropic API key" },
  gemini: { keyUrl: "https://aistudio.google.com/app/apikey", note: "Google AI Studio API key" },
  groq: { keyUrl: "https://console.groq.com/keys", note: "Groq API key" },
  mistral: { keyUrl: "https://console.mistral.ai/api-keys/", note: "Mistral API key" },
  cerebras: { keyUrl: "https://cloud.cerebras.ai/", note: "Cerebras Cloud API key" },
  huggingface: { keyUrl: "https://huggingface.co/settings/tokens", note: "Hugging Face access token" },
  openrouter: { keyUrl: "https://openrouter.ai/settings/keys", note: "OpenRouter API key" },
};

function AiProviderSettings() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<ProvidersGetStatusResult>();
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [busyProvider, setBusyProvider] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [selectedModels, setSelectedModels] = useState<Record<string, string>>({});
  const [modelCatalogs, setModelCatalogs] = useState<Record<string, { models: ProviderStatus["models"]; warning?: string }>>({});

  const refresh = useCallback(async () => {
    setError(undefined);
    if (!window.veyra?.providers?.getStatus) {
      setError("VEYRA Desktop is required for provider settings.");
      return;
    }
    try {
      const result = await window.veyra.providers.getStatus();
      if (!result.success || !result.data) {
        throw new Error(result.error?.message ?? "Could not load provider settings.");
      }
      setStatus(result.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load provider settings.");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const saveKey = async (provider: ProviderStatus) => {
    const secret = secrets[provider.providerId]?.trim();
    if (!secret) {
      setError("Enter a key before saving.");
      return;
    }
    setBusyProvider(provider.providerId);
    setError(undefined);
    setMessage(undefined);
    try {
      const result = await window.veyra.providers.saveCredential({
        providerId: provider.providerId,
        secret,
      });
      if (!result.success) {
        throw new Error(result.error?.message ?? "Could not save the key.");
      }
      setSecrets((current) => ({ ...current, [provider.providerId]: "" }));
      setMessage(result.data?.validated
        ? `Credential saved securely and validated for ${provider.name}.`
        : `Credential saved securely for ${provider.name}.`);
      await refresh();
      await refreshModels({ ...provider, configured: true }, false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Credential save failed.");
    } finally {
      setBusyProvider(undefined);
    }
  };

  const verifyKey = async (provider: ProviderStatus): Promise<boolean> => {
    setBusyProvider(provider.providerId);
    setError(undefined);
    setMessage(undefined);
    try {
      const result = await window.veyra.providers.verifyCredential({
        providerId: provider.providerId,
      });
      if (!result.success || !result.data) {
        throw new Error(result.error?.message ?? "Credential health check failed.");
      }
      const health = result.data;
      setMessage(
        `${provider.name}: ${health.status}${health.latencyMs === undefined ? "" : ` (${health.latencyMs} ms)`}${health.error ? ` — ${health.error}` : ""}.`,
      );
      return health.verified;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Credential health check failed.");
      return false;
    } finally {
      setBusyProvider(undefined);
    }
  };

  const removeKey = async (provider: ProviderStatus) => {
    setBusyProvider(provider.providerId);
    setError(undefined);
    setMessage(undefined);
    try {
      const result = await window.veyra.providers.deleteCredential({
        providerId: provider.providerId,
      });
      if (!result.success) {
        throw new Error(result.error?.message ?? "Could not delete the credential.");
      }
      setModelCatalogs((current) => {
        const next = { ...current };
        delete next[provider.providerId];
        return next;
      });
      setMessage(`Stored credential removed for ${provider.name}.`);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Credential deletion failed.");
    } finally {
      setBusyProvider(undefined);
    }
  };

  const setLocalOnly = async () => {
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const result = await window.veyra.providers.setExecutionMode({
        mode: "local-only",
      });
      if (!result.success) {
        throw new Error(result.error?.message ?? "Could not set local-only mode.");
      }
      setMessage("Execution mode is set to local-only.");
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update execution mode.");
    } finally {
      setBusy(false);
    }
  };

  const savePreferredModel = async (provider: ProviderStatus) => {
    const modelId = selectedModels[provider.providerId] ?? provider.preferredModel ?? "";
    const models = modelCatalogs[provider.providerId]?.models ?? provider.models;
    if (!modelId || !models.some((model) => model.modelId === modelId && model.selectable)) {
      setError("Refresh this provider's models and choose one currently available to the account and supported by VEYRA.");
      return;
    }
    setBusyProvider(provider.providerId);
    setError(undefined);
    setMessage(undefined);
    try {
      const result = await window.veyra.providers.setPreferredModel({ providerId: provider.providerId, modelId });
      if (!result.success) throw new Error(result.error?.message ?? "Could not save the preferred model.");
      setMessage(`${provider.name} model preference saved.`);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the preferred model.");
    } finally {
      setBusyProvider(undefined);
    }
  };

  const refreshModels = async (
    provider: ProviderStatus,
    forceRefresh = true,
  ) => {
    setBusyProvider(provider.providerId);
    setError(undefined);
    setMessage(undefined);
    try {
      const result = await window.veyra.providers.listModels({
        providerId: provider.providerId,
        refresh: forceRefresh,
      });
      if (!result.success || !result.data) {
        throw new Error(result.error?.message ?? "Could not refresh provider models.");
      }
      setModelCatalogs((current) => ({
        ...current,
        [provider.providerId]: {
          models: result.data!.models,
          warning: result.data!.warning,
        },
      }));
      const available = result.data.models.filter((model) => model.selectable).length;
      setMessage(
        result.data.warning ??
          `${provider.name}: discovered ${available} model(s) available to this account and supported by VEYRA.`,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not refresh provider models.");
    } finally {
      setBusyProvider(undefined);
    }
  };

  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-lg font-semibold tracking-[-0.02em] text-ink">AI &amp; provider settings</h2>
        <p className="mt-1 max-w-3xl text-sm leading-6 text-ink-soft">
          Keys are stored locally using OS-backed encryption and never returned to the interface. Connection
          checks call each provider&apos;s authenticated health/model endpoint; they do not run an inference
          request. ChatGPT, Claude, and Gemini consumer subscriptions do not include API credits. API access may
          require separate billing or prepaid credits. Some providers offer free tiers or trial credits; availability
          and limits depend on the provider and account. VEYRA does not control provider pricing.
        </p>
      </header>

      <Card className="border-brand-line bg-surface-tint shadow-none">
        <CardContent className="flex items-start gap-3 p-4 text-sm sm:p-5">
          <ShieldCheck className="mt-0.5 shrink-0 text-brand-strong" size={18} />
          <p className="leading-6 text-ink-soft">
            These credentials are device-local and are not synchronized to VEYRA Platform. Requests to external providers remain blocked until the app's explicit external-processing policy is configured. A successful connection check verifies authentication only; it does not enable model execution.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div>
            <h3 className="font-medium text-ink">Local model setup</h3>
            <p className="mt-1 text-sm text-ink-soft">Review this device’s detected capabilities, verified model packages and installed models.</p>
          </div>
          <Button variant="outline" onClick={() => navigate("/ai-setup")}>
            <Cpu size={16} /> Hardware &amp; models
          </Button>
        </CardContent>
      </Card>

      {error && (
        <p role="alert" className="rounded-[10px] border border-[#f2d3d3] bg-danger-surface px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="rounded-[10px] border border-[#cfe9dc] bg-success-surface px-4 py-3 text-sm text-success">
          {message}
        </p>
      )}

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div>
            <h3 className="text-sm font-semibold text-ink">Execution mode</h3>
            <p className="mt-1 max-w-2xl text-sm leading-5 text-ink-soft">
              Current preference: <span className="font-medium text-ink">{status?.executionMode ?? "loading"}</span>.
              Cloud inference remains disabled until user consent, model pricing and durable quota policy are configured.
            </p>
          </div>
          <Button
            variant="outline"
            disabled={busy || status?.executionMode === "local-only"}
            onClick={() => void setLocalOnly()}
          >
            Use local-only
          </Button>
        </CardContent>
      </Card>

      <div className="grid gap-3">
        {status?.providers.map((provider) => (
          <Card key={provider.providerId}>
            <CardContent className="p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <KeyRound size={16} className="text-brand-strong" />
                    <h3 className="text-sm font-semibold text-ink">{provider.name}</h3>
                  </div>
                  <p className="mt-1 text-sm text-ink-soft">
                    {provider.configured ? `Credential stored (${provider.maskedKey ?? "****"})` : "No credential stored"}
                  </p>
                </div>
                {PROVIDER_LINKS[provider.providerId] && (
                  <a
                    href={PROVIDER_LINKS[provider.providerId].keyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand-strong hover:text-brand"
                  >
                    Get a key from {PROVIDER_LINKS[provider.providerId].note} <ExternalLink size={12} />
                  </a>
                )}
                <span className="rounded-full border border-[#f0dfb4] bg-warning-surface px-2.5 py-1 text-xs font-medium text-warning">
                  Cloud inference disabled
                </span>
              </div>

              <div className="mt-4 flex flex-wrap items-end gap-2">
                <label className="min-w-64 flex-1 text-xs font-medium text-ink-soft">
                  Provider API key
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={secrets[provider.providerId] ?? ""}
                    onChange={(event) =>
                      setSecrets((current) => ({
                        ...current,
                        [provider.providerId]: event.target.value,
                      }))
                    }
                    className="veyra-input mt-1.5 px-3"
                    placeholder="Key is sent only to the main process"
                  />
                </label>
                <Button
                  size="sm"
                  loading={busyProvider === provider.providerId}
                  disabled={Boolean(busyProvider)}
                  onClick={() => void saveKey(provider)}
                >
                  Save key
                </Button>
                {provider.configured && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyProvider === provider.providerId}
                      disabled={Boolean(busyProvider)}
                      onClick={() => void verifyKey(provider)}
                    >
                      Check connection
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={Boolean(busyProvider)}
                      onClick={() => void removeKey(provider)}
                    >
                      Remove key
                    </Button>
                  </>
                )}
              </div>

              <div className="mt-5 border-t border-line pt-4">
                <h4 className="text-sm font-medium text-ink">Model catalog</h4>
                {(() => {
                  const models = modelCatalogs[provider.providerId]?.models ?? provider.models;
                  return models.length ? (
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <label className="min-w-64 flex-1 text-xs font-medium text-ink-soft">
                      Preferred model
                      <select
                        value={selectedModels[provider.providerId] ?? provider.preferredModel ?? ""}
                        onChange={(event) =>
                          setSelectedModels((current) => ({
                            ...current,
                            [provider.providerId]: event.target.value,
                          }))
                        }
                        className="veyra-input mt-1.5 px-3"
                      >
                        <option value="" disabled>
                          Refresh models to confirm account availability
                        </option>
                        {models.map((model) => (
                          <option key={model.modelId} value={model.modelId} disabled={!model.selectable}>
                            {model.displayName} — {model.modelId}
                            {model.lifecycle === "retired"
                              ? " (retired)"
                              : model.lifecycle === "deprecated"
                                ? " (deprecated)"
                                : model.accountAvailability === "unknown"
                                  ? " (availability unknown)"
                                  : model.accountAvailability === "not_available"
                                    ? " (not available to account)"
                                    : !model.selectable
                                      ? " (capability not verified)"
                                      : ""}
                            {model.contextWindow ? ` · ${model.contextWindow.toLocaleString()} context` : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(busyProvider) || !provider.configured}
                      loading={busyProvider === provider.providerId}
                      onClick={() => void refreshModels(provider)}
                    >
                      <RefreshCw size={14} /> Refresh models
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(busyProvider) || !models.some((model) => model.selectable)}
                      loading={busyProvider === provider.providerId}
                      onClick={() => void savePreferredModel(provider)}
                    >
                      Save model
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-ink-soft">No catalog entries are registered.</p>
                );
                })()}
                {modelCatalogs[provider.providerId]?.warning && (
                  <p role="status" className="mt-2 text-xs text-warning">{modelCatalogs[provider.providerId]?.warning}</p>
                )}
                {provider.preferredModel &&
                  modelCatalogs[provider.providerId]?.models.find(
                    (model) => model.modelId === provider.preferredModel,
                  )?.accountAvailability === "not_available" && (
                    <p role="status" className="mt-2 text-xs text-warning">
                      The saved model is not listed for this account. VEYRA has kept your selection unchanged; refresh and choose another supported model if you want to change it.
                    </p>
                  )}
                {provider.preferredModel &&
                  (modelCatalogs[provider.providerId]?.models ?? provider.models).find(
                    (model) => model.modelId === provider.preferredModel,
                  )?.lifecycle === "retired" && (
                    <p role="alert" className="mt-2 text-xs leading-5 text-warning">
                      The saved model has been retired. Refresh the catalogue and select another available model; VEYRA will not switch models or providers automatically.
                    </p>
                  )}
                {(() => {
                  const models = modelCatalogs[provider.providerId]?.models ?? provider.models;
                  const selectedModelId =
                    selectedModels[provider.providerId] ?? provider.preferredModel;
                  const model = models.find(
                    (candidate) => candidate.modelId === selectedModelId,
                  );
                  if (!model) return null;
                  return (
                    <p className="mt-2 text-xs leading-5 text-ink-soft">
                      Selected model: {model.capabilities.text ? "supports VEYRA text interview workflows" : "text compatibility not verified"}
                      {model.capabilities.streaming ? ", streaming" : ""}
                      {model.capabilities.vision ? ", image input" : ""}
                      {model.capabilities.structuredOutput ? ", structured output" : ""}
                      {model.capabilities.toolCalling ? ", tool calling" : ""}
                      {model.contextWindow
                        ? `, ${model.contextWindow.toLocaleString()}-token context`
                        : ""}
                      {model.lifecycle === "deprecated"
                        ? `; provider marks this model deprecated${model.retirementDate ? ` (retirement ${model.retirementDate})` : ""}`
                        : ""}
                      .
                    </p>
                  );
                })()}
                {(modelCatalogs[provider.providerId]?.models ?? provider.models)
                  .find(
                    (model) =>
                      model.modelId ===
                      (selectedModels[provider.providerId] ?? provider.preferredModel),
                  )
                  ?.limitations?.map((limitation) => (
                    <p key={limitation} className="mt-1 text-xs leading-5 text-warning">
                      {limitation}
                    </p>
                  ))}
                <p className="mt-2 text-xs leading-5 text-ink-faint">
                  Capabilities:{" "}
                  {Object.entries(provider.capabilities)
                    .filter(([, supported]) => supported)
                    .map(([name]) => name)
                    .join(", ") || "none reported"}
                  . Account availability is checked when you refresh. Newly discovered models remain unavailable for selection until VEYRA has verified their capabilities and request compatibility.
                </p>
                {(modelCatalogs[provider.providerId]?.models ?? provider.models).some(
                  (model) => model.lifecycle === "deprecated",
                ) && (
                  <p role="status" className="mt-2 text-xs text-warning">
                    A deprecated model may be retired by its provider. VEYRA will keep your choice and will not switch to another model automatically.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
        {!status?.providers.length && !error && (
          <Card>
            <CardContent className="p-5 text-sm text-ink-soft">Loading registered providers…</CardContent>
          </Card>
        )}
      </div>

      <div>
        <InstallationGuidance compact />
      </div>
    </div>
  );
}

const SECTIONS = [
  {
    id: "ai",
    label: "AI & providers",
    description: "Models, keys and execution mode",
    icon: Bot,
  },
  {
    id: "updates",
    label: "Updates",
    description: "Release channel and installs",
    icon: RefreshCw,
  },
] as const;

type SettingsSection = (typeof SECTIONS)[number]["id"];

export function Settings() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("section");
  const section: SettingsSection = SECTIONS.some((item) => item.id === requested)
    ? (requested as SettingsSection)
    : "ai";

  const select = (next: SettingsSection) => {
    const updated = new URLSearchParams(params);
    updated.set("section", next);
    setParams(updated, { replace: true });
  };

  return (
    <PageContainer className="space-y-6 py-6 sm:py-7">
      <header className="border-b border-[#e7e7ec] pb-5">
        <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#85848f]">Preferences</p>
        <h1 className="mt-1 text-[27px] font-semibold tracking-[-.035em] text-[#292638]">Settings</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-[#777783]">
          Everything that affects how VEYRA runs on this device, in one place.
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-[236px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="lg:sticky lg:top-[76px] lg:self-start">
          <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
            {SECTIONS.map((item) => {
              const Icon = item.icon;
              const active = item.id === section;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => select(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-w-[190px] items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors lg:min-w-0 ${
                    active
                      ? "border-brand-line bg-brand-soft text-brand-strong"
                      : "border-line bg-surface text-ink-soft hover:border-line-strong hover:text-ink"
                  }`}
                >
                  <span
                    className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
                      active ? "bg-surface text-brand-strong" : "bg-surface-soft text-ink-soft"
                    }`}
                  >
                    <Icon size={16} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold">{item.label}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-ink-faint">{item.description}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 hidden rounded-xl border border-line bg-surface-soft p-3 lg:block">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
              <Sparkles size={12} className="text-brand-strong" /> Desktop app
            </p>
            <p className="mt-1 text-[11px] leading-5 text-ink-faint">
              Local-first by default. Nothing leaves this device until you configure a provider or enable a
              cloud path.
            </p>
          </div>
        </nav>

        <section key={section} aria-label="Settings content" className="veyra-tab-panel min-w-0">
          {section === "ai" && <AiProviderSettings />}
          {section === "updates" && <UpdatesSettings />}
        </section>
      </div>
    </PageContainer>
  );
}
