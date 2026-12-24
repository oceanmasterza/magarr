#ifndef PayloadDir
  #error PayloadDir must identify a verified Windows payload
#endif
; A test build carries a label, so two of them can be told apart in the wizard.
#ifndef BuildLabel
  #define BuildLabel ""
#endif
[Setup]
AppId={{BA74FE8D-7301-4473-B130-5A558EA6C678}
AppName=Magarr
AppVersion=0.1.0{#BuildLabel}
AppPublisher=Magarr contributors
AppPublisherURL=https://magarr.media/
AppSupportURL=https://magarr.media/wiki/installation.html
AppUpdatesURL=https://github.com/oceanmasterza/magarr/releases
AppContact=https://github.com/oceanmasterza/magarr/issues
VersionInfoVersion=0.1.0.0
VersionInfoProductName=Magarr
VersionInfoProductTextVersion=0.1.0{#BuildLabel}
VersionInfoCompany=Magarr contributors
VersionInfoDescription=Magarr Setup
DefaultDirName={commonappdata}\Magarr
DefaultGroupName=Magarr
; Same as Sonarr: one Start menu folder, no page that asks for its name, no network folder.
DisableProgramGroupPage=yes
AllowUNCPath=no
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; The bundled Node.js and .NET runtimes need Windows 10 or Windows Server 2016 and later.
MinVersion=10.0
; A second Setup started while this one works waits for it instead of copying into the same folder.
SetupMutex=MagarrSetup-BA74FE8D-7301-4473-B130-5A558EA6C678,Global\MagarrSetup-BA74FE8D-7301-4473-B130-5A558EA6C678
WizardStyle=modern
OutputDir=..\output
OutputBaseFilename=Magarr-0.1.0-windows-x64-beta
Compression=lzma2/fast
SolidCompression=yes
LicenseFile={#PayloadDir}\LICENSE
InfoBeforeFile={#PayloadDir}\licenses\MITNC-1.0-title-database.txt
UninstallDisplayIcon={app}\assets\magarr.ico
UninstallDisplayName=Magarr
; Setup unpacks to a temporary folder and its own script copies from there, so Inno cannot
; measure the installation. The build passes the size of the program files.
#ifdef PayloadBytes
UninstallDisplaySize={#PayloadBytes}
#endif
CreateUninstallRegKey=yes
Uninstallable=yes
SetupIconFile=magarr.ico
CloseApplications=no
RestartApplications=no
SetupLogging=yes
UsePreviousAppDir=no
UsePreviousTasks=no
UsePreviousSetupType=no
UsePreviousGroup=no

[Files]
Source: "QuietTasks.ps1"; DestDir: "{tmp}"; Flags: deleteafterinstall
Source: "{#PayloadDir}\scripts\Setup-Package.ps1"; Flags: dontcopy
Source: "{#PayloadDir}\scripts\Background-Process.ps1"; Flags: dontcopy
Source: "{#PayloadDir}\*"; DestDir: "{tmp}\magarr-payload"; Flags: recursesubdirs createallsubdirs deleteafterinstall

[Tasks]
; The same three ways to start as Sonarr's Setup, with its wording. Exactly one is chosen.
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"
Name: "service"; Description: "Install Windows Service (Starts when the computer starts as the NT SERVICE\Magarr user, you will need to change the user to access network shares)"; GroupDescription: "Start automatically"; Flags: exclusive
; Setup keeps a Magarr service that is already registered, so the other two are offered only without one.
Name: "startupshortcut"; Description: "Create shortcut in Startup folder (Starts when you log into Windows)"; GroupDescription: "Start automatically"; Flags: exclusive unchecked; Check: not MagarrServiceRegistered
Name: "nostartup"; Description: "Do not start automatically"; GroupDescription: "Start automatically"; Flags: exclusive unchecked; Check: not MagarrServiceRegistered
Name: "telegram"; Description: "Install Telegram support (downloads Python and the Telegram library)"; GroupDescription: "Plugins"; Flags: unchecked

[Icons]
; Magarr.exe has no window of its own. A shortcut to powershell.exe shows a terminal first.
Name: "{group}\Magarr"; Filename: "{app}\runtime\launcher\Magarr.exe"; Parameters: "-File ""{app}\scripts\Open-Magarr.ps1"" -AlsoTray"; WorkingDir: "{app}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Open Magarr in your browser"
Name: "{commondesktop}\Magarr"; Filename: "{app}\runtime\launcher\Magarr.exe"; Parameters: "-File ""{app}\scripts\Open-Magarr.ps1"" -AlsoTray"; WorkingDir: "{app}"; Tasks: desktopicon; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Open Magarr in your browser"
Name: "{group}\Magarr Tray"; Filename: "{app}\runtime\launcher\Magarr.exe"; Parameters: "-File ""{app}\scripts\Start-MagarrTray.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Magarr tray icon. Click opens Magarr in the browser"
Name: "{commonstartup}\Magarr"; Filename: "{app}\runtime\launcher\Magarr.exe"; Parameters: "-File ""{app}\scripts\Start-MagarrTray.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0; Comment: "Magarr tray icon. Click opens Magarr in the browser"; Tasks: not nostartup; Check: not ServiceOwnsMagarr
Name: "{group}\Uninstall Magarr"; Filename: "{uninstallexe}"; IconFilename: "{app}\assets\magarr.ico"; IconIndex: 0

[InstallDelete]
; Sonarr installs either the Windows service or a Startup shortcut, never both.
; With the service, an earlier Startup entry is removed so sign-in cannot start a second copy.
Type: files; Name: "{commonstartup}\Magarr.lnk"; Check: ServiceOwnsMagarr
; "Do not start automatically" also takes away the entry an earlier Setup made.
Type: files; Name: "{commonstartup}\Magarr.lnk"; Tasks: nostartup

[Run]
Filename: "{app}\runtime\launcher\Magarr.exe"; Parameters: "-File ""{app}\scripts\Open-Magarr.ps1"" -AlsoTray"; Description: "Open Magarr Web UI"; Flags: nowait postinstall skipifsilent; Check: ShouldOpenMagarr

[Code]
var
  SetupProgressPage: TOutputProgressWizardPage;
  SourceServicePage: TOutputMsgWizardPage;
  SetupProcessRunning: Boolean;
  SourceServiceBlocked: Boolean;
  FinishedChoiceButtons: Boolean;
  AdoptedExistingInstall: Boolean;
  AnnouncedAdopt: Boolean;
  UninstallScriptPath: String;
  InstallPlanMode: String;
  RegisteredServiceRoot: String;
  SetupProgressFile: String;
  SetupDoneFile: String;
  SetupExitCode: Integer;
  PlanFailure: String;
  StartChoiceApplied: Boolean;

function MagarrServiceRegistered: Boolean;
begin
  Result := RegKeyExists(HKLM, 'SYSTEM\CurrentControlSet\Services\Magarr');
end;

function QueryMagarrPlan(const AppDir: String; var Mode, ServiceRoot: String): Boolean;
var
  ExitCode, SplitAt: Integer;
  Args, PlanFile, Line, Rest: String;
  LineAnsi: AnsiString;
begin
  Result := False;
  Mode := '';
  ServiceRoot := '';
  if not FileExists(ExpandConstant('{tmp}\Setup-Package.ps1')) then
    ExtractTemporaryFile('Setup-Package.ps1');
  if not FileExists(ExpandConstant('{tmp}\Background-Process.ps1')) then
    ExtractTemporaryFile('Background-Process.ps1');
  PlanFile := ExpandConstant('{tmp}\magarr-plan.txt');
  if FileExists(PlanFile) then DeleteFile(PlanFile);
  Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' +
    ExpandConstant('{tmp}\Setup-Package.ps1') + '" -PlanOnly -ApplicationRoot "' +
    AppDir + '" -PlanFile "' + PlanFile + '"';
  PlanFailure := '';
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, ExitCode) then begin
    PlanFailure := 'Setup could not start Windows PowerShell: ' + SysErrorMessage(ExitCode) + ' Setup needs it to install Magarr. Nothing was changed.';
    Exit;
  end;
  if (ExitCode <> 0) or not LoadStringFromFile(PlanFile, LineAnsi) then begin
    PlanFailure := 'Windows PowerShell ended with code ' + IntToStr(ExitCode) + ' before Setup could look for an installed Magarr. A policy or a security program on this PC may block PowerShell scripts. Nothing was changed.';
    Exit;
  end;
  Line := Trim(String(LineAnsi));
  SplitAt := Pos('|', Line);
  if SplitAt = 0 then Mode := Line
  else begin
    Mode := Copy(Line, 1, SplitAt - 1);
    Rest := Copy(Line, SplitAt + 1, MaxInt);
    ServiceRoot := Trim(Rest);
  end;
  Result := (Mode = 'install') or (Mode = 'upgrade') or (Mode = 'adopt') or
    (Mode = 'source-service') or (Mode = 'source-target') or (Mode = 'conflict');
end;

function MagarrPlanMessage(const Mode, AppDir, ServiceRoot: String): String;
begin
  if Mode = 'source-target' then
    Result := 'This folder is a source checkout:' + #13#10 + AppDir + #13#10 + #13#10 +
      'Setup will not replace it with installer files or register a second service. Add/Remove Programs will not list a source checkout. No service was changed. Close setup to leave the current installation as it is.'
  else if Mode = 'source-service' then
    Result := 'The Magarr service is registered to:' + #13#10 + ServiceRoot + #13#10 + #13#10 +
      'Setup was going to use:' + #13#10 + AppDir + #13#10 + #13#10 +
      'That service folder is a source checkout, so Setup will not replace it. Magarr keeps its settings and library in the service folder. ' +
      'Setup will not point the service at another folder, because that would be an empty library, and it will not register a second service. ' +
      'Add/Remove Programs will not list a source checkout. No service was changed. Close setup to leave the current installation as it is.'
  else if Mode = 'adopt' then
    Result := 'Magarr is already installed at ' + ServiceRoot + '. Setup will upgrade that folder and keep the same service and port.'
  else if (Mode = 'conflict') and (ServiceRoot <> '') then
    Result := 'A Magarr service is registered to another installation (' + ServiceRoot + '). No service was changed. Upgrade its original installation instead.'
  else if Mode = 'conflict' then
    Result := 'A Magarr service is registered to another installation. No service was changed. Upgrade its original installation instead.'
  else if PlanFailure <> '' then
    Result := PlanFailure
  else
    Result := 'Magarr could not read the existing service. No service was changed.';
end;

function SelectedInstallDir: String;
begin
  Result := RemoveBackslash(WizardForm.DirEdit.Text);
end;

function StartupShortcutFile: String;
begin
  Result := ExpandConstant('{commonstartup}\Magarr.lnk');
end;

procedure FitBlockedPageMessage;
begin
  if SourceServicePage = nil then Exit;
  { CreateOutputMsgPage sizes the label for its initial empty text and does not grow it when Caption changes. }
  SourceServicePage.MsgLabel.AutoSize := False;
  SourceServicePage.MsgLabel.ShowAccelChar := False;
  SourceServicePage.MsgLabel.WordWrap := True;
  if SourceServicePage.SurfaceWidth > 0 then
    SourceServicePage.MsgLabel.Width := SourceServicePage.SurfaceWidth;
  SourceServicePage.MsgLabel.AdjustHeight;
end;

procedure SetBlockedPageMessage(const Message: String);
begin
  SourceServiceBlocked := True;
  SourceServicePage.MsgLabel.Caption := Message;
  Log(Message);
  FitBlockedPageMessage;
end;

procedure ShowFinishedInstallChoice;
begin
  FitBlockedPageMessage;
  FinishedChoiceButtons := True;
  WizardForm.NextButton.Visible := False;
  WizardForm.NextButton.Enabled := False;
  WizardForm.NextButton.Default := False;
  WizardForm.NextButton.TabStop := False;
  WizardForm.CancelButton.Visible := True;
  WizardForm.CancelButton.Enabled := True;
  WizardForm.CancelButton.Caption := 'Close';
  WizardForm.CancelButton.Default := True;
  WizardForm.ActiveControl := WizardForm.CancelButton;
end;

procedure RestoreInstallNavigation;
begin
  if not FinishedChoiceButtons then Exit;
  FinishedChoiceButtons := False;
  WizardForm.NextButton.Visible := True;
  WizardForm.NextButton.Enabled := True;
  WizardForm.NextButton.Default := True;
  WizardForm.NextButton.TabStop := True;
  WizardForm.CancelButton.Default := False;
  WizardForm.CancelButton.Caption := SetupMessage(msgButtonCancel);
end;

procedure ApplyMagarrInstallPlan;
var
  Mode, ServiceRoot, Dir: String;
begin
  SourceServiceBlocked := False;
  InstallPlanMode := '';
  Dir := SelectedInstallDir;
  if not QueryMagarrPlan(Dir, Mode, ServiceRoot) then begin
    InstallPlanMode := 'conflict';
    SetBlockedPageMessage(MagarrPlanMessage('unread', Dir, ''));
    Exit;
  end;
  if Mode = 'adopt' then begin
    RegisteredServiceRoot := RemoveBackslash(ServiceRoot);
    WizardForm.DirEdit.Text := RegisteredServiceRoot;
    AdoptedExistingInstall := True;
    Dir := SelectedInstallDir;
    if not QueryMagarrPlan(Dir, Mode, ServiceRoot) then Mode := 'conflict';
  end;
  InstallPlanMode := Mode;
  if ServiceRoot <> '' then RegisteredServiceRoot := RemoveBackslash(ServiceRoot);
  if (Mode = 'source-service') or (Mode = 'source-target') or (Mode = 'conflict') then
    SetBlockedPageMessage(MagarrPlanMessage(Mode, Dir, RegisteredServiceRoot));
end;

function MagarrUninstallKey: String;
begin
  Result := 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{BA74FE8D-7301-4473-B130-5A558EA6C678}_is1';
end;

function MagarrIsSourceCheckout(const AppDir: String): Boolean;
var
  Root: String;
begin
  Root := AddBackslash(RemoveBackslash(AppDir));
  Result := DirExists(Root + '.git') or
    (FileExists(Root + 'runtime\settings.json') and not FileExists(Root + '.magarr-installer\receipt.json'));
end;

function UninstallFolderIsGone(const Location: String): Boolean;
begin
  { A drive that is only disconnected does not count. }
  Result := (Location <> '') and (not DirExists(Location)) and (ExtractFileDrive(Location) <> '') and
    DirExists(AddBackslash(ExtractFileDrive(Location)));
end;

procedure ForgetRemovedInstallRegistration;
var
  Key, Location: String;
begin
  { The entry of an installation whose folder was deleted. Setup writes a new one. }
  Key := MagarrUninstallKey;
  if RegQueryStringValue(HKLM64, Key, 'InstallLocation', Location) and UninstallFolderIsGone(Location) then
    if RegDeleteKeyIncludingSubkeys(HKLM64, Key) then Log('Removed the entry of a deleted Magarr folder: ' + Location);
  if RegQueryStringValue(HKLM32, Key, 'InstallLocation', Location) and UninstallFolderIsGone(Location) then
    if RegDeleteKeyIncludingSubkeys(HKLM32, Key) then Log('Removed the entry of a deleted Magarr folder: ' + Location);
end;

procedure ForgetCheckoutUninstallRegistration;
var
  Key, Location: String;
begin
  Key := MagarrUninstallKey;
  if RegKeyExists(HKLM64, Key) and RegQueryStringValue(HKLM64, Key, 'InstallLocation', Location) and
     MagarrIsSourceCheckout(RemoveBackslash(Location)) then begin
    if RegDeleteKeyIncludingSubkeys(HKLM64, Key) then
      Log('Add/Remove Programs will not list a source checkout. No service was changed.');
  end;
  if RegKeyExists(HKLM32, Key) and RegQueryStringValue(HKLM32, Key, 'InstallLocation', Location) and
     MagarrIsSourceCheckout(RemoveBackslash(Location)) then begin
    if RegDeleteKeyIncludingSubkeys(HKLM32, Key) then
      Log('Add/Remove Programs will not list a source checkout. No service was changed.');
  end;
end;

function UninstallRegistrationMismatch(const Root: Integer; const App: String): Boolean;
var
  Location: String;
begin
  Result := RegKeyExists(Root, MagarrUninstallKey) and
    ((not RegQueryStringValue(Root, MagarrUninstallKey, 'InstallLocation', Location)) or (Location = '') or
     (not DirExists(Location)) or (CompareText(AddBackslash(Location), AddBackslash(App)) <> 0));
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ExitCode: Integer;
  Args, Progress, App: String;
  Detail: AnsiString;
begin
  Result := '';
  App := RemoveBackslash(ExpandConstant('{app}'));
  ForgetCheckoutUninstallRegistration;
  if (ExpandConstant('{param:SERVICENAME|Magarr}') <> 'Magarr') or
     (ExpandConstant('{param:PORT|8786}') <> '8786') then begin
    Result := 'Setup cannot create a second service or use an alternate port.';
    Exit;
  end;
  if MagarrIsSourceCheckout(App) then begin
    Result := MagarrPlanMessage('source-target', App, '');
    Log(Result);
    Exit;
  end;
  ApplyMagarrInstallPlan;
  if SourceServiceBlocked then begin
    ForgetCheckoutUninstallRegistration;
    Result := SourceServicePage.MsgLabel.Caption;
    if Result = '' then Result := 'Magarr setup cannot continue. No service was changed.';
    Log(Result);
    Exit;
  end;
  if FileExists(ExpandConstant('{app}\runtime\settings.json')) and
     not FileExists(ExpandConstant('{app}\.magarr-installer\receipt.json')) then begin
    Result := 'This folder contains an unregistered installation. Setup cannot overwrite a source installation. Choose another folder.';
    Exit;
  end;
  ForgetRemovedInstallRegistration;
  if UninstallRegistrationMismatch(HKLM64, App) or UninstallRegistrationMismatch(HKLM32, App) then begin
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
    SetupProgressPage.SetText('Setting up Magarr...', 'Step: ' + Phase);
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

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if (SourceServicePage <> nil) and (PageID = SourceServicePage.ID) then
    Result := not SourceServiceBlocked;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if CurPageID = wpSelectDir then ApplyMagarrInstallPlan;
  if (SourceServicePage <> nil) and (CurPageID = SourceServicePage.ID) then Result := False;
end;

function StartChoiceNamed(const List: String): Boolean;
var
  Names: String;
begin
  Names := ',' + Lowercase(List) + ',';
  StringChangeEx(Names, ' ', '', True);
  StringChangeEx(Names, '!', '', True);
  Result := (Pos(',service,', Names) > 0) or (Pos(',startupshortcut,', Names) > 0) or (Pos(',nostartup,', Names) > 0);
end;

procedure ApplyInstalledStartChoice;
begin
  { An upgrade starts from how this installation starts now. Someone who chose the Startup
    shortcut, or no automatic start, is not moved to the Windows service by pressing Next.
    A start choice named in /TASKS or /MERGETASKS is left as it is. }
  if StartChoiceApplied then Exit;
  StartChoiceApplied := True;
  { Uninstall removes the Telegram runtime and keeps the Telegram sign-in. Setup into such a
    folder proposes the runtime again. }
  if DirExists(AddBackslash(SelectedInstallDir) + 'runtime\telegram') and
     (not DirExists(AddBackslash(SelectedInstallDir) + 'runtime\telegram-python')) and
     (Pos('telegram', Lowercase(ExpandConstant('{param:TASKS|}') + ExpandConstant('{param:MERGETASKS|}'))) = 0) then
    WizardSelectTasks('telegram');
  if StartChoiceNamed(ExpandConstant('{param:TASKS|}')) or StartChoiceNamed(ExpandConstant('{param:MERGETASKS|}')) then Exit;
  if MagarrServiceRegistered then Exit;
  if not FileExists(AddBackslash(SelectedInstallDir) + '.magarr-installer\receipt.json') then Exit;
  if FileExists(StartupShortcutFile) then
    WizardSelectTasks('startupshortcut')
  else
    WizardSelectTasks('nostartup');
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpSelectTasks then ApplyInstalledStartChoice;
  if (SourceServicePage <> nil) and (CurPageID = SourceServicePage.ID) then
    ShowFinishedInstallChoice
  else
    RestoreInstallNavigation;
  if (CurPageID = wpSelectDir) and AdoptedExistingInstall and (not AnnouncedAdopt) then begin
    AnnouncedAdopt := True;
    SuppressibleMsgBox('Magarr is already installed at ' + RegisteredServiceRoot + '. Setup will upgrade that folder and keep the same service and port.', mbInformation, MB_OK, IDOK);
  end;
end;

procedure InitializeWizard;
begin
  SetupProcessRunning := False;
  SetupExitCode := 1;
  SourceServiceBlocked := False;
  FinishedChoiceButtons := False;
  AdoptedExistingInstall := False;
  AnnouncedAdopt := False;
  StartChoiceApplied := False;
  SetupProgressPage := CreateOutputProgressPage('Setting up Magarr', 'Setup copies the program, starts Magarr and checks that it answers.');
  SourceServicePage := CreateOutputMsgPage(wpSelectDir, 'Magarr is already registered', 'Close this window. Setup will not create a second service or change the existing one.', '');
  SourceServicePage.MsgLabel.WordWrap := True;
  SourceServicePage.MsgLabel.AutoSize := False;
  ApplyMagarrInstallPlan;
end;

procedure FailSetup(const Message: String);
begin
  SetupExitCode := 1;
  Log('Magarr setup failed: ' + Message);
  SuppressibleMsgBox(Message, mbError, MB_OK, IDOK);
  Abort;
end;

procedure EnsureAddRemoveRegistration;
var
  App, Uninstaller: String;
begin
  App := RemoveBackslash(ExpandConstant('{app}'));
  if MagarrIsSourceCheckout(App) then begin
    ForgetCheckoutUninstallRegistration;
    FailSetup('Add/Remove Programs will not list a source checkout. No service was changed.');
    Exit;
  end;
  if not RegKeyExists(HKLM64, MagarrUninstallKey) then begin
    Uninstaller := ExpandConstant('{uninstallexe}');
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'DisplayName', 'Magarr');
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'DisplayVersion', ExpandConstant('{#SetupSetting("AppVersion")}'));
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'Publisher', ExpandConstant('{#SetupSetting("AppPublisher")}'));
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'URLInfoAbout', ExpandConstant('{#SetupSetting("AppPublisherURL")}'));
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'HelpLink', ExpandConstant('{#SetupSetting("AppSupportURL")}'));
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'URLUpdateInfo', ExpandConstant('{#SetupSetting("AppUpdatesURL")}'));
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'InstallLocation', AddBackslash(App));
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'UninstallString', '"' + Uninstaller + '"');
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'QuietUninstallString', '"' + Uninstaller + '" /SILENT');
    RegWriteStringValue(HKLM64, MagarrUninstallKey, 'DisplayIcon', ExpandConstant('{app}\assets\magarr.ico'));
#ifdef PayloadBytes
    RegWriteDWordValue(HKLM64, MagarrUninstallKey, 'EstimatedSize', {#PayloadBytes} div 1024);
#endif
    RegWriteDWordValue(HKLM64, MagarrUninstallKey, 'NoModify', 1);
    RegWriteDWordValue(HKLM64, MagarrUninstallKey, 'NoRepair', 1);
    Log('Magarr Add/Remove Programs entry written for ' + App);
  end else if UninstallRegistrationMismatch(HKLM64, App) then
    FailSetup('Windows already lists Magarr in another folder. Check the existing installation before changing its shortcuts or uninstall entry.')
  else
    Log('Magarr Add/Remove Programs entry is ' + App);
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

function ServiceOwnsMagarr: Boolean;
begin
  { One owner per installation. The service task, or a Magarr service that is
    already registered and that Setup keeps, starts Magarr at boot. In that case
    no Startup shortcut is created. The Start menu entries still open the UI and tray. }
  Result := WizardIsTaskSelected('service') or
    RegKeyExists(HKLM, 'SYSTEM\CurrentControlSet\Services\Magarr');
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
  end else if (SourceServicePage <> nil) and (CurPageID = SourceServicePage.ID) then begin
    Confirm := False;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Looks, QuietExitCode: Integer;
  Detail: String;
begin
  if CurStep <> ssPostInstall then Exit;
  SetupProcessRunning := True;
  SetupExitCode := 1;
  try
    SetupProgressPage.SetProgress(0, 1);
    SetupProgressPage.SetText('Starting Magarr setup...', 'Please wait');
    SetupProgressPage.Show;
    if not RunSetupPackage then
      FailSetup('Magarr setup could not be started. Inspect the setup log before retrying.');
    Looks := 0;
    while not FileExists(SetupDoneFile) do begin
      { 30 minutes of looking, five looks a second. Time the PC spends asleep is not counted,
        so waking it does not end a Setup that is still at work. }
      Looks := Looks + 1;
      if Looks > (30 * 60 * 5) then
        FailSetup('Magarr Setup did not finish within 30 minutes. It may still be working. The log is in ' + ExpandConstant('{app}') + '\.magarr-installer.');
      RefreshSetupProgress;
      Sleep(200);
    end;
    SetupExitCode := ReadSetupDoneCode;
    RefreshSetupProgress;
    if SetupExitCode <> 0 then begin
      Detail := ReadSetupSidecar('.error');
      if Detail = '' then
        Detail := 'Magarr Setup could not finish. Your settings were kept.';
      FailSetup(Detail);
    end;
  finally
    SetupProcessRunning := False;
    SetupProgressPage.Hide;
  end;
  if SetupExitCode = 0 then begin
    EnsureAddRemoveRegistration;
    if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}\QuietTasks.ps1') + '"',
      '', SW_HIDE, ewWaitUntilTerminated, QuietExitCode) or (QuietExitCode <> 0) then
      Log('Could not configure windowless startup for optional scheduled tasks.');
  end;
  Detail := ReadSetupSidecar('.notice');
  if Detail <> '' then
    SuppressibleMsgBox(Detail, mbInformation, MB_OK, IDOK);
end;

function RunUninstallScript(const ExtraArgs: String; var Reason: String): Boolean;
var
  ExitCode: Integer;
  Args, ErrorFile: String;
  Detail: AnsiString;
begin
  Reason := '';
  if (UninstallScriptPath = '') or (not FileExists(UninstallScriptPath)) then begin
    Reason := UninstallScriptPath + ' is missing.';
    Result := False;
    Exit;
  end;
  { The script writes the reason here when it cannot go on. The file is outside the folder it removes. }
  ErrorFile := ExpandConstant('{tmp}\magarr-uninstall.error');
  if FileExists(ErrorFile) then DeleteFile(ErrorFile);
  Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + UninstallScriptPath + '" -ApplicationRoot "' + ExpandConstant('{app}') + '" ' + ExtraArgs + ' -ErrorFile "' + ErrorFile + '"';
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, ExitCode) then begin
    Reason := 'Windows PowerShell could not be started: ' + SysErrorMessage(ExitCode);
    Result := False;
    Exit;
  end;
  Result := ExitCode = 0;
  if (not Result) and LoadStringFromFile(ErrorFile, Detail) then Reason := Trim(String(Detail));
end;

function InitializeUninstall(): Boolean;
var
  Reason: String;
begin
  UninstallScriptPath := ExpandConstant('{app}\scripts\Uninstall-Package.ps1');
  Result := RunUninstallScript('-ServiceOnly', Reason);
  if not Result then begin
    if Reason <> '' then Reason := ' ' + Reason;
    SuppressibleMsgBox('Magarr could not be stopped, so nothing was removed.' + Reason, mbError, MB_OK, IDOK);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Extra, Reason: String;
begin
  if CurUninstallStep = usPostUninstall then begin
    Extra := '-RemoveInstallDirectory -RemoveFirewallRules';
    if not RunUninstallScript(Extra, Reason) then begin
      if Reason <> '' then Reason := ' ' + Reason;
      SuppressibleMsgBox('Magarr could not finish removing the installation folder.' + Reason, mbError, MB_OK, IDOK);
    end else if (not UninstallSilent) and DirExists(ExpandConstant('{app}')) then
      { Same as Sonarr: uninstalling removes the program and keeps the data. }
      SuppressibleMsgBox('Settings, databases, logs and magazines were kept in ' + ExpandConstant('{app}') + '.', mbInformation, MB_OK, IDOK);
  end;
end;
