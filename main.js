// navro. dokumentacja – okno aplikacji (Electron)
const { app, BrowserWindow, dialog, shell, Menu, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execSync } = require('child_process');

// kod komputera do licencji: nazwa komputera (wielkie litery, bez myślników i spacji)
function machineCode() {
  return String(process.env.COMPUTERNAME || os.hostname() || 'KOMPUTER').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'KOMPUTER';
}

app.setName('navro. dokumentacja');
if (process.platform === 'win32') app.setAppUserModelId('eu.navro.dokumentacja');

let win = null;
const pending = [];
const fileArg = argv => argv.slice(1).find(a => /\.(navrodok|ndok|navrokor)$/i.test(a) && fs.existsSync(a));
{ const a0 = fileArg(process.argv); if (a0) pending.push(a0); }

// pliki otwierane dwuklikiem: strona sama je pobiera (ipc), gdy jest gotowa – działa też dla dużych projektów z obrazami
function openFile(p) {
  if (!p) return;
  pending.push(p);
  if (win && !win.webContents.isLoading()) win.webContents.send('open-files');
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
}
ipcMain.handle('take-open-files', () => pending.splice(0).map(p => {
  try { return { path: p, name: path.basename(p), text: fs.readFileSync(p, 'utf8') }; }
  catch (e) { return { path: p, name: path.basename(p), error: true }; }
}));

// ---- wtyczka SketchUp: instalacja/aktualizacja przy uruchomieniu (także dla wersji przenośnej i SketchUpa zainstalowanego później) ----
function pluginSource() { const a = path.join(process.resourcesPath || '', 'sketchup'), b = path.join(__dirname, 'wtyczka-sketchup'); return fs.existsSync(path.join(a, 'navro_dokumentacja.rb')) ? a : b; }
const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };
const rbVersion = f => { try { const m = fs.readFileSync(f, 'utf8').match(/VERSION\s*=\s*'([^']+)'/); return m ? m[1] : null; } catch (e) { return null; } };
function syncSketchupPlugin() {
  try {
    const src = pluginSource(), ver = rbVersion(path.join(src, 'navro_dokumentacja', 'main.rb')); if (!ver) return [];
    const root = path.join(app.getPath('appData'), 'SketchUp'); if (!fs.existsSync(root)) return [];
    const done = [];
    for (const d of fs.readdirSync(root)) {
      if (!/^SketchUp \d{4}$/.test(d)) continue;
      const base = path.join(root, d, 'SketchUp'); if (!fs.existsSync(base)) continue;
      const plug = path.join(base, 'Plugins');
      const have = rbVersion(path.join(plug, 'navro_dokumentacja', 'main.rb'));
      if (have && cmpVer(have, ver) >= 0) continue; // nie cofaj nowszej wtyczki
      fs.mkdirSync(plug, { recursive: true });
      fs.copyFileSync(path.join(src, 'navro_dokumentacja.rb'), path.join(plug, 'navro_dokumentacja.rb'));
      fs.cpSync(path.join(src, 'navro_dokumentacja'), path.join(plug, 'navro_dokumentacja'), { recursive: true, force: true });
      done.push(d);
    }
    return done;
  } catch (e) { return []; }
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (e, argv) => { openFile(fileArg(argv)); if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 1600, height: 950, minWidth: 1100, minHeight: 700,
      title: 'navro. dokumentacja', backgroundColor: '#141414',
      icon: path.join(__dirname, 'build', 'icon.png'),
      autoHideMenuBar: true, show: false,
      webPreferences: { contextIsolation: true, spellcheck: false, preload: path.join(__dirname, 'preload.js') }
    });
    win.once('ready-to-show', () => { win.maximize(); win.show(); });
    win.loadFile(path.join(__dirname, 'app', 'index.html'));
    win.webContents.on('did-finish-load', () => {
      const inst = syncSketchupPlugin();
      if (inst.length) win.webContents.executeJavaScript(`setTimeout(()=>toast(${JSON.stringify('Wtyczka SketchUp zainstalowana/zaktualizowana: ' + inst.join(', ') + ' – uruchom ponownie SketchUpa')},3000)`).catch(() => {}); });

    // zamykanie: program pokazuje własne okno „Niezapisane zmiany” (Zapisz / Nie zapisuj / Anuluj)
    let allowClose = false;
    win.on('close', e => { if (allowClose) return; e.preventDefault(); win.webContents.send('close-request'); });
    ipcMain.on('close-ok', () => { allowClose = true; win.close(); });
    // gdyby strona przestała odpowiadać – zamknięcie i tak możliwe (autozapis zostaje do odzyskania)
    win.webContents.on('unresponsive', () => { allowClose = true; });
    // linki zewnętrzne w domyślnej przeglądarce
    win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: url.startsWith('about:blank') ? 'allow' : 'deny' }; });
    // zapisywanie plików (eksport, projekt) – zawsze z oknem „Zapisz jako”
    win.webContents.session.on('will-download', (e, item) => {
      item.setSaveDialogOptions({ title: 'Zapisz', defaultPath: path.join(app.getPath('documents'), item.getFilename()) });
    });
  });
  app.on('window-all-closed', () => app.quit());
  ipcMain.handle('machine-code', () => machineCode());

  // ---- zapis projektu: kopia zapasowa poprzedniej wersji obok dokumentu ----
  ipcMain.handle('save-project', async (e, { data, path: p, name }) => {
    if (!p) {
      const r = await dialog.showSaveDialog(win, { title: 'Zapisz projekt', defaultPath: path.join(app.getPath('documents'), name || 'projekt.navrodok'),
        filters: [{ name: 'Projekt navro. dokumentacja', extensions: ['navrodok'] }] });
      if (r.canceled || !r.filePath) return null;
      p = r.filePath;
    }
    let backup = null;
    if (fs.existsSync(p)) {
      backup = p.replace(/\.navrodok$/i, '') + ' – kopia zapasowa.navrodok';
      try { await fs.promises.copyFile(p, backup); } catch (err) { backup = null; }
    }
    const tmp = p + '.zapis';
    await fs.promises.writeFile(tmp, data, 'utf8'); await fs.promises.rename(tmp, p); // zapis przez plik tymczasowy – przerwany zapis nie psuje dokumentu
    return { path: p, backup: backup ? path.basename(backup) : null };
  });
  // ---- autozapis (na wypadek awarii) w folderze danych programu ----
  const autoFile = () => path.join(app.getPath('userData'), 'autozapis.json');
  ipcMain.handle('autosave', (e, rec) => { const t = autoFile() + '.tmp'; fs.writeFileSync(t, rec, 'utf8'); fs.renameSync(t, autoFile()); return true; });
  // autozapis w tle (asynchronicznie, bez blokowania okna): metadane + dane projektu w osobnych plikach
  const autoMeta = () => autoFile() + '.meta', autoData = () => autoFile() + '.data';
  let autoChain = Promise.resolve();
  ipcMain.handle('autosave2', (e, meta, data) => (autoChain = autoChain.then(async () => {
    const fp = fs.promises;
    await fp.writeFile(autoData() + '.tmp', data, 'utf8'); await fp.rename(autoData() + '.tmp', autoData());
    await fp.writeFile(autoMeta(), JSON.stringify(meta), 'utf8');
    try { await fp.unlink(autoFile()); } catch (err) {}
    return true;
  }).catch(() => false)));
  ipcMain.handle('read-autosave', () => {
    try { const meta = JSON.parse(fs.readFileSync(autoMeta(), 'utf8')); meta.data = fs.readFileSync(autoData(), 'utf8'); return meta; } catch (err) {}
    try { return fs.readFileSync(autoFile(), 'utf8'); } catch (err) { return null; }
  });
  ipcMain.handle('clear-autosave', () => (autoChain = autoChain.then(() => { for (const f of [autoFile(), autoMeta(), autoData()]) { try { fs.unlinkSync(f); } catch (err) {} } return true; })));
}
