# ETBoost · Windows 游戏加速器

> ETBoost 是一款 Windows 平台游戏加速器：选择游戏、一键加速，按游戏进程分流。默认使用外星仔加速通道（内核驱动 + 订阅节点），内置 sing-box（Cloudflare WARP 免费通道）作为备用通道。

## 主要功能

- **游戏库与本机扫描** — 自动扫描本机已安装游戏（Steam 注册表与 `libraryfolders.vdf`），无需手工添加；也可从 Steam 账号同步游戏库
- **Steam 绑定** — 支持 Steam OpenID 登录绑定，或填写 Steam Web API Key 绑定账号并同步游戏库；同时可读取本机 Steam 登录信息识别当前账号
- **线路测速与选路** — 支持手动测速选择线路，默认自动测试全部可用线路并选用延迟最低的一条
- **自动拉起游戏** — 加速建立后可自动启动所选游戏
- **实时状态** — 显示当前线路、连接状态、本次加速时长、今日时长与流量统计
- **网络诊断** — 对目标服务器探测延迟、丢包与抖动并给出诊断结论
- **一键环境修复** — 自动检查并修复管理员权限、驱动文件与服务、设备通道、VC++ 运行库、分流规则、加速凭证、残留进程、DNS 与 ARP 缓存
- **内存释放** — 回收闲置进程的工作集物理内存，并显示释放量与系统内存使用率
- **悬浮窗** — 桌面悬浮窗实时展示加速状态
- **运行日志** — 内置日志查看与清空，便于排查连接问题
- **托盘常驻** — 关闭窗口时最小化到托盘，加速不中断；托盘提供显示/退出入口
- **开机自启** — 可设为随系统静默启动
- **双加速通道** — 默认外星仔通道（内核驱动 + Redirector + 订阅节点，按进程分流）；备用内置 sing-box（WARP 免费通道或自定义节点）。在「设置 → 加速通道」切换，切换前需先停止加速

## 安装与卸载

### 安装

1. 从 [Releases](https://github.com/YuanMuyun/ETBoost/releases/latest) 下载最新安装包并运行（当前为 `ETBoost-Setup-1.0.1.exe`；NSIS 安装包，默认安装到 `C:\Program Files\ETBoost`，可选安装目录，创建桌面与开始菜单快捷方式）
2. 安装过程需要管理员权限，按提示确认 UAC
3. 首次启动会自动进行环境自检并补齐驱动、凭证与分流规则；也可在设置页点「一键修复环境」
4. 选择游戏 → 选择线路（或保持自动选最优）→ 点「立即加速」

### 卸载

通过 Windows「设置 → 应用 → 已安装的应用」卸载 ETBoost，或使用开始菜单中的卸载入口，或运行安装目录下的 `Uninstall ETBoost.exe`。卸载程序会移除安装目录中的程序文件与用户数据（`%APPDATA%\ETBoost`）。

内核驱动文件 `C:\Windows\System32\wxrjsqxyz.sys`、名为 `wxrjsqxyz` 的驱动服务以及两条 `EtaAccNet` 防火墙规则不会随卸载移除。如需彻底清除，以管理员身份运行：

```powershell
sc.exe stop wxrjsqxyz
sc.exe delete wxrjsqxyz
Remove-Item -Force C:\Windows\System32\wxrjsqxyz.sys
netsh advfirewall firewall delete rule name=EtaAccNet
```

## 系统要求

- Windows 10 / 11 x64
- 管理员权限（安装、驱动服务加载与系统级分流规则需要）
- `ETBoost.exe` 未做代码签名，部分安全软件可能拦截或提示，请在安全软件中将安装目录与 `ETBoost.exe` 加入信任

## 目录结构

```
etboost/
├── server.mjs              # 本地 API 服务（127.0.0.1:17800）
├── lib/                    # 核心模块 *.mjs（引擎、环境修复、配置、Steam、扫描等）
├── app/
│   ├── main.js             # Electron 主进程（托盘 / 自启 / 提权）
│   ├── preload.js          # 预加载桥
│   ├── renderer/           # 界面（原生 HTML/CSS/JS）
│   └── build-prepack.cjs   # 安装包打包脚本
├── runtime/
│   ├── etalien/            # 外星仔通道运行时（Redirector 组件、驱动与线路数据）
│   ├── acl_final.txt       # 分流规则（进程 / 域名 / 端口）
│   └── etengine.ps1        # 引擎宿主脚本
├── bin/                    # sing-box 备用内核
├── data/games.json         # 游戏进程与域名清单
└── dist/                   # 构建输出（安装包）
```

## 开发构建

依赖 Node.js 18+ 与 npm：

```bash
cd E:\etboost\app
npm install
# 准备未打包的应用目录 E:\etboost\dist\win-unpacked
npx electron-builder --win --dir
# 生成安装包 E:\etboost\dist\ETBoost-Setup-<version>.exe（版本号取自 app/package.json）
node build-prepack.cjs
```

`build-prepack.cjs` 以 `E:\etboost\dist\win-unpacked` 为预打包目录、以 `E:\etboost\app` 为项目目录调用 electron-builder 生成 NSIS 安装包。

## 已知限制

- 仅支持 Windows x64
- 首次加速引擎冷启动约需 5~15 秒

## 许可

MIT License，见 [LICENSE](LICENSE)。第三方组件（sing-box，GPLv3）见 [THIRD_PARTY.md](THIRD_PARTY.md)。
