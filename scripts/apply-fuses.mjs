/**
 * electron-builder afterPack hook: apply Electron Fuses before the installer is
 * produced.
 *
 * These fuses remove the Node.js entry points from the packaged executable and
 * require the app to be loaded from the ASAR archive with integrity validation.
 */

import path from "node:path";
import {
  flipFuses,
  FuseV1Options,
  FuseVersion,
} from "@electron/fuses";

export default async function applyFuses(context) {
  const { appOutDir, packager, electronPlatformName } = context;
  const productName = packager.appInfo.productFilename;

  // Use the platform being packaged, not the host. Cross-building Linux from
  // Windows is supported for the unpacked app and must find the Linux binary.
  const executable =
    electronPlatformName === "darwin"
      ? path.join(appOutDir, `${productName}.app`, "Contents", "MacOS", productName)
      : electronPlatformName === "win32"
        ? path.join(appOutDir, `${productName}.exe`)
        : path.join(appOutDir, packager.executableName ?? productName);

  await flipFuses(executable, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });

  console.log(`Electron fuses applied to ${executable}`);
}
