; JJJ Scan Bridge: the Windows installer (Inno Setup 6). It makes one file, JJJ-Scan-Bridge-Setup.exe.
;
; The installer is a frame around the setup program (setup\setup.mjs). It does no install work of its own:
;   1. It brings the program and a portable Node.js (deps\node\node.exe). The PC needs no Node.js before.
;   2. It runs "setup.mjs install --no-start", then "setup.mjs deps --install" (the portable NAPS2, when the
;      PC has none), then "setup.mjs start". The output goes to logs\installer.log in the folder of the bridge.
;   3. The uninstaller runs "setup.mjs uninstall --yes --keep-settings", then deletes the rest when the person
;      does not keep the settings.
; One Windows user, no administrator rights: the same folder and the same start at sign-in as setup.cmd.
;
; Build (the workflow .github/workflows/installer.yml does it, and tests the result on Windows):
;   powershell -File setup\get-node.ps1 -Dest build\deps
;   iscc /DAppVersion=<version in package.json> /DNodeDir=<folder of node.exe> installer\jjj-scan-bridge.iss
;
; A silent install, for a script:
;   JJJ-Scan-Bridge-Setup.exe /VERYSILENT /SOURCES=feeder,duplex [/MERGETASKS="!naps2"] [/LOG=<file>]
; /SOURCES: feeder,duplex,glass (a feeder and a flatbed) | feeder,duplex (a feeder only) | glass (a flatbed only).
; Without /SOURCES, the setting stays as it is (a new install: all three).

#ifndef AppVersion
  #error Give the version: /DAppVersion=<the version in package.json>
#endif
#ifndef NodeDir
  #define NodeDir "..\build\deps\node"
#endif
#define AppName "JJJ Scan Bridge"
#define StatusUrl "http://127.0.0.1:47826/"
#define Repo "https://github.com/JJJEI/jjj-scan-bridge"

[Setup]
; Never change the AppId: Windows finds the installed bridge with it (an update, the uninstall).
AppId={{8C1E3F2A-5B7D-4E9A-9C64-2F1D0B7A3E51}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=JJJEI
AppPublisherURL={#Repo}
AppSupportURL={#Repo}/issues
AppUpdatesURL={#Repo}/releases
VersionInfoVersion={#AppVersion}
VersionInfoDescription={#AppName} setup
DefaultDirName={code:HomeDir}
UsePreviousAppDir=no
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\dist
OutputBaseFilename=JJJ-Scan-Bridge-Setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName={#AppName}
CloseApplications=no
RestartApplications=no
SetupLogging=yes

[Messages]
WelcomeLabel2=This installs [name/ver] for this Windows user. It needs no administrator rights.%n%nThe bridge lets JJJ ERP start the scanner of this PC. It runs without a window and starts when you sign in to Windows.%n%nBefore you continue, install the driver of the scanner from its maker (Epson DS-410: Epson Scan 2).%n%nAn earlier version is updated. The settings and the logs stay.
FinishedLabel=[name] is installed. It starts when you sign in to Windows.%n%nTo change a setting or to see the logs, open Start > JJJ Scan Bridge > Setup menu.

[Tasks]
Name: "naps2"; Description: "Download the portable NAPS2 from GitHub when this PC has no NAPS2 (recommended). The setup checks its SHA-256."

[Files]
; The program. It goes to a temporary folder: "setup.mjs install" copies it to the folder of the bridge (app\).
; Keep this list the same as FILES in setup\lib.mjs: test\installer.test.mjs checks it.
Source: "..\bin\*"; DestDir: "{tmp}\bridge\bin"; Flags: recursesubdirs createallsubdirs
Source: "..\core\*"; DestDir: "{tmp}\bridge\core"; Flags: recursesubdirs createallsubdirs
Source: "..\fixtures\*"; DestDir: "{tmp}\bridge\fixtures"; Flags: recursesubdirs createallsubdirs
Source: "..\scripts\*"; DestDir: "{tmp}\bridge\scripts"; Flags: recursesubdirs createallsubdirs
Source: "..\setup\*"; DestDir: "{tmp}\bridge\setup"; Flags: recursesubdirs createallsubdirs
Source: "..\package.json"; DestDir: "{tmp}\bridge"
Source: "..\README.md"; DestDir: "{tmp}\bridge"
Source: "..\CHANGELOG.md"; DestDir: "{tmp}\bridge"
Source: "..\LICENSE"; DestDir: "{tmp}\bridge"
Source: "..\config.example.json"; DestDir: "{tmp}\bridge"
Source: "..\setup.cmd"; DestDir: "{tmp}\bridge"
Source: "..\start-scan-bridge.cmd"; DestDir: "{tmp}\bridge"
; The portable Node.js: the same place as the one that setup.cmd downloads. setup.cmd finds it there too.
Source: "{#NodeDir}\node.exe"; DestDir: "{app}\deps\node"; Flags: ignoreversion
Source: "{#NodeDir}\LICENSE"; DestDir: "{app}\deps\node"; Flags: ignoreversion

[INI]
Filename: "{app}\status-page.url"; Section: "InternetShortcut"; Key: "URL"; String: "{#StatusUrl}"

[Icons]
Name: "{autoprograms}\{#AppName}\Status page"; Filename: "{app}\status-page.url"; Comment: "Is the bridge on? The scanners, the last scans and the log lines."
Name: "{autoprograms}\{#AppName}\Setup menu"; Filename: "{app}\app\setup.cmd"; WorkingDir: "{app}"; Comment: "Check status, dependencies, logs and settings."
Name: "{autoprograms}\{#AppName}\Uninstall {#AppName}"; Filename: "{uninstallexe}"

[Run]
Filename: "{#StatusUrl}"; Description: "Open the status page"; Flags: postinstall shellexec nowait skipifsilent; Check: BridgeIsOn

[UninstallRun]
; Stops the bridge, removes the start at sign-in and the program (app\). The [Code] below removes the rest.
Filename: "{app}\deps\node\node.exe"; Parameters: """{app}\app\setup\setup.mjs"" uninstall --yes --keep-settings"; WorkingDir: "{%TEMP}"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveBridge"

[UninstallDelete]
Type: files; Name: "{app}\status-page.url"
Type: dirifempty; Name: "{app}"

[Code]
const
  RunKey = 'Software\Microsoft\Windows\CurrentVersion\Run';

var
  SourcesPage: TInputOptionWizardPage;
  WasInstalled, InstallFailed, StartFailed, DepsNote, KeepSettings: Boolean;

{ The folder of the bridge. JJJ_SCAN_BRIDGE_HOME moves it, as for setup.cmd (tests, a special PC). }
function HomeDir(Param: String): String;
begin
  Result := GetEnv('JJJ_SCAN_BRIDGE_HOME');
  if Result = '' then
    Result := ExpandConstant('{localappdata}\{#AppName}');
  Result := RemoveBackslashUnlessRoot(Result);
end;

function Home: String;
begin
  Result := RemoveBackslashUnlessRoot(ExpandConstant('{app}'));
end;

function NodeExe: String;
begin
  Result := Home + '\deps\node\node.exe';
end;

function LogFile: String;
begin
  Result := Home + '\logs\installer.log';
end;

{ Runs node with a script of the setup program. The output goes to logs\installer.log. Returns the exit code. }
function RunSetup(const Script, Args: String): Integer;
var
  Params: String;
  Code: Integer;
begin
  ForceDirectories(Home + '\logs');
  SaveStringToFile(LogFile, #13#10 + '== ' + GetDateTimeString('yyyy-mm-dd hh:nn:ss', '-', ':') + '  installer {#AppVersion}: ' + Args + #13#10, True);
  Params := '/S /D /C ""' + NodeExe + '" "' + Script + '" ' + Args + ' >> "' + LogFile + '" 2>&1"';
  Log('Run: ' + Params);
  if not Exec(ExpandConstant('{cmd}'), Params, ExpandConstant('{tmp}'), SW_HIDE, ewWaitUntilTerminated, Code) then
    Code := -1;
  Log('Exit code: ' + IntToStr(Code));
  Result := Code;
end;

{ /SOURCES goes to a command line: only small letters and commas. }
function SourcesParamOk(const S: String): Boolean;
var
  I: Integer;
begin
  Result := True;
  for I := 1 to Length(S) do
    if not (((S[I] >= 'a') and (S[I] <= 'z')) or (S[I] = ',')) then
      Result := False;
end;

function InitializeSetup: Boolean;
begin
  Result := SourcesParamOk(ExpandConstant('{param:SOURCES|}'));
  if not Result then
    SuppressibleMsgBox('/SOURCES takes a list of feeder, duplex and glass, for example /SOURCES=feeder,duplex.', mbError, MB_OK, IDOK);
end;

procedure InitializeWizard;
begin
  WasInstalled := FileExists(HomeDir('') + '\app\package.json');
  SourcesPage := CreateInputOptionPage(wpWelcome,
    'The scanner', 'Which paper sources does the scanner have?',
    'JJJ ERP offers only these sources. You can change this later: Start > JJJ Scan Bridge > Setup menu > 1.',
    True, False);
  SourcesPage.Add('A feeder and a flatbed (glass)');
  SourcesPage.Add('A feeder only (for example Epson DS-410)');
  SourcesPage.Add('A flatbed only');
  if WasInstalled then
  begin
    SourcesPage.Add('Keep the current setting');
    SourcesPage.SelectedValueIndex := 3;
  end
  else
    SourcesPage.SelectedValueIndex := 0;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = SourcesPage.ID) and (ExpandConstant('{param:SOURCES|}') <> '');
end;

{ The value of --sources. Empty: the setting stays as it is. }
function Sources: String;
begin
  Result := ExpandConstant('{param:SOURCES|}');
  if (Result <> '') or WizardSilent then
    Exit;
  case SourcesPage.SelectedValueIndex of
    0: Result := 'feeder,duplex,glass';
    1: Result := 'feeder,duplex';
    2: Result := 'glass';
  else
    Result := '';
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if CompareText(Home, HomeDir('')) <> 0 then
  begin
    Result := 'The folder of the bridge is fixed: ' + HomeDir('') + '. Run the installer without /DIR.';
    Exit;
  end;
  { A bridge that runs with the portable Node.js holds node.exe: stop it before the new node.exe is copied. }
  if FileExists(NodeExe) and FileExists(Home + '\app\setup\setup.mjs') then
    RunSetup(Home + '\app\setup\setup.mjs', 'stop');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Args: String;
begin
  if CurStep <> ssPostInstall then
    Exit;
  WizardForm.StatusLabel.Caption := 'Installing the bridge...';
  Args := 'install --no-start';
  if Sources <> '' then
    Args := Args + ' --sources ' + Sources;
  if RunSetup(ExpandConstant('{tmp}\bridge\setup\setup.mjs'), Args) <> 0 then
  begin
    InstallFailed := True;
    SuppressibleMsgBox('The bridge was not installed. Read the reason in this file:' + #13#10 + LogFile, mbError, MB_OK, IDOK);
    Exit;
  end;
  if WizardIsTaskSelected('naps2') then
  begin
    WizardForm.StatusLabel.Caption := 'Checking NAPS2 and the scanner...';
    { Exit code 1 also means "no scanner is listed": a note on the last page, not an error. }
    DepsNote := RunSetup(Home + '\app\setup\setup.mjs', 'deps --install') <> 0;
  end;
  WizardForm.StatusLabel.Caption := 'Starting the bridge...';
  StartFailed := RunSetup(Home + '\app\setup\setup.mjs', 'start') <> 0;
end;

function BridgeIsOn: Boolean;
begin
  Result := not InstallFailed and not StartFailed;
end;

procedure CurPageChanged(CurPageID: Integer);
var
  Note: String;
begin
  if CurPageID <> wpFinished then
    Exit;
  if InstallFailed then
    Note := 'The bridge was NOT installed. Read the reason in ' + LogFile + '.'
  else
  begin
    if StartFailed then
      Note := 'The bridge did not start. Open Start > JJJ Scan Bridge > Setup menu, then 4 (Check logs).'
    else
      Note := 'The bridge is on: ' + '{#StatusUrl}';
    if DepsNote then
      Note := Note + #13#10#13#10 + 'NAPS2 or the scanner was not found. Connect the scanner and install its driver. Then open Start > JJJ Scan Bridge > Setup menu, then 3 (Check or install dependencies).';
  end;
  WizardForm.FinishedLabel.Caption := WizardForm.FinishedLabel.Caption + #13#10#13#10 + Note;
  WizardForm.FinishedLabel.AdjustHeight;
end;

{ ---- uninstall ---- }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  H: String;
begin
  H := Home;
  if CurUninstallStep = usUninstall then
  begin
    KeepSettings := False;
    if not UninstallSilent then
      KeepSettings := MsgBox('Keep the settings and the logs of the bridge?' + #13#10 + '(Yes: they stay in ' + H + ' for a new install.)', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
  end;
  if CurUninstallStep = usPostUninstall then
  begin
    { [UninstallRun] removed it. This is a second try, for an installed copy that was damaged. }
    RegDeleteValue(HKEY_CURRENT_USER, RunKey, '{#AppName}');
    DelTree(H + '\app', True, True, True);
    if KeepSettings then
      Exit;
    { Only the parts of the bridge, by name: never a whole folder that JJJ_SCAN_BRIDGE_HOME names. }
    DelTree(H + '\deps', True, True, True);
    DelTree(H + '\logs', True, True, True);
    DelTree(H + '\app.new', True, True, True);
    DeleteFile(H + '\config.json');
    RemoveDir(H);
  end;
end;
