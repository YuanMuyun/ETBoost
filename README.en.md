# ETBoost · Game Accelerator for Windows

> ETBoost is a Windows game accelerator: pick a game, click once, and traffic is routed per game process. The default ET (Alien) channel uses a kernel driver with subscribed nodes; a built-in sing-box engine (Cloudflare WARP free channel) serves as the fallback.

## Features

- **Game library & local scan** — lists games installed on this PC (Steam registry and `libraryfolders.vdf`); game library can also be synced from a Steam account
- **Steam binding** — bind via Steam OpenID login, or enter a Steam Web API Key to bind and sync the library; the local Steam login is read to identify the current account
- **Line speed test & selection** — manual speed test with manual line choice, or automatic selection of the lowest-latency line
- **Auto-launch game** — optionally starts the selected game once acceleration is up
- **Live status** — current line, connection state, session time, today's play time and traffic stats
- **Network diagnostics** — latency, packet loss and jitter probing against the target server with a diagnosis
- **One-click environment repair** — checks and repairs admin rights, driver file and service, device channel, VC++ runtime, split rules, acceleration credentials, leftover processes, DNS/ARP cache
- **Memory release** — trims idle processes' working sets and reports reclaimed memory and system memory usage
- **Floating widget** — always-on-top desktop widget showing acceleration status
- **Run log** — built-in log viewer for troubleshooting
- **Tray resident** — closing the window minimizes to tray without dropping acceleration
- **Start with Windows** — optional silent autostart
- **Two channels** — default ET channel (kernel driver + Redirector + subscribed nodes, per-process split routing); built-in sing-box fallback (WARP free channel or custom nodes). Switch under Settings → Acceleration channel after stopping acceleration

## Install & Uninstall

**Install:** download the latest installer from [Releases](https://github.com/YuanMuyun/ETBoost/releases/latest) and run it (currently `ETBoost-Setup-1.0.1.exe`; NSIS; defaults to `C:\Program Files\ETBoost`, creates desktop and Start Menu shortcuts). The installer requires administrator rights (UAC). First launch runs the environment check and repairs driver, credentials and split rules automatically.

**Uninstall:** use Windows Settings → Apps → Installed apps, the Start Menu uninstall entry, or run `Uninstall ETBoost.exe` in the install directory. The uninstaller removes the program files and user data (`%APPDATA%\ETBoost`).

The kernel driver `C:\Windows\System32\wxrjsqxyz.sys`, its service `wxrjsqxyz`, and the two `EtaAccNet` firewall rules are left in place. To remove them as well, run in an elevated PowerShell:

```powershell
sc.exe stop wxrjsqxyz
sc.exe delete wxrjsqxyz
Remove-Item -Force C:\Windows\System32\wxrjsqxyz.sys
netsh advfirewall firewall delete rule name=EtaAccNet
```

## System Requirements

- Windows 10 / 11 x64
- Administrator rights (installation, driver service, system-level split rules)
- `ETBoost.exe` is not code-signed; if your security software flags it, add the install directory and `ETBoost.exe` to its trust list

## Directory Layout

```
etboost/
├── server.mjs              # local API service (127.0.0.1:17800)
├── lib/                    # core modules *.mjs (engine, repair, config, Steam, scanner)
├── app/
│   ├── main.js             # Electron main process (tray / autostart / elevation)
│   ├── preload.js          # preload bridge
│   ├── renderer/           # UI (plain HTML/CSS/JS)
│   └── build-prepack.cjs   # installer build script
├── runtime/
│   ├── etalien/            # ET channel runtime (Redirector component, driver, route data)
│   ├── acl_final.txt       # split rules (process / domain / port)
│   └── etengine.ps1        # engine host script
├── bin/                    # sing-box fallback core
├── data/games.json         # game processes and domains
└── dist/                   # build output (installer)
```

## Build from Source

Requires Node.js 18+ and npm:

```bash
cd E:\etboost\app
npm install
npx electron-builder --win --dir
node build-prepack.cjs
```

The first builder command prepares the unpacked app at `E:\etboost\dist\win-unpacked`; `build-prepack.cjs` then packages it into the NSIS installer `E:\etboost\dist\ETBoost-Setup-<version>.exe` (the version comes from `app/package.json`).

## Limitations

- Windows x64 only
- First acceleration cold start takes about 5–15 seconds

## License

MIT, see [LICENSE](LICENSE). Third-party components (sing-box, GPLv3) are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
