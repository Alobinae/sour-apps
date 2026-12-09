; Sour Player's NSIS installer hooks (bundle.windows.nsis.installerHooks in tauri.conf.json).
;
; Empty for now. The move from the Electron app (0.16) to this one is a later step of 0.17; what goes here
; then (desktop-tauri map, step 3):
;
; TODO(migration) NSIS_HOOK_PREINSTALL: wait up to 15 s while sour-player.exe processes from the OLD
;   folder (%LOCALAPPDATA%\Programs\Sour Player, Citrus: ...\Citrus Player) still run (the Electron app
;   quitting into its last update), matching by path, before Tauri's own running-app check kills by name.
; TODO(migration) NSIS_HOOK_POSTINSTALL: when started by electron-updater ($CMDLINE has --force-run and
;   no /R), Exec "$INSTDIR\sour-player.exe"; delete the old autostart value
;   HKCU\Software\Microsoft\Windows\CurrentVersion\Run "com.urmomnumber1.sourplayer".
;   Never uninstall the Electron app from here: the app does that after its first good start
;   (src-tauri/src/legacy.rs), so a failed install can still be rolled back.

!macro NSIS_HOOK_PREINSTALL
!macroend

!macro NSIS_HOOK_POSTINSTALL
!macroend

!macro NSIS_HOOK_PREUNINSTALL
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
!macroend
