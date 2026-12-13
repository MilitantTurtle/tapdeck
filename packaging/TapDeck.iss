; Inno Setup script for TapDeck-Setup.exe. Built by build.ps1 (needs Inno Setup 6).
; Installs per user (no admin prompt) to %LOCALAPPDATA%\Programs\TapDeck; settings stay in %LOCALAPPDATA%\TapDeck.
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{6C1E7D0B-9E1B-4D59-A7C6-1F0D7A1B5E21}
AppName=TapDeck
AppVersion={#AppVersion}
AppPublisher=TapDeck
AppPublisherURL=https://github.com/MilitantTurtle/tapdeck
AppSupportURL=https://github.com/MilitantTurtle/tapdeck/issues
DefaultDirName={localappdata}\Programs\TapDeck
DefaultGroupName=TapDeck
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=TapDeck-Setup-{#AppVersion}
SetupIconFile=..\web\icon.ico
UninstallDisplayIcon={app}\TapDeck.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
LicenseFile=..\LICENSE
CloseApplications=force
RestartApplications=no

[Tasks]
Name: "startup"; Description: "Start TapDeck when I sign in to Windows (recommended)"; GroupDescription: "Extras:"
Name: "desktopicon"; Description: "Desktop shortcut"; GroupDescription: "Extras:"; Flags: unchecked

[Files]
Source: "..\dist\TapDeck\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\TapDeck"; Filename: "{app}\TapDeck.exe"
Name: "{group}\Uninstall TapDeck"; Filename: "{uninstallexe}"
Name: "{autodesktop}\TapDeck"; Filename: "{app}\TapDeck.exe"; Tasks: desktopicon
Name: "{userstartup}\TapDeck"; Filename: "{app}\TapDeck.exe"; Tasks: startup

[Run]
Filename: "{app}\TapDeck.exe"; Description: "Start TapDeck and open the setup wizard"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{cmd}"; Parameters: "/C taskkill /IM TapDeck.exe /F"; Flags: runhidden; RunOnceId: "StopTapDeck"

[Code]
{ The setup wizard's "Start with Windows" makes Startup\TapDeck.lnk too. Only remove it if it starts this copy
  (a TapDeck run from source may use the same shortcut name). }
procedure RemoveOurStartupShortcut;
var
  Shell, Lnk: Variant;
  P: String;
begin
  P := ExpandConstant('{userstartup}\TapDeck.lnk');
  if not FileExists(P) then Exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Lnk := Shell.CreateShortcut(P);
    if CompareText(Lnk.TargetPath, ExpandConstant('{app}\TapDeck.exe')) = 0 then
      DeleteFile(P);
  except
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
    RemoveOurStartupShortcut;
  if (CurUninstallStep = usPostUninstall) and not UninstallSilent then
    if MsgBox('Also delete your TapDeck pages, settings and sounds?' + #13#10 + '(' + ExpandConstant('{localappdata}\TapDeck') + ')',
              mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      DelTree(ExpandConstant('{localappdata}\TapDeck'), True, True, True);
end;
