ETBoost 游戏加速器 · 使用说明

一、简介
ETBoost 是一款 Windows 游戏加速器：选择游戏，一键加速，按游戏进程分流。默认使用外星仔加速通道（内核驱动 + 订阅节点），内置 sing-box（Cloudflare WARP 免费通道）作为备用通道。

二、安装
1. 运行最新安装包（当前 ETBoost-Setup-1.0.1.exe，下载见 GitHub Releases 页；NSIS 安装程序，默认安装到 C:\Program Files\ETBoost，需要管理员权限）。
2. 首次启动会自动做环境自检并补齐驱动、凭证与分流规则；也可在设置页点「一键修复环境」。
3. 在游戏库选择游戏，测速选线或保持自动选最优，点「立即加速」。

三、主要功能
- 游戏库与本机扫描：自动列出本机已安装游戏。
- Steam 绑定：支持 Steam OpenID 登录绑定，或填写 Steam Web API Key 绑定并同步游戏库。
- 线路测速：手动测速选择线路，或自动选择延迟最低的线路。
- 自动拉起游戏：加速成功后自动启动所选游戏（可在设置中关闭）。
- 实时状态：显示当前线路、连接状态、加速时长与今日时长。
- 网络诊断：探测延迟、丢包与抖动。
- 一键环境修复：检查并修复驱动、引擎、账号与网络环境。
- 内存释放：回收闲置进程占用，显示释放量。
- 悬浮窗：桌面显示加速状态。
- 运行日志：查看与清空日志，便于排查问题。
- 托盘与自启：关闭窗口最小化到托盘，可设置开机自启。

四、设置
- 加速通道：默认外星仔通道，内置引擎为备用；切换前先停止加速。
- 开机自动启动、关闭窗口时隐藏到托盘。
- 加速成功后自动启动游戏。

五、系统要求
- Windows 10 / 11 x64，管理员权限。
- ETBoost.exe 未签名，如安全软件拦截，请将安装目录与 ETBoost.exe 加入信任。

六、卸载
在 Windows「设置 → 应用 → 已安装的应用」或开始菜单卸载入口卸载，也可运行安装目录下的 Uninstall ETBoost.exe。卸载程序会移除安装目录中的程序文件与用户数据（%APPDATA%\ETBoost）。内核驱动 C:\Windows\System32\wxrjsqxyz.sys、wxrjsqxyz 驱动服务和 EtaAccNet 防火墙规则不随卸载移除；彻底清除可在管理员 PowerShell 执行：sc.exe stop wxrjsqxyz；sc.exe delete wxrjsqxyz；Remove-Item -Force C:\Windows\System32\wxrjsqxyz.sys；netsh advfirewall firewall delete rule name=EtaAccNet

七、开发构建
在 E:\etboost\app 下：npm install；npx electron-builder --win --dir；node build-prepack.cjs。生成 E:\etboost\dist\ETBoost-Setup-<version>.exe（版本号取自 app/package.json）。
