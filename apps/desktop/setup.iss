[Setup]
AppId=StockLLM.Desktop
AppName=StockLLM
AppVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\StockLLM
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DefaultGroupName=StockLLM
AllowNoIcons=yes
DisableProgramGroupPage=no
DisableDirPage=no
ShowLanguageDialog=yes
LanguageDetectionMethod=uilanguage
UninstallDisplayIcon={app}\StockLLM.exe
SetupIconFile=icon.ico
OutputDir=artifacts
OutputBaseFilename=StockLLM-{#AppVersion}-win-x64-setup
Compression=lzma2/fast
SolidCompression=yes
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
#ifndef ChineseMessages
#define ChineseMessages "compiler:Languages\ChineseSimplified.isl"
#endif
Name: "chinesesimplified"; MessagesFile: "{#ChineseMessages}"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#SourceRoot}\StockLLM.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceRoot}\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs; Excludes: "*.log,startup-error.txt"

[INI]
Filename: "{app}\installed.ini"; Section: "StockLLM"; Key: "Version"; String: "{#AppVersion}"; Flags: uninsdeleteentry uninsdeletesectionifempty

[UninstallDelete]
Type: files; Name: "{app}\installed.ini"
Type: files; Name: "{app}\app\bin\app.log"

[Icons]
Name: "{group}\StockLLM"; Filename: "{app}\StockLLM.exe"
Name: "{userdesktop}\StockLLM"; Filename: "{app}\StockLLM.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\StockLLM.exe"; Description: "{cm:LaunchProgram,StockLLM}"; Flags: nowait postinstall skipifsilent unchecked
