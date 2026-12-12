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
UninstallFilesDir={app}\.magarr-installer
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
Name: "service"; Description: "Run Magarr as a Windows service"; Flags: checkedonce
Name: "telegram"; Description: "Install Telegram support (downloads a private Python runtime)"; Flags: checkedonce

[Icons]
Name: "{group}\Magarr"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\Start-MagarrTray.ps1"""; WorkingDir: "{app}"
Name: "{group}\Uninstall Magarr"; Filename: "{uninstallexe}"

[Code]
function ValidServiceName(Value: String): Boolean;
var I: Integer;
begin
  Result := (Value = 'Magarr') or ((Copy(Value, 1, 7) = 'Magarr-') and (Length(Value) <= 47) and (Length(Value) > 7));
  for I := 1 to Length(Value) do
    if Pos(Copy(Value, I, 1), 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-') = 0 then Result := False;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var Port: Integer;
begin
  Result := '';
  Port := StrToIntDef(ExpandConstant('{param:PORT|8787}'), -1);
  if (Port < 1024) or (Port > 65535) or not ValidServiceName(ExpandConstant('{param:SERVICENAME|Magarr}')) then begin
    Result := 'Invalid application port or service name.';
    Exit;
  end;
  if FileExists(ExpandConstant('{app}\runtime\settings.json')) and
     not FileExists(ExpandConstant('{app}\.magarr-installer\receipt.json')) then
    Result := 'This folder contains an existing unregistered installation. Choose a separate empty folder. Existing settings and media will not be overwritten.';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var Args: String; ExitCode: Integer;
begin
  if CurStep = ssPostInstall then begin
    Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}\magarr-payload\scripts\Setup-Package.ps1') + '" -ApplicationRoot "' + ExpandConstant('{app}') + '"';
    Args := Args + ' -Port ' + IntToStr(StrToInt(ExpandConstant('{param:PORT|8787}')));
    if WizardIsTaskSelected('telegram') then Args := Args + ' -InstallTelegram';
    if WizardIsTaskSelected('service') then Args := Args + ' -InstallService -ServiceName "' + ExpandConstant('{param:SERVICENAME|Magarr}') + '"';
    if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, ExitCode) or (ExitCode <> 0) then
      RaiseException('Magarr setup could not finish. Settings, original media and diagnostic files have been retained. Inspect the setup log before retrying.');
  end;
end;

function InitializeUninstall(): Boolean;
var ExitCode: Integer; Args: String;
begin
  Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\scripts\Uninstall-Package.ps1') + '" -ApplicationRoot "' + ExpandConstant('{app}') + '"';
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, ExitCode) and (ExitCode = 0);
  if not Result then MsgBox('Magarr could not be stopped safely. No uninstall will proceed.', mbError, MB_OK);
end;
