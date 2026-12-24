; Sour Player's NSIS installer hooks (bundle.windows.nsis.installerHooks in tauri.conf.json), for both builds:
; Sour Player and Citrus Player (tauri.citrus.conf.json).
;
; The move from the Electron app (0.16), whose updater runs this installer as the old app quits
; (electron-updater: `--updated /S --force-run`):
;   - before installing: wait (up to 15 s) for the old app to finish quitting, so its last save of the
;     handoff file is done before the new app reads it. (Tauri's own running-app check only looks at the
;     new install folder, so it doesn't wait for or close the old app.) The old exe is found by its path;
;   - after installing: start the new app (Tauri's own updates pass /R for that, electron-updater doesn't),
;     and remove the old app's "start with the computer" entry (the new app makes its own from the same
;     setting once its page runs).
; The Electron app itself is NOT uninstalled here: the new app does that after its first good start with the
; old data (src-tauri/src/legacy.rs), so a failed install can still be rolled back.

; the old app's Run entry: the Electron app named it after its AppUserModelID, the same in both builds
!define SOUR_OLD_RUN "com.urmomnumber1.sourplayer"
!define SOUR_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define SOUR_RUN_APPROVED_KEY "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"

; Pushes 1 when the text pushed last is part of the text pushed before it (any letter case), else 0.
Function SourContains
  Exch $R1 ; what to look for
  Exch
  Exch $R0 ; where
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  StrLen $R2 $R1
  StrLen $R3 $R0
  IntOp $R3 $R3 - $R2
  StrCpy $R4 0
  StrCpy $R5 0
  ${DoWhile} $R4 <= $R3
    StrCpy $R5 $R0 $R2 $R4
    ${If} $R5 == $R1
      StrCpy $R5 1
      ${Break}
    ${EndIf}
    StrCpy $R5 0
    IntOp $R4 $R4 + 1
  ${Loop}
  StrCpy $R1 $R5
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R0
  Exch $R1
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  Push $2
  ; where electron-builder put the old app (under its install id, a UUID v5 of the Electron appId)
  ClearErrors
  !if "${PRODUCTNAME}" == "Citrus Player"
    ReadRegStr $0 HKCU "Software\a8dee5eb-cbc2-51c9-a263-a34f18260644" "InstallLocation"
  !else
    ReadRegStr $0 HKCU "Software\a17cba2e-2e4b-50ba-af42-597708bb9db0" "InstallLocation"
  !endif
  ; a running exe can't be opened for writing: the old app is still quitting while that fails
  ${If} $0 != ""
  ${AndIf} $0 != $INSTDIR
  ${AndIf} ${FileExists} "$0\${MAINBINARYNAME}.exe"
    StrCpy $1 0
    ${Do}
      ClearErrors
      FileOpen $2 "$0\${MAINBINARYNAME}.exe" a
      ${IfNot} ${Errors}
        FileClose $2
        ${Break}
      ${EndIf}
      Sleep 500
      IntOp $1 $1 + 1
    ${LoopUntil} $1 >= 30
  ${EndIf}
  ClearErrors
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  ; the old app's "start with the computer", only when it starts this build's old exe (sour-player.exe or
  ; citrus-player.exe: the two Electron builds gave their entries the same name)
  ClearErrors
  ReadRegStr $0 HKCU "${SOUR_RUN_KEY}" "${SOUR_OLD_RUN}"
  ${IfNot} ${Errors}
  ${AndIf} $0 != ""
    Push $0
    Push "\${MAINBINARYNAME}.exe"
    Call SourContains
    Pop $1
    ${If} $1 == 1
      DeleteRegValue HKCU "${SOUR_RUN_KEY}" "${SOUR_OLD_RUN}"
      DeleteRegValue HKCU "${SOUR_RUN_APPROVED_KEY}" "${SOUR_OLD_RUN}"
    ${EndIf}
  ${EndIf}
  ; started by the Electron app's updater: start the new app (with /R, Tauri's own update, it restarts itself)
  ClearErrors
  ${GetOptions} $CMDLINE "--force-run" $0
  ${IfNot} ${Errors}
    ClearErrors
    ${GetOptions} $CMDLINE "/R" $0
    ${If} ${Errors}
      nsis_tauri_utils::RunAsUser "$INSTDIR\${MAINBINARYNAME}.exe" ""
    ${EndIf}
  ${EndIf}
  ClearErrors
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
!macroend
