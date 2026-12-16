import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { InstallationGuidance } from "@/components/onboarding/InstallationGuidance";
import { ErrorState } from "@/components/common/ErrorState";
import { PageContainer } from "@/components/layout/PageContainer";
import { friendlyErrorMessage } from "@/lib/errors";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Bot,
  Check,
  ClipboardCopy,
  Cpu,
  ExternalLink,
  FileDown,
  FolderOpen,
  Info,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { PrivacySettings } from "./PrivacySettings";
import { UpdatesSettings } from "./UpdatesSettings";

import type {
  ProviderStatus,
  ProvidersGetStatusResult,
} from "../../../../desktop/ipc/providers.ipc";

const VEYRA_WEBSITE_URL = "https://veyra-al.vercel.app";
const VEYRA_LICENSE_URL = `${VEYRA_WEBSITE_URL}/license`;
const VEYRA_SUPPORT_URL = `${VEYRA_WEBSITE_URL}/contact`;
const VEYRA_RELEASES_URL = "https://github.com/Mathew-code01/Veyra/releases";

const PROVIDER_LINKS: Record<string, { keyUrl: string; note: string }> = {
  gemini: { keyUrl: "https://aistudio.google.com/app/apikey", note: "Google AI Studio API key" },
  groq: { keyUrl: "https://console.groq.com/keys", note: "Groq API key" },
  mistral: { keyUrl: "https://console.mistral.ai/api-keys/", note: "Mistral API key" },
  cerebras: { keyUrl: "https://cloud.cerebras.ai/", note: "Cerebras Cloud API key" },
  huggingface: { keyUrl: "https://huggingface.co/settings/tokens", note: "Hugging Face access token" },
  openrouter: { keyUrl: "https://openrouter.ai/settings/keys", note: "OpenRouter API key" },
};

const EXTERNAL_LINK_CLASS =
  "inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink-soft transition-colors hover:border-brand-line hover:text-brand-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-brand";

type DiagnosticsReport = Awaited<ReturnType<Window["veyra"]["diagnostics"]["getReport"]>>;

/**
 * Support and diagnostics panel.
 *
 * Everything shown here is produced by the main process and already redacted.
 * The panel never asks the renderer for credentials, and it never offers a
 * destructive reset.
 */
function DiagnosticsPanel() {
  const [report, setReport] = useState<DiagnosticsReport>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();

  const loadReport = useCallback(async () => {
    if (!window.veyra?.diagnostics?.getReport) {
      setError("Diagnostics are unavailable in this build. Reinstall VEYRA from the official release page.");
      return;
    }

    setBusy(true);
    setError(undefined);

    try {
      setReport(await window.veyra.diagnostics.getReport());
    } catch (cause) {
      setError(friendlyErrorMessage(cause, "Diagnostics could not be read."));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const saveBundle = async () => {
    if (!window.veyra?.diagnostics?.saveBundle) return;

    setMessage(undefined);
    setError(undefined);

    try {
      const result = await window.veyra.diagnostics.saveBundle();
      setMessage(result.saved ? "Diagnostics saved." : "Save cancelled. Nothing was written.");
    } catch (cause) {
      setError(friendlyErrorMessage(cause, "The diagnostics bundle could not be saved."));
    }
  };

  const openFolder = async () => {
    if (!window.veyra?.diagnostics?.openFolder) return;

    setMessage(undefined);

    try {
      await window.veyra.diagnostics.openFolder();
      setMessage("Opened the diagnostics folder.");
    } catch (cause) {
      setError(friendlyErrorMessage(cause, "The diagnostics folder could not be opened."));
    }
  };

  const copyReport = async () => {
    if (!report?.text) return;

    try {
      await navigator.clipboard.writeText(report.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("The report could not be copied. Use Save diagnostics instead.");
    }
  };

  return (
    <Card>
      <CardContent className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">Diagnostics and support bundle</h3>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-soft">
              A local report of startup timings, database health and recent errors. Passwords, API keys,
              sign-in tokens, documents and interview content are excluded before anything is shown or saved.
            </p>
          </div>
          <Button variant="outline" size="sm" loading={busy} onClick={() => void loadReport()}>
            <RefreshCw size={14} /> Refresh
          </Button>
        </div>

        {report ? (
          <p className="mt-3 text-xs text-ink-faint">
            Startup {report.outcome} · VEYRA {report.version} · {report.text.split("\n").length} lines ·{" "}
            <span className="font-mono">{report.directory}</span>
          </p>
        ) : null}

        {report?.text ? (
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-brand-strong">
              Preview report
            </summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-surface p-3 text-[11px] leading-5 text-ink-soft">
              {report.text}
            </pre>
          </details>
        ) : null}

        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void saveBundle()}>
            <FileDown size={14} /> Save diagnostics
          </Button>
          <Button variant="outline" size="sm" onClick={() => void openFolder()}>
            <FolderOpen size={14} /> Open diagnostics folder
          </Button>
          <Button variant="outline" size="sm" disabled={!report?.text} onClick={() => void copyReport()}>
            {copied ? <Check size={14} /> : <ClipboardCopy size={14} />} {copied ? "Copied" : "Copy report"}
          </Button>
        </div>

        {message ? <p className="mt-3 text-xs text-ink-soft">{message}</p> : null}
        {error ? <p className="mt-3 text-xs text-danger">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

function AboutSettings() {
  const [version, setVersion] = useState("");

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        const current = await window.veyra?.app?.getVersion?.();
        if (active && current) setVersion(current);
      } catch {
        // The app version is optional; the panel still links to the right pages.
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="grid gap-3">
      <Card>
        <CardContent className="p-5">
          <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-ink-faint">
            VEYRA Desktop
          </p>
          <h3 className="mt-1 text-lg font-semibold text-ink">
            {version ? `Version ${version}` : "Version unavailable"}
          </h3>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-soft">
            Privacy-first interview preparation and optional live assistance. This Early Access build is
            distributed unsigned, so Windows may show a SmartScreen warning. Only install a package you
            downloaded from the official release page and verified against its published checksums.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href={VEYRA_WEBSITE_URL} target="_blank" rel="noreferrer" className={EXTERNAL_LINK_CLASS}>
              VEYRA website <ExternalLink size={12} />
            </a>
            <a href={VEYRA_LICENSE_URL} target="_blank" rel="noreferrer" className={EXTERNAL_LINK_CLASS}>
              Licence &amp; third-party notices <ExternalLink size={12} />
            </a>
            <a href={VEYRA_SUPPORT_URL} target="_blank" rel="noreferrer" className={EXTERNAL_LINK_CLASS}>
              Support <ExternalLink size={12} />
            </a>
            <a href={VEYRA_RELEASES_URL} target="_blank" rel="noreferrer" className={EXTERNAL_LINK_CLASS}>
              Release notes <ExternalLink size={12} />
            </a>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-5">
          <h3 className="text-sm font-semibold text-ink">Privacy and capture</h3>
          <p className="mt-1 text-sm leading-6 text-ink-soft">
            Microphone and screen capture are off by default. Everything stays on this device until you
            configure a provider or enable a cloud path. Candidate context is kept separate from AI
            suggestions.
          </p>
        </CardContent>
      </Card>

      <DiagnosticsPanel />
    </div>
  );
}

function AiProviderSettings() {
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
      setError(friendlyErrorMessage(caught, "Could not load provider settings."));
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
      setError(friendlyErrorMessage(caught, "Could not save the key."));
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
      setError(friendlyErrorMessage(caught, "Could not check the provider connection."));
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
      setError(friendlyErrorMessage(caught, "Could not remove the stored key."));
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
      setError(friendlyErrorMessage(caught, "Could not update execution mode."));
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
      setError(friendlyErrorMessage(caught, "Could not save the preferred model."));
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
          request.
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
        <ErrorState
          title="Provider settings"
          message={error}
          compact
          onRetry={() => void refresh()}
          retryLabel="Reload providers"
        />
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
              Current preference: <span className="font-medium text-ink">{status?.executionMode ?? "Checking…"}</span>.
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
                {provider.models.length ? (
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
                          Select a supported model
                        </option>
                        {provider.models.map((model) => (
                          <option key={model.modelId} value={model.modelId}>
                            {model.displayName} — {model.modelId}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={Boolean(busyProvider) || !provider.models.length}
                      loading={busyProvider === provider.providerId}
                      onClick={() => void savePreferredModel(provider)}
                    >
                      Save model
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-ink-soft">No catalog entries are registered.</p>
                )}
                <p className="mt-2 text-xs leading-5 text-ink-faint">
                  Capabilities:{" "}
                  {Object.entries(provider.capabilities)
                    .filter(([, supported]) => supported)
                    .map(([name]) => name)
                    .join(", ") || "none reported"}
                  . The list is the app&apos;s supported catalogue; access can vary by provider account.
                </p>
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
    id: "privacy",
    label: "Privacy & permissions",
    description: "Capture, microphone and screen access",
    icon: ShieldCheck,
  },
  {
    id: "updates",
    label: "Updates",
    description: "Release channel and installs",
    icon: RefreshCw,
  },
  {
    id: "about",
    label: "About & support",
    description: "Version, licence and help",
    icon: Info,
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

        <section aria-label="Settings content" className="min-w-0">
          {section === "ai" && <AiProviderSettings />}
          {section === "privacy" && <PrivacySettings />}
          {section === "updates" && <UpdatesSettings />}
          {section === "about" && <AboutSettings />}
        </section>
      </div>
    </PageContainer>
  );
}
