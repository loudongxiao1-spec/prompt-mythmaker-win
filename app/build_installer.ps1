# -*- coding: utf-8 -*-
# （土豆姐版）提示词翻译器 v6.0 · 自动化精简打包构建脚本（含隐私零泄露强检）
$ErrorActionPreference = 'Stop'

$root    = $PSScriptRoot
$staging = Join-Path $root 'build_staging'
$dist    = Join-Path $root 'dist'
$iscc    = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
  'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
  'C:\Program Files\Inno Setup 6\ISCC.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not (Test-Path $iscc)) {
  throw "未找到 Inno Setup 6 编译器：$iscc"
}

Write-Host '=== 1. 清理旧 staging 目录并准备发行根目录 ==='
if (Test-Path $staging) { Remove-Item -Path $staging -Recurse -Force }
New-Item -ItemType Directory -Path $staging -Force | Out-Null
New-Item -ItemType Directory -Path $dist -Force | Out-Null

# 2. 复制程序主体文件（不含 data/、backups/、host/、__pycache__）
$topFiles = @(
  'PromptMythmaker.exe',
  'Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll',
  'WebView2Loader.dll',
  'backend.py',
  'glossary_engine.py',
  'net_transport.py',
  'updater.py',
  'index.html',
  'README.md'
)
foreach ($f in $topFiles) {
  $src = Join-Path $root $f
  if (-not (Test-Path $src)) { throw "缺少必须发行文件：$src" }
  Copy-Item -Path $src -Destination (Join-Path $staging $f) -Force
}

foreach ($d in @('assets', 'css', 'js')) {
  Copy-Item -Path (Join-Path $root $d) -Destination (Join-Path $staging $d) -Recurse -Force
}
Remove-Item (Join-Path $staging 'assets\Avatar_legacy_v2.png') -Force -ErrorAction SilentlyContinue

# 写入无 BOM UTF-8 安装版标志
[System.IO.File]::WriteAllText((Join-Path $staging 'installed.flag'), "installed=6.2.0-win`n", [System.Text.UTF8Encoding]::new($false))

Write-Host '=== 2. 复制精简便携 Python 运行时（剥离非运行冗余包） ==='
$pySrc = Join-Path $root 'runtime\python'
$pyDst = Join-Path $staging 'runtime\python'
New-Item -ItemType Directory -Path $pyDst -Force | Out-Null
& robocopy $pySrc $pyDst /E /NFL /NDL /NJH /NJS /NC /NS /XD __pycache__ tests test pip setuptools wheel PIL Pillow hf_xet _pytest pytest /XF *.pyc *.pyo *.pdb | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy runtime\python 失败 (code=$LASTEXITCODE)" }

# 删除冗余 dist-info / egg-info 以减少文件数和压缩体积（保留核心包元数据以防 importlib.metadata 依赖）
$sp = Join-Path $pyDst 'Lib\site-packages'
foreach ($rem in @('pip', 'pip-*', 'setuptools', 'setuptools-*', 'wheel', 'wheel-*', 'PIL', 'pillow-*', 'hf_xet', 'hf_xet-*', 'pkg_resources', '_distutils_hack', 'distutils-precedence.pth')) {
  Get-ChildItem -Path $sp -Filter $rem -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host '=== 3. 复制双引擎离线语音模型（解引用 Whisper 软链为扁平实体目录，彻底兼容 Win10/11 无管理员权限） ==='
$modelsDst = Join-Path $staging 'runtime\models'
New-Item -ItemType Directory -Path $modelsDst -Force | Out-Null

# 3.1 SenseVoiceSmall + silero_vad
$svName = 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17'
& robocopy (Join-Path $root "runtime\models\$svName") (Join-Path $modelsDst $svName) /E /NFL /NDL /NJH /NJS /NC /NS | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy SenseVoice 失败" }
if (Test-Path (Join-Path $root 'runtime\models\silero_vad.onnx')) {
  Copy-Item (Join-Path $root 'runtime\models\silero_vad.onnx') (Join-Path $modelsDst 'silero_vad.onnx') -Force
}

# 3.2 将 Whisper HuggingFace 缓存快照解引用为扁平实体目录 faster-whisper-small
$snapRoot = Join-Path $root 'runtime\models\whisper-cache\models--Systran--faster-whisper-small\snapshots'
$snapDir = Get-ChildItem -Path $snapRoot -Directory | Select-Object -First 1
if (-not $snapDir) { throw "未找到 Whisper 快照目录：$snapRoot" }
$flatWhisper = Join-Path $modelsDst 'faster-whisper-small'
New-Item -ItemType Directory -Path $flatWhisper -Force | Out-Null
$pyExe = Join-Path $root 'runtime\python\python.exe'
& $pyExe -c @"
import os, shutil
from pathlib import Path
src = Path(r'$($snapDir.FullName)')
dst = Path(r'$flatWhisper')
for item in src.iterdir():
    real_path = item.resolve()
    target = dst / item.name
    shutil.copy2(str(real_path), str(target))
    print('WHISPER_FLAT:', item.name, round(target.stat().st_size / 1024 / 1024, 2), 'MB')
assert (dst / 'model.bin').stat().st_size > 100 * 1024 * 1024, 'model.bin 体积异常！'
"@
if ($LASTEXITCODE -ne 0) { throw "解引用 Whisper 模型失败" }

Write-Host '=== 4. 隐私与纯净度强检（严禁包含任何本机个人 Key/历史/缓存） ==='
$forbidden = @(
  (Join-Path $staging 'data'),
  (Join-Path $staging 'backups'),
  (Join-Path $staging 'runtime\webview2_data'),
  (Join-Path $staging 'runtime\webview2_pkg')
)
foreach ($fp in $forbidden) {
  if (Test-Path $fp) { throw "隐私强检失败：staging 中发现禁止目录 $fp" }
}
$leakFiles = Get-ChildItem -Path $staging -Recurse -File -Include 'settings.json','history.json','glossary.json','asr.log','auth.json' -ErrorAction SilentlyContinue
if ($leakFiles) {
  throw "隐私强检失败：staging 中发现个人数据文件 $($leakFiles.FullName -join ', ')"
}

$stagingMB = [math]::Round(((Get-ChildItem -Path $staging -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 2)
Write-Host "Staging 纯净总体积：$stagingMB MB（相比原开发目录 1268 MB 已剥离全部个人缓存/安装包残渣/非运行包）"

Write-Host '=== 5. 调用 Inno Setup 6.7.3 编译单文件安装包 ==='
& $iscc (Join-Path $root 'installer.iss')
if ($LASTEXITCODE -ne 0) { throw "Inno Setup 编译失败 (code=$LASTEXITCODE)" }

$exePath = Join-Path $dist 'PromptMythmaker-Setup-v6.2.0-win64.exe'
$fi = Get-Item $exePath
$hash = (Get-FileHash -Path $exePath -Algorithm SHA256).Hash.ToUpper()
Write-Host "INSTALLER_OK: $($fi.FullName)"
Write-Host "INSTALLER_MB: $([math]::Round($fi.Length / 1MB, 2)) MB"
Write-Host "INSTALLER_SHA256: $hash"
[System.IO.File]::WriteAllText((Join-Path $dist 'SHA256.txt'), "$hash  PromptMythmaker-Setup-v6.2.0-win64.exe`n", [System.Text.UTF8Encoding]::new($false))
