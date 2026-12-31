; （土豆姐版）提示词翻译器 v6.0 · Windows 10/11 跨机安装脚本（Inno Setup 6）
; 目标平台：Windows 10 (10.0) 及 Windows 11 x64
; 权限策略：默认免管理员权限安装至 %LOCALAPPDATA%\Programs\PromptMythmaker，用户数据独立保存在 %LOCALAPPDATA%\PromptMythmaker

#define MyAppName "提示词翻译器（土豆姐版）"
#define MyAppVersion "6.2.0"
#define MyAppPublisher "Prompt Mythmaker Win Edition"
#define MyAppExeName "PromptMythmaker.exe"
#define StagingDir "build_staging"
#define DistDir "dist"

[Setup]
AppId={{8D6B4F2A-7E21-4B8F-9C30-60A1E45D9F60}
AppMutex=Local\PromptMythmakerWinSingleInstanceV60
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} v{#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\PromptMythmaker
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
MinVersion=10.0
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
OutputDir={#DistDir}
OutputBaseFilename=PromptMythmaker-Setup-v{#MyAppVersion}-win64
SetupIconFile={#StagingDir}\assets\app.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName} v{#MyAppVersion}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
CloseApplications=force
CloseApplicationsFilter=PromptMythmaker.exe,pythonw.exe,python.exe,*.dll,*.pyd
RestartApplications=no
UsedUserAreasWarning=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式（推荐）"; GroupDescription: "快捷方式："; Flags: checkedonce
Name: "startupicon"; Description: "开机自动启动（后台静默就绪）"; GroupDescription: "启动选项："; Flags: unchecked

[Files]
Source: "{#StagingDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\app.ico"; Comment: "提示词翻译器（土豆姐版）v{#MyAppVersion}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\assets\app.ico"; Tasks: desktopicon; Comment: "提示词翻译器（土豆姐版）v{#MyAppVersion}"
Name: "{autoprograms}\卸载 {#MyAppName}"; Filename: "{uninstallexe}"

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "PromptMythmakerWin"; ValueData: """{app}\{#MyAppExeName}"""; Tasks: startupicon; Flags: uninsdeletevalue

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "立即启动 {#MyAppName}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\{#MyAppExeName}"; Flags: nowait; Check: IsAutoUpdateRelaunch

[UninstallDelete]
Type: filesandordirs; Name: "{app}\__pycache__"
Type: filesandordirs; Name: "{app}\runtime"
Type: dirifempty; Name: "{app}"

[Code]
function IsAutoUpdateRelaunch(): Boolean;
begin
  Result := ExpandConstant('{param:AUTOUPDATE|0}') = '1';
end;

function IsWebView2Installed(): Boolean;
var
  pv: String;
begin
  Result := False;
  if RegQueryStringValue(HKLM64, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', pv) and (pv <> '') and (pv <> '0.0.0.0') then
  begin
    Result := True;
    exit;
  end;
  if RegQueryStringValue(HKLM32, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', pv) and (pv <> '') and (pv <> '0.0.0.0') then
  begin
    Result := True;
    exit;
  end;
  if RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', pv) and (pv <> '') and (pv <> '0.0.0.0') then
  begin
    Result := True;
    exit;
  end;
end;

function InitializeSetup(): Boolean;
var
  errCode: Integer;
begin
  Result := True;
  if not IsWebView2Installed() then
  begin
    if not WizardSilent() then
    begin
      if MsgBox(
        '检测到当前 Windows 10 系统尚未安装 Microsoft Edge WebView2 运行时（Windows 11 默认自带）。' + #13#10 +
        '是否现在打开微软官方页面下载安装 WebView2？' + #13#10#13#10 +
        '选择「是」将打开官方下载页；选择「否」将继续安装本软件（稍后自行补装 WebView2 即可正常启动）。',
        mbConfirmation, MB_YESNO) = IDYES then
      begin
        ShellExec('open', 'https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/', '', '', SW_SHOWNORMAL, ewNoWait, errCode);
      end;
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  userDataDir: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    userDataDir := ExpandConstant('{localappdata}\PromptMythmaker');
    if DirExists(userDataDir) and (not UninstallSilent()) then
    begin
      if MsgBox('是否一并删除个人配置、历史记录与自定义术语库？' + #13#10 + userDataDir + #13#10#13#10 + '选择「否」可保留数据方便日后重装恢复。', mbConfirmation, MB_YESNO) = IDYES then
      begin
        DelTree(userDataDir, True, True, True);
      end;
    end;
  end;
end;
