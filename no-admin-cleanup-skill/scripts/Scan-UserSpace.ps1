<#
.SYNOPSIS  用户级磁盘占用只读扫描器（非管理员可运行，只统计不清理）
.PARAMETER OutputDirectory  可选，导出 CSV 到此目录
.PARAMETER Top              可选，大文件排行条数，默认 15
#>
[CmdletBinding()]
param([string]$OutputDirectory = "", [ValidateRange(5, 100)][int]$Top = 15)
$ErrorActionPreference = "Continue"

function Get-TreeSize {
    # 迭代枚举 + 跳过 reparse point：避免符号链接重复计数或死循环
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return -1 }
    try { $root = New-Object System.IO.DirectoryInfo($Path) } catch { return $null }
    $total = [long]0; $opened = $false
    $stack = New-Object System.Collections.Stack; $stack.Push($root)
    while ($stack.Count -gt 0) {
        $dir = $stack.Pop()
        try { $files = $dir.EnumerateFiles(); $opened = $true } catch { $files = $null }
        if ($files) { try { foreach ($f in $files) { $total += $f.Length } } catch { } }
        try { $subs = $dir.EnumerateDirectories() } catch { $subs = $null }
        if ($subs) {
            foreach ($d in $subs) {
                try { if ((($d.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -eq 0)) { $stack.Push($d) } } catch { }
            }
        }
    }
    if (-not $opened) { return $null }
    return $total
}

function Fmt($b) {
    if ($null -eq $b) { return "受限" }
    if ($b -lt 0) { return "不存在" }
    if ($b -ge 1GB) { return ("{0:N2} GB" -f ($b / 1GB)) }
    if ($b -ge 1MB) { return ("{0:N1} MB" -f ($b / 1MB)) }
    return ("{0:N0} KB" -f ($b / 1KB))
}

$rows = New-Object System.Collections.ArrayList
function Add($g, $n, $p, $s, $note) { $null = $rows.Add([PSCustomObject]@{ G = $g; N = $n; P = $p; S = (Fmt $s); B = $s; Note = $note }) }

$u = $env:USERPROFILE; $L = $env:LOCALAPPDATA; $R = $env:APPDATA
$isAdmin = (New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

Write-Output "# 用户级磁盘占用扫描（只读）"
Write-Output ""
Write-Output ("- 时间：{0}" -f (Get-Date -Format "yyyy-MM-dd HH:mm"))
Write-Output ("- 用户：{0}" -f [Security.Principal.WindowsIdentity]::GetCurrent().Name)
Write-Output ("- 权限：{0}" -f $(if ($isAdmin) { "管理员" } else { "非管理员（系统目录显示「受限」属正常）" }))
Write-Output ""
Write-Output "## 磁盘容量"
Write-Output ""
Write-Output "| 盘符 | 已用 | 剩余 |"
Write-Output "| --- | ---: | ---: |"
Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue | ForEach-Object {
    if ($_.Used -gt 0) { Write-Output ("| {0}: | {1} | {2} |" -f $_.Name, (Fmt $_.Used), (Fmt $_.Free)) }
}
Write-Output ""

# 已安装版本索引 —— 用于判别「程序本体」与「旧版本残留」
$inst = @{}
foreach ($k in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
                 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
                 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')) {
    Get-ItemProperty $k -ErrorAction SilentlyContinue | ForEach-Object {
        if ($_.DisplayName -and $_.DisplayVersion) { $inst[$_.DisplayName] = $_.DisplayVersion }
    }
}
function VerOf($like) { foreach ($k in $inst.Keys) { if ($k -like $like) { return $inst[$k] } } return $null }

# A 类：零风险
Add "A" "用户临时文件 %TEMP%" $env:TEMP (Get-TreeSize $env:TEMP) "可清空内容，被占用的跳过"
foreach ($x in @(
    @("Edge 缓存", "$L\Microsoft\Edge\User Data\Default\Cache"),
    @("Chrome 缓存", "$L\Google\Chrome\User Data\Default\Cache"),
    @("崩溃转储", "$L\CrashDumps"),
    @("WorkBuddy 更新包", "$L\@genieworkbuddy-desktop-updater"),
    @("微信升级补丁包", "$R\Tencent\xwechat\update"),
    @("微信浏览器缓存", "$R\Tencent\xwechat\radium"),
    @("微信日志", "$R\Tencent\xwechat\log"))) {
    if (Test-Path -LiteralPath $x[1]) { Add "A" $x[0] $x[1] (Get-TreeSize $x[1]) "残留或可再生缓存" }
}
$thumb = "$L\Microsoft\Windows\Explorer"
if (Test-Path -LiteralPath $thumb) {
    $tb = [long]0
    Get-ChildItem -LiteralPath $thumb -Filter 'thumbcache_*.db' -File -Force -ErrorAction SilentlyContinue | ForEach-Object { $tb += $_.Length }
    if ($tb -gt 0) { Add "A" "缩略图缓存" "$thumb\thumbcache_*.db" $tb "需停 explorer 后删，重启重建" }
}
if (Test-Path -LiteralPath 'C:\$RECYCLE.BIN') {
    Add "A" "回收站" 'C:\$RECYCLE.BIN' (Get-TreeSize 'C:\$RECYCLE.BIN') "清空前确认无被误删文件；不可逆"
}

# WPS 多版本判别：与已装版本一致者为本体，其余为残留
$wps = "$L\Kingsoft\WPS Office"
if (Test-Path -LiteralPath $wps) {
    $v = VerOf "WPS Office*"
    $dirs = @(Get-ChildItem -LiteralPath $wps -Directory -Force -ErrorAction SilentlyContinue)
    foreach ($d in $dirs) {
        if ($v -and ($v -like "*$($d.Name)*")) {
            Add "C" "WPS 当前版本本体" $d.FullName (Get-TreeSize $d.FullName) "已安装版本 $v，不可删"
        } elseif ($dirs.Count -gt 1) {
            Add "A" "WPS 旧版本残留" $d.FullName (Get-TreeSize $d.FullName) "当前版本为 $v，此为升级遗留"
        }
    }
}

# B 类：需确认
foreach ($x in @(
    @("微信小程序插件", "$R\Tencent\xwechat\xplugin"),
    @("钉钉数据目录", "$R\DingTalk"),
    @("WPS 配置与备份", "$R\kingsoft"),
    @("ima 用户数据", "$L\ima.copilot\User Data"),
    @("下载文件夹", "$u\Downloads"))) {
    if (Test-Path -LiteralPath $x[1]) { Add "B" $x[0] $x[1] (Get-TreeSize $x[1]) "可能含用户数据，需逐项确认" }
}

# C 类：禁止
foreach ($x in @(
    @("系统 WinSxS", "C:\Windows\WinSxS"),
    @("系统 System32", "C:\Windows\System32"),
    @("系统 Installer", "C:\Windows\Installer"),
    @("程序安装目录", "$L\Programs"),
    @("微信聊天文件", "$u\Documents\xwechat_files"),
    @("企业管控组件", "C:\Program Files\Asiainfo Security"),
    @("企业管控组件", "C:\UniAccessAgentDownloadData"))) {
    if (Test-Path -LiteralPath $x[1]) { Add "C" $x[0] $x[1] (Get-TreeSize $x[1]) "禁止删除" }
}

# GitHub Desktop 本体判别（最易被误判为旧版本）
$gd = "$L\GitHubDesktop"
if (Test-Path -LiteralPath $gd) {
    $v = VerOf "GitHub Desktop*"
    Get-ChildItem -LiteralPath $gd -Directory -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like "app-*" } | ForEach-Object {
            $dv = ($_.Name -split "app-")[-1]
            if ($v -and $dv -eq $v) {
                Add "C" "GitHubDesktop 程序本体" $_.FullName (Get-TreeSize $_.FullName) "已装版本 $v 与本目录一致，删除将导致程序无法启动"
            } else {
                Add "B" "GitHubDesktop 疑似旧版本" $_.FullName (Get-TreeSize $_.FullName) "目录 $dv 不等于已装 $v，确认后可清"
            }
        }
}

# 输出
$t = @{ "A" = "A 类：零风险"; "B" = "B 类：需确认"; "C" = "C 类：禁止触碰" }
foreach ($g in @("A", "B", "C")) {
    Write-Output ("## " + $t[$g]); Write-Output ""
    $sub = @($rows | Where-Object { $_.G -eq $g })
    if ($sub.Count -eq 0) { Write-Output "_（无匹配项）_"; Write-Output ""; continue }
    Write-Output "| 级别 | 项目 | 体积 | 说明 |"
    Write-Output "| --- | --- | ---: | --- |"
    foreach ($r in $sub) { Write-Output ("| {0} | {1} | {2} | {3} |" -f $r.G, $r.N, $r.S, $r.Note) }
    Write-Output ""
}

Write-Output ("## 用户目录最大 {0} 个文件" -f $Top); Write-Output ""
Write-Output "| 体积 | 路径 |"; Write-Output "| ---: | --- |"
Get-ChildItem -LiteralPath $u -Recurse -File -Force -ErrorAction SilentlyContinue |
    Sort-Object Length -Descending | Select-Object -First $Top |
    ForEach-Object { Write-Output ("| {0} | {1} |" -f (Fmt $_.Length), $_.FullName) }
Write-Output ""

$sa = [long]0; $rows | Where-Object { $_.G -eq "A" -and $_.B -gt 0 } | ForEach-Object { $sa += $_.B }
$sb = [long]0; $rows | Where-Object { $_.G -eq "B" -and $_.B -gt 0 } | ForEach-Object { $sb += $_.B }
Write-Output "## 汇总"; Write-Output ""
Write-Output ("- A 类可回收合计：**{0}**" -f (Fmt $sa))
Write-Output ("- B 类待确认合计：**{0}**" -f (Fmt $sb))
Write-Output ""
Write-Output "> 只读统计，未删除或移动任何文件。删除后须核对回收站增量，否则空间并未释放。"

if ($OutputDirectory) {
    New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
    $rows | Export-Csv -LiteralPath (Join-Path $OutputDirectory "scan-result.csv") -NoTypeInformation -Encoding UTF8
    Write-Output ("`n> CSV 已导出：{0}" -f (Join-Path $OutputDirectory "scan-result.csv"))
}
