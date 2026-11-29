import {
  BrowserWindow,
  dialog,
  type MessageBoxOptions,
  type MessageBoxReturnValue,
  type OpenDialogOptions,
  type OpenDialogReturnValue,
  type SaveDialogOptions,
  type SaveDialogReturnValue,
} from "electron";

type DialogSender = { sender: Electron.WebContents };

/**
 * The window that should own a native dialog: the one that sent the request,
 * or the only window left when the sender is already gone.
 */
export function parentWindowFor(event: DialogSender): BrowserWindow | undefined {
  return (
    BrowserWindow.fromWebContents(event.sender) ??
    BrowserWindow.getAllWindows()[0]
  );
}

export function showSaveDialogFor(
  event: DialogSender,
  options: SaveDialogOptions,
): Promise<SaveDialogReturnValue> {
  const parent = parentWindowFor(event);
  return parent
    ? dialog.showSaveDialog(parent, options)
    : dialog.showSaveDialog(options);
}

export function showMessageBoxFor(
  event: DialogSender,
  options: MessageBoxOptions,
): Promise<MessageBoxReturnValue> {
  const parent = parentWindowFor(event);
  return parent
    ? dialog.showMessageBox(parent, options)
    : dialog.showMessageBox(options);
}

export function showOpenDialogFor(
  event: DialogSender,
  options: OpenDialogOptions,
): Promise<OpenDialogReturnValue> {
  const parent = parentWindowFor(event);
  return parent
    ? dialog.showOpenDialog(parent, options)
    : dialog.showOpenDialog(options);
}
