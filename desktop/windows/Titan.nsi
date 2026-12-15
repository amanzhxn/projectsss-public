Unicode True
!include "MUI2.nsh"
!include "x64.nsh"

!ifndef TITAN_PAYLOAD
  !error "Specify TITAN_PAYLOAD with the prepared win-unpacked directory"
!endif
!ifndef TITAN_INSTALLER
  !error "Specify TITAN_INSTALLER"
!endif
!ifndef TITAN_VERSION
  !error "Specify TITAN_VERSION"
!endif

Name "Титан"
OutFile "${TITAN_INSTALLER}"
InstallDir "$LOCALAPPDATA\Programs\Titan"
RequestExecutionLevel user
; Keep rebuilds fast while still shipping a single compressed installer.
SetCompressor /SOLID zlib
SetDateSave off
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${TITAN_VERSION}.0"
VIAddVersionKey /LANG=1049 "ProductName" "Титан"
VIAddVersionKey /LANG=1049 "CompanyName" "Titan"
VIAddVersionKey /LANG=1049 "FileDescription" "Установщик Титан для Windows x64"
VIAddVersionKey /LANG=1049 "FileVersion" "${TITAN_VERSION}"
VIAddVersionKey /LANG=1049 "ProductVersion" "${TITAN_VERSION}"
VIAddVersionKey /LANG=1049 "LegalCopyright" "Titan contributors"

!define MUI_ICON "${TITAN_PAYLOAD}/resources/Titan.ico"
!define MUI_UNICON "${TITAN_PAYLOAD}/resources/Titan.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Titan.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Открыть Титан"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"

!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\amanzhxn.titan"
!define MARKER ".titan-installation"

Function .onInit
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Titan"
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Этот установщик предназначен для Windows x64."
    SetErrorLevel 1
    Abort
  ${EndIf}
  IfFileExists "$INSTDIR\*.*" 0 safe
  IfFileExists "$INSTDIR\${MARKER}" safe
  MessageBox MB_ICONSTOP "Папка установки уже существует и не принадлежит Титану."
  SetErrorLevel 1
  Abort
  safe:
  FindWindow $0 "Chrome_WidgetWin_1" "Титан"
  StrCmp $0 0 +4
  MessageBox MB_ICONSTOP "Перед установкой закройте Титан."
  SetErrorLevel 1
  Abort
FunctionEnd

Section "Титан"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  SetOverwrite on
  ClearErrors
  FileOpen $0 "$INSTDIR\${MARKER}" w
  IfErrors broken
  FileWrite $0 "${TITAN_VERSION}"
  FileClose $0
  File /r "${TITAN_PAYLOAD}/*.*"
  IfErrors broken
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors broken
  CreateShortcut "$SMPROGRAMS\Титан.lnk" "$INSTDIR\Titan.exe" "" "$INSTDIR\resources\Titan.ico"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayName" "Титан"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "${TITAN_VERSION}"
  WriteRegStr HKCU "${UNINSTALL}" "Publisher" "Titan"
  WriteRegStr HKCU "${UNINSTALL}" "DisplayIcon" "$INSTDIR\resources\Titan.ico"
  WriteRegStr HKCU "${UNINSTALL}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${UNINSTALL}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL}" "NoRepair" 1
  Goto install_done
  broken:
  MessageBox MB_ICONSTOP "Не удалось распаковать Титан. Закройте его, проверьте свободное место и повторите."
  SetErrorLevel 1
  Abort
  install_done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\Titan" 0 refused
  IfFileExists "$INSTDIR\${MARKER}" 0 refused
  FindWindow $0 "Chrome_WidgetWin_1" "Титан"
  StrCmp $0 0 +4
  MessageBox MB_ICONSTOP "Перед удалением закройте Титан."
  SetErrorLevel 1
  Abort
  Delete "$SMPROGRAMS\Титан.lnk"
  DeleteRegKey HKCU "${UNINSTALL}"
  SetOutPath "$TEMP"
  ; Only the fixed app directory is removed. %APPDATA%\titan (projects, tools,
  ; account and settings) is intentionally never touched by the uninstaller.
  RMDir /r "$INSTDIR"
  Goto uninstall_done
  refused:
  SetErrorLevel 1
  Abort
  uninstall_done:
SectionEnd
