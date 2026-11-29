export type DiagnosticsInfo = {
  appVersion: string;
  electron: string;
  chromium: string;
  node: string;
  platform: string;
  arch: string;
  release: string;
};

/**
 * A support string with versions and OS only. It must never include a
 * transcript, rubric, provider key, user name, or file path.
 */
export function formatDiagnostics(info: DiagnosticsInfo): string {
  return [
    `Open Interview ${info.appVersion}`,
    `Electron ${info.electron}`,
    `Chromium ${info.chromium}`,
    `Node ${info.node}`,
    `OS ${info.platform} ${info.arch} (${info.release})`,
  ].join("\n");
}
