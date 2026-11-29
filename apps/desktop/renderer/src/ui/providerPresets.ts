/**
 * The external providers the app can add from Setup or Settings. These are
 * data entries: the same form builds the profile and the router selects the
 * adapter by family (OpenAI-compatible, Gnani speech, or Sarvam speech).
 */
export type ProviderPreset = {
  id: string;
  label: string;
  description: string;
  family: "openai-compat" | "speech" | "sarvam";
  baseUrl: string;
  model: string;
  kind: "llm" | "speech";
};

export const providerPresets: ProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI / ChatGPT",
    description: "GPT models through the OpenAI chat-completions API.",
    family: "openai-compat",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    kind: "llm",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    description: "One key for many hosted models; the model id picks the model.",
    family: "openai-compat",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    kind: "llm",
  },
  {
    id: "opencode",
    label: "OpenCode",
    description: "OpenCode's OpenAI-compatible gateway; use the model id from its catalog.",
    family: "openai-compat",
    baseUrl: "https://opencode.ai/zen/v1",
    model: "",
    kind: "llm",
  },
  {
    id: "sarvam-chat",
    label: "Sarvam chat",
    description: "Sarvam's OpenAI-compatible chat endpoint (api-subscription-key).",
    family: "openai-compat",
    baseUrl: "https://api.sarvam.ai/v1",
    model: "sarvam-30b",
    kind: "llm",
  },
  {
    id: "sarvam-speech",
    label: "Sarvam speech",
    description: "Saaras speech recognition and Bulbul speech output.",
    family: "sarvam",
    baseUrl: "https://api.sarvam.ai",
    model: "",
    kind: "speech",
  },
  {
    id: "gnani",
    label: "Gnani (Prisma + Timbre)",
    description:
      "Gnani Prisma speech recognition and Timbre speech output. Nalini / en-IN are the defaults; Timbre is in beta.",
    family: "speech",
    baseUrl: "https://api.vachana.ai",
    model: "",
    kind: "speech",
  },
];
