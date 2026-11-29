!macro customUnInstall
  ; Ask before deleting local rubrics, interviews, reports, and settings.
  ; Default is No, so pressing Enter keeps the data instead of deleting it.
  ; A silent uninstall (uninstaller.exe /S) must not block on a dialog: it
  ; skips the prompt and keeps the data. Deleting it silently is never right.
  IfSilent keepUserData
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Delete all Open Interview data (rubrics, interviews, reports, and settings) from this device? Choose No to keep it." IDNO keepUserData
  RMDir /r "$APPDATA\local-voice-interview-core"
  keepUserData:
!macroend
