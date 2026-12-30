; YAML Creator installer (Inno Setup 6). The build workflow compiles it with:
;   ISCC.exe /DAppVersion=1.0.N app\installer\YamlCreator.iss
; It installs per-user into %LOCALAPPDATA%\Programs\YamlCreator, so there's no admin prompt
; and the app can update itself later without one.

#ifndef AppVersion
  #define AppVersion "1.0"
#endif

[Setup]
AppId={{5B7E2C41-9A3D-4E86-8F10-C2D64B7A913E}
AppName=YAML Creator
AppVersion={#AppVersion}
AppVerName=YAML Creator {#AppVersion}
AppPublisher=benpaq
AppPublisherURL=https://downloads.armeniabot.com
AppSupportURL=https://github.com/benpaq/yaml-creator
AppUpdatesURL=https://downloads.armeniabot.com
VersionInfoVersion={#AppVersion}
VersionInfoCompany=benpaq
VersionInfoDescription=YAML Creator Setup
VersionInfoProductName=YAML Creator
DefaultDirName={localappdata}\Programs\YamlCreator
DisableProgramGroupPage=yes
DisableDirPage=yes
UsePreviousAppDir=yes
PrivilegesRequired=lowest
MinVersion=10.0
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=Output
OutputBaseFilename=YamlCreatorSetup
SetupIconFile=..\YamlCreator.ico
UninstallDisplayIcon={app}\YamlCreator.exe
UninstallDisplayName=YAML Creator
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=force
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"

[InstallDelete]
Type: filesandordirs; Name: "{app}\site"

[Files]
Source: "..\out\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\YAML Creator"; Filename: "{app}\YamlCreator.exe"; Comment: "Make, edit and share Archipelago YAMLs"
Name: "{userdesktop}\YAML Creator"; Filename: "{app}\YamlCreator.exe"; Comment: "Make, edit and share Archipelago YAMLs"; Tasks: desktopicon

[Run]
Filename: "{app}\YamlCreator.exe"; Description: "Launch YAML Creator"; Flags: nowait postinstall; Check: ShouldLaunch

[UninstallDelete]
; its settings and downloaded .apworlds - never anything in the Archipelago folder
Type: filesandordirs; Name: "{localappdata}\YamlCreator"

[Code]
function HasParam(const Value: string): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), Value) = 0 then
    begin
      Result := True;
      Exit;
    end;
end;

{ Normal install: the "Launch YAML Creator" checkbox on the last page.
  Silent install: only when the app's own updater asked for it with /RELAUNCH. }
function ShouldLaunch: Boolean;
begin
  Result := (not WizardSilent) or HasParam('/RELAUNCH');
end;
