# -*- coding: utf-8 -*-
# 一键编译 Windows 无边框抗锯齿桌面宿主 PromptMythmaker.exe（含 Win10/11 + PerMonitorV2 DPI 清单）
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw "未找到 .NET Framework 4.x 编译器：$csc" }

& $csc `
  /nologo /target:winexe /optimize+ /utf8output `
  "/out:$root\PromptMythmaker.exe" `
  "/win32icon:$root\assets\app.ico" `
  "/win32manifest:$root\host\app.manifest" `
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll `
  /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll `
  "/r:$root\Microsoft.Web.WebView2.Core.dll" `
  "/r:$root\Microsoft.Web.WebView2.WinForms.dll" `
  "$root\host\FloatingHost.cs"

if ($LASTEXITCODE -ne 0) { throw "编译失败 (code=$LASTEXITCODE)" }
Write-Host "编译成功：$root\PromptMythmaker.exe"
