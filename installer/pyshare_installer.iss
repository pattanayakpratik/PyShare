#define MyAppName "PyShare"
#define MyAppVersion "5.1.0"
#define MyAppPublisher "Pratik Pattanayak"
#define MyAppURL "https://github.com/pattanayakpratik/PyShare"
#define MyAppExeName "PyShare.exe"

; The small program behind the right-click entry. The C# compiler is part of Windows.
#if Exec(GetEnv("WINDIR") + "\Microsoft.NET\Framework64\v4.0.30319\csc.exe", "/nologo /optimize /target:winexe /win32icon:..\backend\app_icon.ico /out:..\dist\PyShareSend.exe PyShareSend.cs", SourcePath, 1, SW_HIDE) != 0
  #error PyShareSend.cs did not compile
#endif

[Setup]
AppId={{C8E64F77-9E4B-4E38-A68B-B0D4EE88D930}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} v{#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
AppMutex=Global\PyShare_Desktop_App_Mutex
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
OutputDir=..\dist
OutputBaseFilename=PyShare-Setup-v{#MyAppVersion}
SetupIconFile=..\backend\app_icon.ico
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=dialog
UsedUserAreasWarning=no
ChangesAssociations=yes
UninstallDisplayIcon={app}\{#MyAppExeName}
VersionInfoVersion=5.1.0.0
VersionInfoCompany={#MyAppPublisher}
VersionInfoDescription=PyShare - Local & P2P File Sharing Studio Installer
VersionInfoCopyright=Copyright (c) 2026 {#MyAppPublisher}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "explorermenu"; Description: "Add ""Share with {#MyAppName}"" to the right-click menu of files and folders"; GroupDescription: "File Explorer:"

[Files]
Source: "..\dist\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\PyShareSend.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\backend\app_icon.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\backend\app_icon.png"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app_icon.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\app_icon.ico"; Tasks: desktopicon
; "Send to" gives PyShare any number of files at once; Explorer hides the right-click entry above 15
Name: "{usersendto}\{#MyAppName}"; Filename: "{app}\PyShareSend.exe"; Parameters: "--share"; IconFilename: "{app}\app_icon.ico"; Tasks: explorermenu

[Registry]
Root: HKA; Subkey: "Software\Classes\*\shell\PyShare"; ValueType: string; ValueName: ""; ValueData: "Share with {#MyAppName}"; Flags: uninsdeletekey; Tasks: explorermenu
Root: HKA; Subkey: "Software\Classes\*\shell\PyShare"; ValueType: string; ValueName: "Icon"; ValueData: """{app}\app_icon.ico"""; Tasks: explorermenu
Root: HKA; Subkey: "Software\Classes\*\shell\PyShare\command"; ValueType: string; ValueName: ""; ValueData: """{app}\PyShareSend.exe"" --share ""%1"""; Tasks: explorermenu
Root: HKA; Subkey: "Software\Classes\Directory\shell\PyShare"; ValueType: string; ValueName: ""; ValueData: "Share with {#MyAppName}"; Flags: uninsdeletekey; Tasks: explorermenu
Root: HKA; Subkey: "Software\Classes\Directory\shell\PyShare"; ValueType: string; ValueName: "Icon"; ValueData: """{app}\app_icon.ico"""; Tasks: explorermenu
Root: HKA; Subkey: "Software\Classes\Directory\shell\PyShare\command"; ValueType: string; ValueName: ""; ValueData: """{app}\PyShareSend.exe"" --share ""%1"""; Tasks: explorermenu

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[Code]
// On uninstall, offer to delete received files and settings. PyShare itself knows its folders (Downloads can be on
// another drive) and leaves shared originals and folders the user picked alone, so it does the deleting.
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  ResultCode: Integer;
begin
  if CurUninstallStep = usUninstall then
  begin
    if SuppressibleMsgBox('Do you also want to delete the files PyShare received (the PyShare folder in Downloads, and PyShare_Files on the Desktop from older versions) and its settings?' + #13#10#13#10 + 'Files you shared stay where they are.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
      Exec(ExpandConstant('{app}\{#MyAppExeName}'), '--uninstall --delete-files', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  end;
end;
