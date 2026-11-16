# 实测踩坑记录

以下每一条都来自真实执行，不是理论推演。按踩坑概率排序。

## 1. 删除 ≠ 释放：删除动作可能全部落入回收站

**现象**：清掉 4.4 GB，复测 C 盘已用**不降反升**（104.48 → 107.32 GB）。

**根因**：该环境下 `Remove-Item` 与 `robocopy /MOVE` 移动完成后的源删除，**全部进了回收站**。回收站从 141 MB 涨到 4561 MB，其中当日新增 13939 项 / 4415.7 MB，与清理量严丝合缝。而回收站就在系统盘上，所以一个字节都没释放。

**判别**：

```powershell
(Get-ChildItem 'C:\$RECYCLE.BIN' -Recurse -Force -File -ErrorAction SilentlyContinue |
  Measure-Object Length -Sum).Sum / 1MB
```

增量 ≈ 本轮删除量，即命中此坑。

**正确做法**：删除后必须核对回收站增量；确认其中内容有备份或可再生后，**经用户同意再清空**，才算真正释放。

**推论**：`Clear-RecycleBin -Force` 在本机会报"系统找不到指定的文件"且清不干净，需再对 `C:\$RECYCLE.BIN\<SID>` 逐项删除才能归零。

## 2. 程序本体被误判为"旧版本残留"

**现象**：`%LOCALAPPDATA%\<app>\app-3.6.10` 看着像升级残留（版本号 + 只有单目录），实为**当前唯一版本**，注册表 `DisplayVersion` 正是 `3.6.10`。删掉程序直接打不开。

**根因**：网上教程常笼统地说"`app-x.y.z` 是旧版本可删"，但该结论只在"存在多个版本目录且其中一个在用"时成立。

**判别（三条证据一致才动手）**：

```powershell
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' |
  Where-Object { $_.DisplayName -like '<产品>*' } | Select-Object DisplayName, DisplayVersion
Get-Process -Name <进程名> | Select-Object Name, Path -Unique   # 最可靠：进程实际路径
```

**正确做法**：目录版本 == `DisplayVersion` → 本体，C 级；仅当存在多个版本且进程指向另一版本时，其余才是残留。

## 3. 聊天记录被当成缓存删

**现象**：`%USERPROFILE%\Documents\<app>_files\` 体积 1.6 GB，名字带 `_files`，容易被归入"缓存"。

**实际内容**：真实聊天记录与收到的文件（含 254 MB 的工作课件、307 MB 的视频）。

**正确做法**：出现 `Documents\<app>_files` 一律 C 级。清理只能通过应用内"设置 → 存储空间管理"，由应用自己保留文字记录、只删媒体文件。手动删目录 = 记录永久丢失。

## 4. 应用缓存"边清边长"

**现象**：把 `traces`、`cache` 移走后，C 盘剩余反而少了 0.58 GB。

**根因**：这些是应用**正在使用**的活缓存，移走后立即重建；叠加第 1 条（删除进回收站），净效果为负。

**正确做法**：识别"活缓存"——目录最后写入时间就在当下、且应用进程正在运行的，不要指望清理收益。这类目录属于应用自身管理范畴，收益低、风险高，**不如不动**。

## 5. 扫描盲区：用户目录根下的点开头目录

**现象**：最初只扫 `AppData`、`Documents`、`Downloads`，漏掉 `C:\Users\<用户>\.workbuddy`（**8.7 GB**），其中会话快照单个近 3 GB。

**根因**：以 `.` 开头的目录在资源管理器默认隐藏，常规"用户目录大户"扫描也容易忽略。

**正确做法**：扫用户目录时用 `Get-ChildItem -Force`，并单列所有点开头目录的体积。这类目录通常存快照/索引/凭据，属应用私有，**只报告不动手**。

## 6. 安全策略拦截文件移出应用目录

**现象**：从 `%USERPROFILE%\.workbuddy\logs` 移文件到 D 盘，773 个文件**全部**被拦截，返回"命令触发了需要确认的安全策略"。

**正确做法**：遇到策略拦截立即停止，**不换工具重试、不换等价写法绕过**。如实告知用户该路径不可操作，改为建议应用内清理或交由 IT。

## 7. 大文件 ≠ 该删

**现象**：本机 Top 10 大文件中，只有 2 个可清；其余是程序本体（`chrome.dll`、`WorkBuddy.exe`）、真实数据（聊天视频、培训课件）。

**正确做法**：列出大文件后必须逐个定性（可清 / 本体 / 数据），不能按体积排序直接建议删除。

## 8. 系统盘的大头根本动不了

**现象**：`C:\Windows` 占 43.25 GB，其中 `WinSxS` 29.74 GB。用户只看到"还有一半空间被占着"。

**根因**：`cleanmgr` 的"清理系统文件"按钮触发 UAC，非管理员不可用；DISM 组件清理同样需提权。

**正确做法**：一开始就讲清这是**权限硬边界**，不要承诺"能清几十 G"。引导用户走两条路：请 IT 提权清更新缓存，或把数据迁到其他磁盘（后者立即见效且不需权限）。

## 9. 停止 explorer 清缩略图后桌面消失

**现象**：`Stop-Process -Name explorer` 后删除 `thumbcache_*.db`，桌面与任务栏消失。

**正确做法**：命令末尾必须 `Start-Process explorer` 恢复；若仍无桌面，让用户 `Ctrl+Shift+Esc` → 文件 → 运行新任务 → `explorer`。执行前告知用户"屏幕会闪一下"。

## 10. 临时目录删不干净是正常的

**现象**：`%TEMP%` 清完仍剩十几 MB，6~7 个文件提示占用。

**正确做法**：跳过即可，**绝不强制结束进程再删**——可能导致正在运行的程序崩溃。向用户说明"被占用的文件删不掉属正常"。

## 11. 脚本类工具的环境坑（Windows PowerShell 5.1）

编写或修改 `.ps1` 时：

- **文件必须带 UTF-8 BOM**。无 BOM 的中文脚本会被按 GBK 解析，中文变乱码并连带报出莫名其妙的语法错（如 `-f` 格式化报"意外的标记"）。修复：
  ```powershell
  $t=[System.IO.File]::ReadAllText($p,[Text.Encoding]::UTF8)
  [System.IO.File]::WriteAllText($p,$t,(New-Object Text.UTF8Encoding($true)))
  ```
- **不支持三元 `?:` 与 `if` 内联表达式**。`(if($a){1}else{2})` 会报"无法将 if 项识别为 cmdlet"。
- **`Get-ChildItem -Recurse` 会跟随 junction**，造成重复计数甚至死循环。改用 `DirectoryInfo.EnumerateFiles/EnumerateDirectories` + 手工栈，并跳过 `ReparsePoint`。
- **`2>&1 | Out-String` 会吞掉空行**，让输出看起来"Markdown 黏连"。验证格式应改 `> file` 重定向后按行检查。

## 12. 别用 COM 读回收站元数据

`New-Object -ComObject Shell.Application` 在受管环境会被安全策略直接拦截。若只需统计体积，直接遍历 `C:\$RECYCLE.BIN\<SID>` 的 `$R*`（内容）与 `$I*`（元数据），用 `$I` 文件的 `LastWriteTime` 作删除时间、按 `$R` 同名配对求和即可，无需读取其中路径。
