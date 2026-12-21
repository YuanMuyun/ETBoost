'use strict';
// Re-package the already-assembled dist/win-unpacked into an NSIS installer.
const path = require('path');
const builder = require('electron-builder');
const PROJECT = path.resolve(__dirname);
const ROOT = path.resolve(__dirname, '..');
const PREPACKED = path.join(ROOT, 'dist', 'win-unpacked');
(async () => {
  const targets = builder.Platform.WINDOWS.createTarget(['nsis'], builder.Arch.x64);
  const r = await builder.build({
    targets,
    config: {
      appId: 'com.etboost.accelerator',
      productName: 'ETBoost',
      directories: { output: path.join(ROOT, 'dist'), buildResources: path.join(PROJECT, 'build') },
      files: ['main.js', 'preload.js', 'preload-float.js', 'renderer/**/*'],
      extraResources: [
        { from: '../server.mjs', to: 'server.mjs' },
        { from: '../lib', to: 'lib' },
        { from: '../bin', to: 'bin' },
        { from: '../runtime', to: 'runtime', filter: ['**/*', '!etalien/logs/**', '!etalien/**/*.WebView2/**', '!etalien/**/EBWebView/**', '!mitm/**'] },
        { from: '../data/games.json', to: 'data/games.json' },
        { from: '../icon.png', to: 'icon.png' },
        { from: '../LICENSE', to: 'LICENSE' },
      ],
      asar: false,
      compression: 'maximum',
      win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: path.join(PROJECT, 'build', 'icon.ico'), requestedExecutionLevel: 'requireAdministrator' },
      nsis: {
        oneClick: false, perMachine: true, allowElevation: true,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true, createStartMenuShortcut: true,
        shortcutName: 'ETBoost 加速器',
        installerIcon: path.join(PROJECT, 'build', 'icon.ico'),
        uninstallerIcon: path.join(PROJECT, 'build', 'icon.ico'),
        installerHeaderIcon: path.join(PROJECT, 'build', 'icon.ico'),
        runAfterFinish: true, deleteAppDataOnUninstall: true,
        artifactName: 'ETBoost-Setup-${version}.exe',
      },
    },
    prepackaged: PREPACKED,
    projectDir: PROJECT,
    publish: 'never',
  });
  console.log(JSON.stringify(r));
})().catch(e => { console.error(e); process.exit(1); });