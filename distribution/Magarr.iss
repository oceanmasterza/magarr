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
Source: "{#PayloadDir}\*"; DestDir: "{tmp}\magarr-payload"; Flags: recursesubdirs createallsubdirs deleteafterinstall

[Tasks]
Name: "service"; Description: "Run Magarr as a Windows service (recommended)"; GroupDescription: "How Magarr runs:"; Flags: checkedonce
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: checkedonce
Name: "launchui"; Description: "Open Magarr in your browser when setup finishes"; GroupDescription: "When setup finishes:"; Flags: checkedonce
Name: "telegram"; Description: "Install Telegram support (downloads a private Python runtime — can take several minutes)"; GroupDescription: "Optional features:"; Flags: unchecked

[Icons]
Name: "{group}\Magarr"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\Open-Magarr.ps1"" -AlsoTray"; WorkingDir: "{app}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Open Magarr in your browser"
Name: "{commondesktop}\Magarr"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\Open-Magarr.ps1"" -AlsoTray"; WorkingDir: "{app}"; Tasks: desktopicon; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Open Magarr in your browser"
Name: "{group}\Magarr Tray"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\Start-MagarrTray.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Show the Magarr tray icon only"
Name: "{group}\Uninstall Magarr"; Filename: "{uninstallexe}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0

[Run]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""{app}\scripts\Open-Magarr.ps1"" -AlsoTray"; Description: "Open Magarr in your browser"; Flags: nowait postinstall skipifsilent; Tasks: launchui; Check: ShouldOpenMagarr

[Code]
{ Setup monitoring uses a .done sentinel written by Setup-Package.ps1.
  OpenProcess on the ewNoWait PID is optional and often ACCESS_DENIED on locked-down hosts. }

const
  PROCESS_TERMINATE = $0001;
  SYNCHRONIZE = $00100000;
  PROCESS_QUERY_LIMITED_INFORMATION = $1000;

function CloseHandle(hHandle: THandle): BOOL;
  external 'CloseHandle@kernel32.dll stdcall';

function TerminateProcess(hProcess: THandle; uExitCode: UINT): BOOL;
  external 'TerminateProcess@kernel32.dll stdcall';

function OpenProcess(dwDesiredAccess: DWORD; bInheritHandle: BOOL; dwProcessId: DWORD): THandle;
  external 'OpenProcess@kernel32.dll stdcall';

function GetTickCount: DWORD;
  external 'GetTickCount@kernel32.dll stdcall';

var
  SetupProgressPage: TOutputProgressWizardPage;
  SetupProcessHandle: THandle;
  SetupProcessId: DWORD;
  SetupProcessRunning: Boolean;
  SetupCancelled: Boolean;
  SetupProgressFile: String;
  SetupDoneFile: String;
  SetupExitCode: Integer;

function ValidServiceName(Value: String): Boolean;
var I: Integer;
begin
  Result := (Value = 'Magarr') or ((Copy(Value, 1, 7) = 'Magarr-') and (Length(Value) <= 47) and (Length(Value) > 7));
  for I := 1 to Length(Value) do
    if Pos(Copy(Value, I, 1), 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-') = 0 then Result := False;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Port, ResultCode: Integer;
  ServiceName: String;
begin
  Result := '';
  ServiceName := ExpandConstant('{param:SERVICENAME|Magarr}');
  Port := StrToIntDef(ExpandConstant('{param:PORT|8787}'), -1);
  if (Port < 1024) or (Port > 65535) or not ValidServiceName(ServiceName) then begin
    Result := 'Invalid application port or service name.';
    Exit;
  end;
  if FileExists(ExpandConstant('{app}\runtime\settings.json')) and
     not FileExists(ExpandConstant('{app}\.magarr-installer\receipt.json')) then begin
    Result := 'This folder contains an existing unregistered installation. Choose a separate empty folder. Existing settings and media will not be overwritten.';
    Exit;
  end;
  { Same as Radarr/Prowlarr/Sonarr PrepareToInstall: stop and delete the existing service, then recreate it. }
  Exec('net', 'stop ' + ServiceName, '', 0, ewWaitUntilTerminated, ResultCode);
  Exec('sc', 'delete ' + ServiceName, '', 0, ewWaitUntilTerminated, ResultCode);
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
  Args := Args + ' -Port ' + IntToStr(StrToInt(ExpandConstant('{param:PORT|8787}')));
  if WizardIsTaskSelected('telegram') then Args := Args + ' -InstallTelegram';
  if WizardIsTaskSelected('service') then Args := Args + ' -InstallService -ServiceName "' + ExpandConstant('{param:SERVICENAME|Magarr}') + '"';
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewNoWait, Pid);
  if not Result then Exit;
  SetupProcessId := DWORD(Pid);
  { Best-effort handle for Cancel; sentinel .done is the real completion signal. }
  SetupProcessHandle := OpenProcess(SYNCHRONIZE or PROCESS_QUERY_LIMITED_INFORMATION or PROCESS_TERMINATE, False, SetupProcessId);
end;

procedure InitializeWizard;
begin
  SetupProcessRunning := False;
  SetupCancelled := False;
  SetupProcessHandle := 0;
  SetupProcessId := 0;
  SetupExitCode := 1;
  SetupProgressPage := CreateOutputProgressPage('Setting up Magarr', 'Copying application files and applying your choices. First install usually finishes within a couple of minutes; optional Telegram support takes longer.');
end;

procedure FailSetup(const Message: String);
begin
  SetupExitCode := 1;
  MsgBox(Message, mbError, MB_OK);
  Abort;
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
    Confirm := False;
    if MsgBox('Stop Magarr setup now? Files already copied will remain in the install folder. You can uninstall or retry afterward.', mbConfirmation, MB_YESNO) = IDYES then begin
      SetupCancelled := True;
      if SetupProcessHandle <> 0 then
        TerminateProcess(SetupProcessHandle, 1);
      Cancel := False;
    end else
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
  SetupCancelled := False;
  SetupExitCode := 1;
  try
    SetupProgressPage.SetProgress(0, 1);
    SetupProgressPage.SetText('Starting Magarr setup…', 'Please wait');
    SetupProgressPage.Show;
    try
      if not RunSetupPackage then
        FailSetup('Magarr setup could not be started. Inspect the setup log before retrying.');
      Started := GetTickCount;
      while not FileExists(SetupDoneFile) do begin
        if SetupCancelled then
          FailSetup('Magarr setup was cancelled. Files already copied were retained.');
        { 30 minute safety ceiling for optional Telegram downloads. }
        if (GetTickCount - Started) > (30 * 60 * 1000) then
          FailSetup('Magarr setup timed out. Inspect the setup log before retrying.');
        RefreshSetupProgress;
        Sleep(200);
      end;
      SetupExitCode := ReadSetupDoneCode;
      RefreshSetupProgress;
      if SetupCancelled then
        FailSetup('Magarr setup was cancelled. Files already copied were retained.');
      if SetupExitCode <> 0 then begin
        Detail := ReadSetupSidecar('.error');
        if Detail = '' then
          Detail := 'Magarr setup could not finish. Settings, original media and diagnostic files have been retained.';
        FailSetup(Detail);
      end;
    finally
      if SetupProcessHandle <> 0 then begin
        CloseHandle(SetupProcessHandle);
        SetupProcessHandle := 0;
      end;
    end;
  finally
    SetupProcessRunning := False;
    SetupProgressPage.Hide;
  end;
  Detail := ReadSetupSidecar('.notice');
  if Detail <> '' then
    MsgBox(Detail, mbInformation, MB_OK);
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
  if not Result then MsgBox('Magarr could not be stopped safely. No uninstall will proceed.', mbError, MB_OK);
end;
