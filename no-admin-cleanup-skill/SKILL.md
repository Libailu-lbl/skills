---
name: no-admin-system-cleanup
description: 在无管理员权限的 Windows 终端上清理垃圾文件与临时数据的方法论与可执行工具。适用于用户提出「清理电脑垃圾 / C 盘满了 / 释放磁盘空间 / 清理缓存 / 电脑变慢」而当前账号不在本地管理员组、无法提权的情形。包含 A/B/C 三级风险分级、程序本体与旧版本残留的判别方法、只读扫描脚本，以及「删除不等于释放」等实测硬约束。
agent_created: true
---

# 无管理员系统清理

面向**普通用户权限**（非管理员、无法提权）的 Windows 磁盘清理流程。目标不是"清得最多"，而是**在权限边界内清得安全、清得可回滚**。

## 何时使用

- 用户说"清理垃圾""C 盘满了""释放空间""清理缓存""电脑卡"
- 场景特征：公司管控电脑、普通员工账号、IT 不给管理员权限
- 已明确"不能重装系统""不能动系统文件""不能装第三方软件"

**不适用**：有管理员权限的机器（改用 `cleanmgr /sageset` + DISM 清组件库，收益高一个数量级）；Linux/macOS。

## 三条铁律

1. **只读先行**：先扫描出准确数字，再讨论删什么。不允许凭感觉列出"可以删的目录"。
2. **只动自有权限且可再生的路径**：`%LOCALAPPDATA%`、`%APPDATA%`、`%TEMP%` 下属于当前用户的缓存与残留；系统目录一律不碰。
3. **判断是否见效，只看磁盘剩余空间**，不看"移走了多少 MB"。这条是被反复验证的坑，见 `references/pitfalls.md`。

## 清理目标

按风险分三级。完整路径模板与判别标准见 `references/targets.md`。

| 级别 | 含义 | 典型目标 |
| --- | --- | --- |
| **A 零风险** | 删除后自动重建，或为已完成升级的残留 | 用户临时目录、浏览器缓存（Cache/Code Cache/GPUCache）、缩略图缓存、崩溃转储、应用更新包残留、**旧版本程序目录**、聊天软件的 `update`/`radium`/`log` |
| **B 需确认** | 可能含用户数据或应用状态 | 下载文件夹、聊天软件插件缓存、办公软件备份与云缓存、IM 数据目录、应用 User Data |
| **C 禁止** | 权限不可及或删除即损坏 | `WinSxS`、`System32`、`servicing`、`Windows\Installer`、`Program Files*`、程序本体目录、聊天记录目录、`pagefile.sys`/`hiberfil.sys`、企业管控组件 |

**最容易犯的两类错**（必须逐条核对，详见 `references/pitfalls.md`）：

- 把**程序本体**当旧版本残留删掉 → 程序报废。判别方法：比对注册表 `DisplayVersion` 与目录名版本号，一致即本体。
- 把**聊天记录**当缓存删掉 → 数据永久丢失。判别方法：出现 `Documents\<app>_files\` 之类保存收到文件的目录，一律归 C 级，交给应用内"存储空间管理"。

## 安全限制

硬约束，任何情况下不突破。详见 `references/safety.md`。

- **不删除系统关键文件**：`C:\Windows` 下除 `Temp` 外一律不碰；`System32`/`WinSxS`/`servicing`/`Installer` 明令禁止。
- **只操作当前用户有权限的路径**：路径必须位于当前用户配置目录内。写入失败（拒绝访问）即跳过，不强改 ACL、不夺取所有权。
- **不做提权尝试**：不调用 `runas`、不伪造 UAC、不引导用户"右键以管理员运行"来绕过限制。权限边界是前提，不是障碍。
- **识别企业管控**：见到 `UniAccess`、`Asiainfo Security`、`Symantec`、`CrowdStrike` 等终端管控目录，标记为 C 级并提示合规边界，告知装第三方软件需先报 IT。
- **删除方式分级**：有回滚价值的先移到另一磁盘的隔离区；纯缓存可直接删除；**清空回收站属不可逆操作，必须单独取得用户确认**。
- **不安装第三方清理软件**：管控终端上优先用系统内置工具 + 本 skill 自带脚本。

## 执行步骤

### Step 0 · 预检（只读）

```powershell
# 是否管理员（False 才走本流程）
(New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
# 磁盘余量
Get-PSDrive C,D | Select-Object Name,@{n='FreeGB';e={[math]::Round($_.Free/1GB,1)}}
# 目标相关进程是否在运行（运行中会锁文件）
Get-Process -Name wps,Weixin,msedge,chrome -ErrorAction SilentlyContinue | Select-Object Name,Path -Unique
```

同时确认：是否存在第二块磁盘可做隔离区（迁移优于删除的前提）。

### Step 1 · 只读扫描

```powershell
# 本 skill 自带，纯只读、非管理员可运行、输出 Markdown 表 + CSV
powershell -ExecutionPolicy Bypass -File scripts/Scan-UserSpace.ps1 -OutputDirectory .\out
```

不得跳步。没有扫描数字就开始删，等于赌博。

### Step 2 · 分级评审

把扫描结果按 A/B/C 归类，向用户呈现三项内容：**确切路径、实测体积、删除后的后果**。A 级可批量建议，B 级必须逐项确认，C 级只做提示不动手。

### Step 3 · 执行（隔离区优先）

```powershell
# 有回滚价值的：移到另一磁盘隔离区（真正释放本盘，且可还原）
robocopy "<源目录>" "D:\_cleanup_quarantine_<日期>\<名称>" /MOVE /E /NFL /NDL /NJH /NJS /R:1 /W:1
# 纯缓存：直接删内容，保留父目录；被占用的一律跳过
Remove-Item -LiteralPath "$env:TEMP\*" -Recurse -Force -ErrorAction SilentlyContinue
```

单批不超过 10 个目标，每批做完即核对"源已清空 + 目标体积一致"，出现异常立即停。

### Step 4 · 核验回收站（本流程最容易漏的一步）

实测发现：不少环境里删除动作会落入回收站，**空间并未释放**。因此每轮删除后必须：

```powershell
# 看回收站增量
(Get-ChildItem 'C:\$RECYCLE.BIN' -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB
```

若增量等于本轮删除量，说明全进了回收站 —— 必须**经用户明确同意**后清空，否则本轮清理等于没做。

### Step 5 · 复测与交代

```powershell
Get-PSDrive C | Select-Object @{n='FreeGB';e={[math]::Round($_.Free/1GB,3)}}
```

对比 Step 0 基线，给出净变化。**若净收益低于预期，如实说明原因**（常见：删除进回收站、应用立即重建缓存、同期其他程序写入），不要用"已清理 X MB"掩盖空间没涨的事实。

## 输出说明

每次执行后向用户交付四段内容：

1. **结果表**：`项目 | 计划体积 | 实际处理 | 结果（✅/⚠️/❌）`，逐项列出，含失败原因
2. **空间账**：执行前剩余 → 执行后剩余 → 净增，并说明与"移出总量"的差额去向
3. **未完成项**：被占用、被策略拦截、需提权的项，写清原因与后续建议
4. **回滚说明**：隔离区路径、保留期限、如何还原；以及哪些操作不可逆

不要输出"清理完成，电脑变快了"这类无依据结论 —— 磁盘清理只释放空间，不提升运行速度。

## 内置脚本

`scripts/Scan-UserSpace.ps1` —— 只读扫描器：

- 按 A/B/C 三级输出，自动判别程序本体与旧版本残留（比对注册表 `DisplayVersion`）
- 非管理员可运行；无删除语句；不联网
- 跳过 reparse point 防符号链接重复计数；单目录出错不中断
- 支持 `-OutputDirectory` 导出 CSV、`-Top N` 调整大文件排行

## 参考文档

| 文件 | 内容 |
| --- | --- |
| `references/targets.md` | 清理目标完整清单、路径模板、逐项判别标准与预期收益 |
| `references/safety.md` | 安全限制、禁止清单、权限边界、企业管控识别、删除方式选择 |
| `references/pitfalls.md` | 实测踩坑：删除进回收站、本体误判、盲区目录、安全策略拦截等 |
