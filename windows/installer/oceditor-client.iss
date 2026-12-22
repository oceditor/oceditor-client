#ifndef MyVersion
  #define MyVersion "0.3.1"
#endif
#ifndef SourceDir
  #define SourceDir "..\..\dist\client-win-x64"
#endif

#define AppName "OCEditor Client"

[Setup]
AppId={{A7B2E0C4-5D3F-4E8A-9C1B-2F6D8A4E7C31}
AppName={#AppName}
AppVersion={#MyVersion}
AppPublisher=OCEditor
DefaultDirName={autopf}\OCEditorClient
DisableProgramGroupPage=yes
OutputDir=..\..\dist\installer
OutputBaseFilename=oceditor-client-{#MyVersion}-win-x64
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
WizardStyle=modern
UninstallDisplayName={#AppName} {#MyVersion}

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加任务："; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\OCEditor Client"; Filename: "{app}\OcEditor.Windows.exe"
Name: "{autodesktop}\OCEditor Client"; Filename: "{app}\OcEditor.Windows.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\OcEditor.Windows.exe"; Description: "启动 OCEditor Client"; Flags: nowait postinstall skipifsilent
