import type { DesktopApi } from "../../../packages/shared/src/desktopApi";

declare global {
  interface Window {
    openChakra?: DesktopApi;
  }
}

export {};
