// Fake plugin for tests only. This does not perform speech recognition.
export function createAsr() {
  return { onFrame: async () => [], close: () => {} };
}
