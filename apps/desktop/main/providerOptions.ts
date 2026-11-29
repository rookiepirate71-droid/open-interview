/** The three loopback service URLs, read from the environment at call time. */
export type ProviderOptions = {
  whisperUrl?: string;
  ollamaUrl?: string;
  piperUrl?: string;
};

export function readProviderOptions(): ProviderOptions {
  return {
    whisperUrl: process.env.OPEN_CHAKRA_WHISPER_URL,
    ollamaUrl: process.env.OPEN_CHAKRA_OLLAMA_URL,
    piperUrl: process.env.OPEN_CHAKRA_PIPER_URL,
  };
}
