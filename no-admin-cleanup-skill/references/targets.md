# 清理目标清单

按 A/B/C 三级。路径用环境变量表示，避免写死用户名。

## A 级 · 零风险，确认后可清

删除后由程序自动重建，或属于已完成的升级残留。

| 目标 | 路径 | 体积特征 | 判别依据 | 删除后 |
| --- | --- | --- | --- | --- |
| 用户临时文件 | `%TEMP%`、`%LOCALAPPDATA%\Temp` | 数十 MB ~ 数 GB、文件数多 | 目录本身即临时区 | 无影响；被占用文件跳过 |
| 浏览器缓存 | `%LOCALAPPDATA%\<厂商>\<浏览器>\User Data\Default\Cache`、`Code Cache`、`GPUCache` | 数百 MB | 目录名为 Cache 家族 | 首次加载变慢，登录态/书签/密码不受影响 |
| 缩略图缓存 | `%LOCALAPPDATA%\Microsoft\Windows\Explorer\thumbcache_*.db` | 10~100 MB | 固定文件名模式 | 需停 explorer 才能删，重启重建 |
| 崩溃转储 | `%LOCALAPPDATA%\CrashDumps` | 数十 MB | 目录本身即转储区 | 无影响 |
| 应用更新包残留 | `%LOCALAPPDATA%\<app>-updater`、`...\Application\mini_installer.exe` | 数百 MB，常为本机最大单文件 | 文件名为 installer/mini_installer | 无影响；有待装更新会重下载 |
| **旧版本程序目录** | `%LOCALAPPDATA%\<厂商>\<产品>\<版本号>` | 可达数 GB | **目录名版本号 ≠ 注册表 DisplayVersion** | 释放最多，但必须核对版本，见下 |
| 聊天软件升级补丁 | `%APPDATA%\Tencent\xwechat\update` | 约 1 GB | 内含 `patch\<版本>\*.bin`、`*.dll` | 无影响 |
| 聊天软件内置浏览器缓存 | `%APPDATA%\Tencent\xwechat\radium` | 约 1 GB | 目录名 radium（Chromium 内核缓存） | 视频号/公众号首开变慢 |
| 应用日志 | `%APPDATA%\<app>\log` | 数十 ~ 数百 MB | 目录名 log/logs | 无影响 |
| 回收站 | `C:\$RECYCLE.BIN` | 不定 | — | **不可逆**，需单独确认 |

### 旧版本程序目录的判别（最易出错的一条）

同一产品存在多个版本号目录时，只有一个是在用的：

```powershell
# 1. 查注册表里已安装的版本
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -like '<产品名>*' } | Select-Object DisplayName, DisplayVersion
# 2. 查正在运行的进程实际用的是哪个版本（最可靠的证据）
Get-Process -Name <进程名> -ErrorAction SilentlyContinue | Select-Object Name, Path -Unique
# 3. 对比目录最后写入时间
Get-ChildItem '<产品>\*' -Directory | Select-Object Name, LastWriteTime
```

三条证据必须一致指向"旧版本"，才能判定为残留。仅凭"目录看起来旧"就删，风险极高。

## B 级 · 需逐项确认

删除会丢失用户数据或应用状态，必须逐项问清"丢了会不会要重做"。

| 目标 | 路径 | 风险 |
| --- | --- | --- |
| 下载文件夹 | `%USERPROFILE%\Downloads` | 个人文件，应逐项判断而非整体清空 |
| 办公软件备份与云缓存 | `%APPDATA%\kingsoft`、`%APPDATA%\Microsoft\Office` | 可能含文档自动备份，清前先开"备份中心"确认 |
| IM 数据目录 | `%APPDATA%\<IM>\`、`%LOCALAPPDATA%\<IM>_<版本>` | 可能含群文件与聊天附件 |
| 聊天软件插件缓存 | `%APPDATA%\Tencent\xwechat\xplugin` | 首次打开对应小程序需重新下载 |
| 应用 User Data | `%LOCALAPPDATA%\<app>\User Data` | 含登录态与本地索引，清后需重登、重建索引 |
| 撤销/历史类索引 | 各类 `<app>\history`、`file-tree-manifests`、`changes-detail` | 删除会导致**较早**的操作无法撤销 |

## C 级 · 禁止触碰

| 目标 | 路径 | 原因 |
| --- | --- | --- |
| 组件存储 | `C:\Windows\WinSxS` | 需 DISM 提权清理；手删致系统更新失败、功能异常 |
| 系统核心 | `C:\Windows\System32`、`SysWOW64` | 删任一文件可能致系统无法启动 |
| 更新服务 | `C:\Windows\servicing` | 更新机制组件 |
| 安装器缓存 | `C:\Windows\Installer` | 删后软件无法正常卸载/修复 |
| 程序安装目录 | `C:\Program Files*`、`%LOCALAPPDATA%\Programs`、`...\Application` | 只能走卸载程序 |
| 程序本体（当前版本） | 版本号与 `DisplayVersion` 一致者 | 删除即程序报废 |
| 聊天记录 | `%USERPROFILE%\Documents\<app>_files` | 真实数据；只能用应用内"存储空间管理" |
| 系统保留文件 | `pagefile.sys`、`hiberfil.sys`、`swapfile.sys` | 由系统管理，需通过系统设置调整 |
| 企业管控组件 | `C:\Program Files\Asiainfo Security`、`C:\UniAccessAgentDownloadData`、`...\Symantec`、`...\CrowdStrike` | 公司终端安全，触碰触发合规告警 |

## 内置工具的能力边界

| 工具 | 非管理员可用 | 边界 |
| --- | --- | --- |
| 存储感知（设置→系统→存储） | ✅ 完全可用 | 用户级配置，可设每周自动清理 |
| `cleanmgr` 磁盘清理 | ⚠️ 部分可用 | **"清理系统文件"按钮会触发 UAC → 不可用**。故 Windows 更新清理、旧版 Windows 安装、驱动包等大头均无法触及 |
| 清理建议（设置→存储） | ✅ 可用 | 与 cleanmgr 用户级部分等效 |
| 设置→应用→已安装的应用 | ✅ 用户级可卸 | 机器级程序卸载会要求提权 |
| `winget list` / `winget uninstall` | ✅ | 可核验版本、卸载用户级程序 |

**必须向用户讲清**：`C:\Windows` 通常占总用量的 40% 以上（主体是 WinSxS），在无管理员权限下完全没有清理途径。这是权限决定的硬边界，不是方法问题。若用户需要数量级的空间，唯一正解是请 IT 提权清更新缓存，或迁移数据到其他磁盘。
