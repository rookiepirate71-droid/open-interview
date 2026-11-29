import { useState } from "react";
import type {
  DesktopApi,
  ProviderProfileView,
} from "../../../../../packages/shared/src/desktopApi";
import { Button, Field, Notice } from "./components";
import { providerPresets } from "./providerPresets";

type ProviderProfileInput = Parameters<DesktopApi["saveProvider"]>[0]["profile"];

function isLoopback(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]"
  );
}

function providerId(
  label: string,
  family: string,
  providers: ProviderProfileView[],
): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || family;
  const taken = new Set(providers.map((provider) => provider.id));
  if (!taken.has(base)) return base;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base}-${suffix}`.slice(0, 64);
    if (!taken.has(candidate)) return candidate;
  }
  return `${base.slice(0, 57)}-${taken.size}`;
}

/**
 * Quick-add form for the external providers. It lives in Setup so a new
 * install can be brought online without hunting through Settings, and it uses
 * the same write-only key path as the full Settings form.
 */
export function ProviderSetup({
  api,
  providers,
  onProviders,
  keychainReady,
  workspaceLocalOnly,
}: {
  api: DesktopApi;
  providers: ProviderProfileView[];
  onProviders: (providers: ProviderProfileView[]) => void;
  keychainReady: boolean;
  workspaceLocalOnly: boolean;
}) {
  const first = providerPresets[0]!;
  const [presetId, setPresetId] = useState(first.id);
  const [label, setLabel] = useState(first.label);
  const [baseUrl, setBaseUrl] = useState(first.baseUrl);
  const [model, setModel] = useState(first.model);
  const [key, setKey] = useState("");
  const [note, setNote] = useState<string>();
  const [saving, setSaving] = useState(false);
  const preset = providerPresets.find((entry) => entry.id === presetId) ?? first;

  function choosePreset(id: string) {
    const next = providerPresets.find((entry) => entry.id === id) ?? first;
    setPresetId(next.id);
    setLabel(next.label);
    setBaseUrl(next.baseUrl);
    setModel(next.model);
    setKey("");
    setNote(undefined);
  }

  async function save() {
    if (!label.trim()) {
      setNote("Give the provider a name.");
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(baseUrl.trim());
    } catch {
      setNote("Base URL must be a valid HTTPS URL.");
      return;
    }
    const loopback = isLoopback(parsed.hostname);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
      setNote("Base URL must use HTTPS. Plain HTTP is only allowed for loopback.");
      return;
    }
    if (!loopback && !key.trim()) {
      setNote("Add the provider's API key. It is stored in the OS keychain.");
      return;
    }
    if (key.trim() && !keychainReady) {
      setNote("This device has no OS keychain, so a cloud key cannot be stored.");
      return;
    }

    const speech = preset.kind === "speech";
    const profile: ProviderProfileInput = {
      id: providerId(label.trim(), preset.family, providers),
      family: preset.family,
      label: label.trim(),
      baseUrl: parsed.toString(),
      capabilities: speech
        ? { stt: true, tts: true, structuredOutput: "none", streaming: false }
        : { llm: true, structuredOutput: "schema", streaming: true },
      models:
        speech || !model.trim()
          ? {}
          : { interviewer: model.trim(), evaluator: model.trim() },
      dataLeavesDevice: !loopback,
    };

    setSaving(true);
    setNote(undefined);
    try {
      await api.saveProvider({
        profile,
        ...(key.trim() ? { key: key.trim() } : {}),
      });
      onProviders(await api.listProviders());
      setKey("");
      setNote(
        workspaceLocalOnly
          ? "Saved. It stays stored but unselected because this workspace is local-only."
          : "Saved. It is selected before the local fallback on the next turn.",
      );
    } catch (error) {
      setNote(error instanceof Error ? error.message : "Could not save the provider.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="provider-setup">
      <h3>External providers</h3>
      <p className="muted">
        OpenAI/ChatGPT, OpenRouter, OpenCode, Sarvam and Gnani. The key is stored
        in the OS keychain. External providers are used only when the workspace
        allows them; local Ollama, Whisper and Piper stay as the fallback.
        Gnani uses Prisma for speech recognition and Timbre for speech output.
      </p>
      {workspaceLocalOnly && (
        <Notice tone="warn">
          This workspace is local-only. Set <code>localOnly</code> to{" "}
          <code>false</code> in <code>workspace.json</code> and restart to
          select the saved provider.
        </Notice>
      )}
      <div className="button-row provider-presets">
        {providerPresets.map((entry) => (
          <Button
            key={entry.id}
            variant={entry.id === preset.id ? "primary" : "secondary"}
            onClick={() => choosePreset(entry.id)}
            disabled={saving}
          >
            {entry.label}
          </Button>
        ))}
      </div>
      <p className="muted">{preset.description}</p>
      <Field label="Name" htmlFor="setup-provider-label">
        <input
          className="input"
          id="setup-provider-label"
          value={label}
          maxLength={120}
          onChange={(event) => setLabel(event.target.value)}
          disabled={saving}
        />
      </Field>
      <Field
        label="Base URL"
        htmlFor="setup-provider-url"
        hint="HTTPS is required. The key is sent to this address."
      >
        <input
          className="input"
          id="setup-provider-url"
          type="url"
          value={baseUrl}
          maxLength={2048}
          spellCheck={false}
          onChange={(event) => setBaseUrl(event.target.value)}
          disabled={saving}
        />
      </Field>
      <Field
        label="Model"
        htmlFor="setup-provider-model"
        hint={
          preset.kind === "speech"
            ? "Optional. Sarvam and Gnani choose their speech models; leave blank for the defaults."
            : "Used for the interviewer and evaluator calls."
        }
      >
        <input
          className="input"
          id="setup-provider-model"
          value={model}
          maxLength={200}
          placeholder="model name"
          onChange={(event) => setModel(event.target.value)}
          disabled={saving || preset.kind === "speech"}
        />
      </Field>
      <Field
        label="API key"
        htmlFor="setup-provider-key"
        hint={
          keychainReady
            ? "Stored in the operating system keychain. Never shown again."
            : "This device has no OS keychain, so a cloud key cannot be stored."
        }
      >
        <input
          className="input"
          id="setup-provider-key"
          type="password"
          value={key}
          maxLength={8192}
          autoComplete="off"
          onChange={(event) => setKey(event.target.value)}
          disabled={!keychainReady || saving}
        />
      </Field>
      <Button onClick={() => void save()} disabled={saving}>
        {saving ? "Saving…" : "Save provider"}
      </Button>
      {note && <p className="muted">{note}</p>}
      {providers.length > 0 && (
        <ul className="list">
          {providers.map((provider) => (
            <li key={provider.id} className="list-item">
              <div>
                <span className="item-title">{provider.label}</span>
                <span className="item-detail">
                  {provider.family} · {provider.baseUrl} ·{" "}
                  {provider.hasKey ? "key stored" : "no key"}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
