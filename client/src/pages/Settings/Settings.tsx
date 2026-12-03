import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { InstallationGuidance } from "@/components/onboarding/InstallationGuidance";
import { PageContainer } from "@/components/layout/PageContainer";
import { useNavigate } from "react-router-dom";
import { Cpu } from "lucide-react";
import { ExternalLink, KeyRound, ShieldCheck } from "lucide-react";

import type {
  ProviderStatus,
  ProvidersGetStatusResult,
} from "../../../../desktop/ipc/providers.ipc";

const PROVIDER_LINKS: Record<string, { keyUrl: string; note: string }> = {
  gemini: { keyUrl: "https://aistudio.google.com/app/apikey", note: "Google AI Studio API key" },
  groq: { keyUrl: "https://console.groq.com/keys", note: "Groq API key" },
  mistral: { keyUrl: "https://console.mistral.ai/api-keys/", note: "Mistral API key" },
  cerebras: { keyUrl: "https://cloud.cerebras.ai/", note: "Cerebras Cloud API key" },
  huggingface: { keyUrl: "https://huggingface.co/settings/tokens", note: "Hugging Face access token" },
  openrouter: { keyUrl: "https://openrouter.ai/settings/keys", note: "OpenRouter API key" },
};

export function Settings() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<ProvidersGetStatusResult>();
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [busyProvider, setBusyProvider] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [selectedModels, setSelectedModels] = useState<Record<string, string>>({});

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
      setMessage(`Credential saved securely for ${provider.name}.`);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Credential save failed.");
    } finally {
      setBusyProvider(undefined);
    }
  };

  const verifyKey = async (provider: ProviderStatus) => {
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
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Credential health check failed.");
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
    if (!modelId || !provider.models.some((model) => model.modelId === modelId)) {
      setError("Choose a model from this provider's supported catalogue.");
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

  return (
    <PageContainer>
      <header className="mb-6 border-b border-[#e7e7ec] pb-5">
        <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#85848f]">Preferences</p>
        <h1 className="mt-1 text-[27px] font-semibold tracking-[-.035em] text-[#292638]">AI & Provider Settings</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-[#777783]">
        Keys are stored locally using OS-backed encryption and never returned to the interface. Connection checks call each provider's authenticated health/model endpoint; they do not run an inference request.
        </p>
      </header>

      <Card className="border-[#e6e2f0] bg-[#f5f3fa] shadow-none">
        <CardContent className="flex items-start gap-3 p-4 text-sm sm:p-5">
          <ShieldCheck className="mt-0.5 shrink-0 text-[#6655bd]" size={18} />
          <p className="leading-6 text-[#595767]">These credentials are device-local and are not synchronized to VEYRA Platform. Requests to external providers remain blocked until the app's explicit external-processing policy is configured. A successful connection check verifies authentication only; it does not enable model execution.</p>
        </CardContent>
      </Card>

      <Card className="mt-4 border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div><h2 className="font-medium">Local model setup</h2><p className="mt-1 text-sm text-[#777783]">Review this device’s detected capabilities, verified model packages and installed models.</p></div>
          <Button variant="outline" onClick={() => navigate("/ai-setup")}><Cpu size={16}/>Hardware & models</Button>
        </CardContent>
      </Card>

      {error && <p role="alert" className="mt-4 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {message && <p role="status" className="mt-4 rounded-[10px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{message}</p>}

      <Card className="mt-4 border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div>
            <h2 className="text-sm font-semibold text-[#302e3b]">Execution mode</h2>
            <p className="mt-1 max-w-2xl text-sm leading-5 text-[#777783]">
              Current preference: {status?.executionMode ?? "loading"}.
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

      <div className="mt-4 grid gap-3">
        {status?.providers.map((provider) => (
          <Card key={provider.providerId} className="border-[#e8e6ef] shadow-[0_8px_24px_-22px_rgba(34,29,57,.35)]">
            <CardContent className="p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2"><KeyRound size={16} className="text-[#6655bd]" /><h2 className="text-sm font-semibold text-[#302e3b]">{provider.name}</h2></div>
                  <p className="mt-1 text-sm text-[#777783]">
                    {provider.configured ? `Credential stored (${provider.maskedKey ?? "****"})` : "No credential stored"}
                  </p>
                </div>
                {PROVIDER_LINKS[provider.providerId] && (
                  <a href={PROVIDER_LINKS[provider.providerId].keyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-[#6252bd] hover:text-[#46379d]">
                    Get a key from {PROVIDER_LINKS[provider.providerId].note} <ExternalLink size={12} />
                  </a>
                )}
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs text-amber-800">
                  Cloud inference disabled
                </span>
              </div>

              <div className="mt-4 flex flex-wrap items-end gap-2">
                <label className="min-w-64 flex-1 text-xs font-medium text-[#777783]">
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
                    className="mt-1.5 h-10 w-full rounded-[9px] border border-[#dedde5] bg-white px-3 text-sm text-[#302e3b] outline-none placeholder:text-[#a0a0a9] focus:border-[#8475d4] focus:ring-2 focus:ring-[#8475d4]/20"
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

              <div className="mt-5">
                <h3 className="text-sm font-medium">Model catalog</h3>
                {provider.models.length ? (
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <label className="min-w-64 flex-1 text-xs font-medium text-[#777783]">Preferred model
                      <select value={selectedModels[provider.providerId] ?? provider.preferredModel ?? ""} onChange={(event) => setSelectedModels((current) => ({ ...current, [provider.providerId]: event.target.value }))} className="mt-1.5 h-10 w-full rounded-[9px] border border-[#dedde5] bg-white px-3 text-sm text-[#302e3b] outline-none focus:border-[#8475d4] focus:ring-2 focus:ring-[#8475d4]/20">
                        <option value="" disabled>Select a supported model</option>
                        {provider.models.map((model) => <option key={model.modelId} value={model.modelId}>{model.displayName} — {model.modelId}</option>)}
                      </select>
                    </label>
                    <Button size="sm" variant="outline" disabled={Boolean(busyProvider) || !provider.models.length} loading={busyProvider === provider.providerId} onClick={() => void savePreferredModel(provider)}>Save model</Button>
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-[#777783]">No catalog entries are registered.</p>
                )}
                <p className="mt-2 text-xs leading-5 text-[#85848f]">
                  Capabilities: {Object.entries(provider.capabilities).filter(([, supported]) => supported).map(([name]) => name).join(", ") || "none reported"}. The list is the app's supported catalogue; access can vary by provider account.
                </p>
              </div>
            </CardContent>
          </Card>
        ))}
        {!status?.providers.length && !error && (
          <Card><CardContent className="p-5 text-sm text-[#777783]">Loading registered providers…</CardContent></Card>
        )}
      </div>

      <div className="mt-6">
        <InstallationGuidance compact />
      </div>
    </PageContainer>
  );
}
