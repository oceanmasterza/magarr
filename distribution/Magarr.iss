#ifndef PayloadDir
  #error PayloadDir must identify a verified Windows payload
#endif
[Setup]
AppId={{BA74FE8D-7301-4473-B130-5A558EA6C678}
AppName=Magarr
AppVersion=0.1.0
AppPublisher=Magarr contributors
AppPublisherURL=https://magarr.media
DefaultDirName={commonappdata}\Magarr
DefaultGroupName=Magarr
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
OutputDir=..\output
OutputBaseFilename=Magarr-0.1.0-windows-x64-beta
Compression=lzma2/fast
SolidCompression=yes
LicenseFile={#PayloadDir}\LICENSE
UninstallDisplayIcon={app}\assets\magarr.ico
SetupIconFile=magarr.ico
CloseApplications=no
RestartApplications=no
SetupLogging=yes
UsePreviousAppDir=no
UsePreviousTasks=no
UsePreviousSetupType=no
UsePreviousGroup=no

[Files]
Source: "{#PayloadDir}\scripts\Setup-Package.ps1"; Flags: dontcopy
Source: "{#PayloadDir}\scripts\Background-Process.ps1"; Flags: dontcopy
Source: "{#PayloadDir}\*"; DestDir: "{tmp}\magarr-payload"; Flags: recursesubdirs createallsubdirs deleteafterinstall

[Tasks]
Name: "service"; Description: "Run Magarr as a Windows service (recommended)"; GroupDescription: "How Magarr runs:"; Flags: checkedonce
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: checkedonce
Name: "launchui"; Description: "Open Magarr in your browser when setup finishes"; GroupDescription: "When setup finishes:"; Flags: checkedonce
Name: "telegram"; Description: "Install Telegram support (downloads a private Python runtime — can take several minutes)"; GroupDescription: "Optional features:"; Flags: unchecked

[Icons]
Name: "{group}\Magarr"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\Open-Magarr.ps1"" -AlsoTray"; WorkingDir: "{app}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Open Magarr in your browser"
Name: "{commondesktop}\Magarr"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\Open-Magarr.ps1"" -AlsoTray"; WorkingDir: "{app}"; Tasks: desktopicon; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Open Magarr in your browser"
Name: "{group}\Magarr Tray"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\Start-MagarrTray.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Magarr tray icon. Click opens Magarr in the browser"
Name: "{commonstartup}\Magarr"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\Start-MagarrTray.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Magarr tray icon. Click opens Magarr in the browser"
Name: "{group}\Uninstall Magarr"; Filename: "{uninstallexe}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\Open-Magarr.ps1"" -AlsoTray"; Description: "Open Magarr in your browser"; Flags: nowait postinstall skipifsilent; Tasks: launchui; Check: ShouldOpenMagarr

[Code]
function GetTickCount: DWORD;
  external 'GetTickCount@kernel32.dll stdcall';

var
  SetupProgressPage: TOutputProgressWizardPage;
  SetupProcessRunning: Boolean;
  SetupProgressFile: String;
  SetupDoneFile: String;
  SetupExitCode: Integer;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
  Args, Progress, RegisteredRoot: String;
  Detail: AnsiString;
begin
  Result := '';
  if (ExpandConstant('{param:SERVICENAME|Magarr}') <> 'Magarr') or
     (ExpandConstant('{param:PORT|8787}') <> '8787') then begin
    Result := 'Setup cannot create a second service or use an alternate port.';
    Exit;
  end;
  if FileExists(ExpandConstant('{app}\runtime\settings.json')) and
     not FileExists(ExpandConstant('{app}\.magarr-installer\receipt.json')) then begin
    Result := 'This folder contains an unregistered installation. Setup cannot overwrite a source installation. Existing settings and media have been retained.';
    Exit;
  end;
  if RegKeyExists(HKLM64, 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{BA74FE8D-7301-4473-B130-5A558EA6C678}_is1') and
     (not RegQueryStringValue(HKLM64, 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{BA74FE8D-7301-4473-B130-5A558EA6C678}_is1', 'InstallLocation', RegisteredRoot) or
      (RegisteredRoot = '') or not DirExists(RegisteredRoot) or
      (CompareText(AddBackslash(RegisteredRoot), AddBackslash(ExpandConstant('{app}'))) <> 0)) then begin
    Result := 'Windows already lists Magarr in another folder. Check the existing installation before changing its shortcuts or uninstall entry.';
    Log(Result);
    Exit;
  end;
  { Check before Inno writes uninstall registration or replaces shortcuts. }
  if not FileExists(ExpandConstant('{tmp}\Setup-Package.ps1')) then
    ExtractTemporaryFile('Setup-Package.ps1');
  if not FileExists(ExpandConstant('{tmp}\Background-Process.ps1')) then
    ExtractTemporaryFile('Background-Process.ps1');
  Progress := ExpandConstant('{tmp}\magarr-preflight');
  Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
    ExpandConstant('{tmp}\Setup-Package.ps1') + '" -PreflightOnly -ApplicationRoot "' +
    ExpandConstant('{app}') + '" -ProgressFile "' + Progress + '"';
  if WizardIsTaskSelected('service') then Args := Args + ' -InstallService';
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, ExitCode) or (ExitCode <> 0) then begin
    Result := 'Magarr preflight failed. Check the setup log before retrying.';
    if LoadStringFromFile(Progress + '.error', Detail) then Result := Trim(String(Detail));
    Log(Result);
  end;
end;

function ParseProgressField(const Line: String; FieldIndex: Integer): String;
var I, Start, P: Integer;
begin
  Start := 1;
  for I := 0 to FieldIndex do begin
    P := Pos('|', Copy(Line, Start, MaxInt));
    if P = 0 then begin
      if I = FieldIndex then Result := Copy(Line, Start, MaxInt) else Result := '';
      Exit;
    end;
    if I = FieldIndex then begin
      Result := Copy(Line, Start, P - 1);
      Exit;
    end;
    Start := Start + P;
  end;
  Result := '';
end;

procedure RefreshSetupProgress;
var
  LineAnsi: AnsiString;
  Line, Phase, Msg: String;
  Cur, Tot: Integer;
begin
  if not FileExists(SetupProgressFile) then Exit;
  if not LoadStringFromFile(SetupProgressFile, LineAnsi) then Exit;
  Line := Trim(String(LineAnsi));
  if Line = '' then Exit;
  Phase := ParseProgressField(Line, 0);
  Cur := StrToIntDef(ParseProgressField(Line, 1), 0);
  Tot := StrToIntDef(ParseProgressField(Line, 2), 0);
  Msg := ParseProgressField(Line, 3);
  if Msg <> '' then
    SetupProgressPage.SetText(Msg, 'Step: ' + Phase)
  else
    SetupProgressPage.SetText('Setting up Magarr…', 'Step: ' + Phase);
  if (Tot > 0) and (Cur >= 0) then
    SetupProgressPage.SetProgress(Cur, Tot)
  else if Cur > 0 then
    SetupProgressPage.SetProgress(Cur, Cur)
  else
    SetupProgressPage.SetProgress(0, 1);
end;

function ReadSetupDoneCode: Integer;
var
  LineAnsi: AnsiString;
begin
  Result := 1;
  if not FileExists(SetupDoneFile) then Exit;
  if not LoadStringFromFile(SetupDoneFile, LineAnsi) then Exit;
  Result := StrToIntDef(Trim(String(LineAnsi)), 1);
end;

function RunSetupPackage: Boolean;
var
  Args: String;
  Pid: Integer;
begin
  SetupProgressFile := ExpandConstant('{tmp}\magarr-setup.progress');
  SetupDoneFile := SetupProgressFile + '.done';
  if FileExists(SetupProgressFile) then DeleteFile(SetupProgressFile);
  if FileExists(SetupDoneFile) then DeleteFile(SetupDoneFile);
  if FileExists(SetupProgressFile + '.error') then DeleteFile(SetupProgressFile + '.error');
  if FileExists(SetupProgressFile + '.notice') then DeleteFile(SetupProgressFile + '.notice');
  Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}\magarr-payload\scripts\Setup-Package.ps1') + '" -ApplicationRoot "' + ExpandConstant('{app}') + '"';
  Args := Args + ' -ProgressFile "' + SetupProgressFile + '"';
  if WizardIsTaskSelected('telegram') then Args := Args + ' -InstallTelegram';
  if WizardIsTaskSelected('service') then Args := Args + ' -InstallService';
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewNoWait, Pid);
end;

procedure InitializeWizard;
begin
  SetupProcessRunning := False;
  SetupExitCode := 1;
  SetupProgressPage := CreateOutputProgressPage('Setting up Magarr', 'Copying application files and applying your choices. First install usually finishes within a couple of minutes; optional Telegram support takes longer.');
end;

procedure FailSetup(const Message: String);
begin
  SetupExitCode := 1;
  Log('Magarr setup failed: ' + Message);
  SuppressibleMsgBox(Message, mbError, MB_OK, IDOK);
  Abort;
end;

function GetCustomSetupExitCode: Integer;
begin
  Result := SetupExitCode;
end;

function ReadSetupSidecar(const Suffix: String): String;
var
  LineAnsi: AnsiString;
  PathName: String;
begin
  Result := '';
  if SetupProgressFile = '' then Exit;
  PathName := SetupProgressFile + Suffix;
  if not FileExists(PathName) then Exit;
  if not LoadStringFromFile(PathName, LineAnsi) then Exit;
  Result := Trim(String(LineAnsi));
end;

function ShouldOpenMagarr: Boolean;
begin
  Result := SetupExitCode = 0;
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  if SetupProcessRunning then begin
    { Do not terminate PowerShell midway through a backup, upgrade or rollback. }
    Confirm := False;
    Cancel := False;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Started: DWORD;
  Detail: String;
begin
  if CurStep <> ssPostInstall then Exit;
  SetupProcessRunning := True;
  SetupExitCode := 1;
  try
    SetupProgressPage.SetProgress(0, 1);
    SetupProgressPage.SetText('Starting Magarr setup…', 'Please wait');
    SetupProgressPage.Show;
    if not RunSetupPackage then
      FailSetup('Magarr setup could not be started. Inspect the setup log before retrying.');
    Started := GetTickCount;
    while not FileExists(SetupDoneFile) do begin
      { 30 minute safety ceiling for optional Telegram downloads. }
      if (GetTickCount - Started) > (30 * 60 * 1000) then
        FailSetup('Magarr setup timed out. Inspect the setup log before retrying.');
      RefreshSetupProgress;
      Sleep(200);
    end;
    SetupExitCode := ReadSetupDoneCode;
    RefreshSetupProgress;
    if SetupExitCode <> 0 then begin
      Detail := ReadSetupSidecar('.error');
      if Detail = '' then
        Detail := 'Magarr setup could not finish. Settings, original media and diagnostic files have been retained.';
      FailSetup(Detail);
    end;
  finally
    SetupProcessRunning := False;
    SetupProgressPage.Hide;
  end;
  Detail := ReadSetupSidecar('.notice');
  if Detail <> '' then
    SuppressibleMsgBox(Detail, mbInformation, MB_OK, IDOK);
end;

function InitializeUninstall(): Boolean;
var ExitCode: Integer; Args, ScriptPath: String;
begin
  ScriptPath := ExpandConstant('{app}\scripts\Uninstall-Package.ps1');
  if not FileExists(ScriptPath) then begin
    Result := True;
    Exit;
  end;
  Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + ScriptPath + '" -ApplicationRoot "' + ExpandConstant('{app}') + '"';
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, ExitCode) and (ExitCode = 0);
  if not Result then SuppressibleMsgBox('Magarr could not be stopped safely. No uninstall will proceed.', mbError, MB_OK, IDOK);
end;
