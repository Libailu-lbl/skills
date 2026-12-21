/* 安全员工作台 · 真实浏览器（无头 Chrome / Edge）IndexedDB 与多标签自检（2026-12-21，第四批 #10）
   用法：node smoke_real_browser_idb.js [url]     默认 http://127.0.0.1:8124/index.html
   为什么单独一套：jsdom 没有真 IndexedDB（前面的 smoke_vault / smoke_store_safety 用的是
   fake-indexeddb 注入），也没有真多标签的 storage 事件；本套件直接拉起本机 Chrome/Edge
   无头实例，通过 DevTools 协议（CDP，零依赖，Node 22 自带 WebSocket）驱动：
     A. 环境：找到浏览器 / 页面正常启动（找不到浏览器则打印 SKIP，计 0 失败退出）
     B. 真实 IndexedDB：大图与文档附件外置进 sd_photo_vault；localStorage 里只剩 vault: 引用；
        刷新页面后从 IndexedDB 水合回完整 dataURL
     C. 配额失败可见：真实浏览器里让 setItem 抛 QuotaExceededError → save() 解析 false、
        lastSave().ok=false、弹「本地存储已满」toast；恢复后可正常保存
     D. 真实多标签：同一浏览器开两个标签，A 写数据 → B 通过 storage 事件接管并刷新
   环境变量：CHROME_PATH 可指定浏览器可执行文件。 */
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const URL_ = process.argv[2] || 'http://127.0.0.1:8124/index.html';
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  PASS ' + n + (x != null ? '  -> ' + x : '')); }
  else { fail++; console.log('  FAIL ' + n + (x != null ? '  -> ' + x : '')); }
};

function findBrowser() {
  const cands = [];
  if (process.env.CHROME_PATH) cands.push(process.env.CHROME_PATH);
  const pf = process.env['PROGRAMFILES'] || 'C:\\Program Files';
  const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const local = process.env['LOCALAPPDATA'] || '';
  if (process.platform === 'win32') {
    cands.push(path.join(pf, 'Google\\Chrome\\Application\\chrome.exe'));
    cands.push(path.join(pf86, 'Google\\Chrome\\Application\\chrome.exe'));
    cands.push(path.join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'));
    cands.push(path.join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'));
    if (local) cands.push(path.join(local, 'Google\\Chrome\\Application\\chrome.exe'));
  } else if (process.platform === 'darwin') {
    cands.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    cands.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
    cands.push('/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].forEach(b => {
      const r = spawnSync('which', [b], { encoding: 'utf8' });
      if (r.status === 0 && r.stdout.trim()) cands.push(r.stdout.trim());
    });
  }
  for (const c of cands) { try { if (c && fs.existsSync(c)) return c; } catch (e) {} }
  return '';
}

/* ---------------- 极简 CDP 客户端（单页 flatten session） ---------------- */
function connectCDP(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let seq = 0;
    const pending = new Map();
    ws.onopen = () => resolve({
      send(method, params, sessionId) {
        const id = ++seq;
        return new Promise((res, rej) => {
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params: params || {}, sessionId }));
        });
      },
      close() { try { ws.close(); } catch (e) {} }
    });
    ws.onerror = e => reject(new Error('CDP WebSocket 连接失败'));
    ws.onmessage = ev => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); }
      catch (e) { return; }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message + (msg.error.data ? '：' + msg.error.data : '')));
        else p.res(msg.result);
      }
    };
  });
}

async function launch(url, profileDir) {
  const exe = findBrowser();
  if (!exe) return null;
  const args = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--mute-audio',
    '--user-data-dir=' + profileDir, '--remote-debugging-port=0', 'about:blank'
  ];
  const proc = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待 DevTools 端口超时：' + buf.slice(0, 200))), 30000);
    const onData = d => {
      buf += d.toString();
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    };
    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.on('exit', c => { clearTimeout(timer); reject(new Error('浏览器提前退出，code=' + c + ' ' + buf.slice(0, 200))); });
  });
  const cdp = await connectCDP(wsUrl);
  return { exe, proc, cdp };
}

async function newTab(cdp, url) {
  const t = await cdp.send('Target.createTarget', { url });
  const a = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  const sid = a.sessionId;
  await cdp.send('Page.enable', {}, sid);
  await cdp.send('Runtime.enable', {}, sid);
  async function ev(expression) {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sid);
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('页面脚本异常：' + ((d.exception && d.exception.description) || d.text));
    }
    return r.result ? r.result.value : undefined;
  }
  return { sid, ev, targetId: t.targetId };
}

async function waitBoot(tab, ms) {
  const end = Date.now() + (ms || 25000);
  while (Date.now() < end) {
    try {
      if (await tab.ev('!!(window.SD && SD.app && SD.app.state && SD.app.state.summary)')) return true;
    } catch (e) {}
    await wait(150);
  }
  return false;
}

(async () => {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-real-browser-'));
  let br = null;
  try {
    console.log('== A. 环境 ==');
    try {
      br = await launch(URL_, profileDir);
    } catch (e) {
      br = null;
      console.log('  SKIP 启动无头浏览器失败：' + e.message);
    }
    if (!br) {
      if (!findBrowser()) console.log('  SKIP 未找到 Chrome / Edge（可设 CHROME_PATH）；本套件计 0 失败');
      else console.log('  SKIP 无法驱动本机浏览器；本套件计 0 失败（jsdom 套件仍覆盖逻辑层）');
      console.log('结果：通过 0 / 失败 0');
      process.exit(0);
    }
    const cdp = br.cdp;
    console.log('  PASS 已找到浏览器 -> ' + br.exe);
    ok('DevTools 协议已连通', !!cdp);

    const A = await newTab(cdp, URL_);
    const booted = await waitBoot(A);
    ok('页面在真实浏览器里正常启动（SD.app.state.summary 就绪）', booted);
    if (!booted) throw new Error('页面启动失败，终止');
    ok('真实浏览器支持 IndexedDB', await A.ev('typeof indexedDB !== "undefined"'));
    ok('photoVault 在真实浏览器里启用（enabled() === true）', await A.ev('SD.photoVault.enabled() === true'));

    /* ================= B. 真实 IndexedDB 外置 / 水合 ================= */
    console.log('== B. 真实 IndexedDB：外置 → localStorage 只剩引用 → 刷新后水合 ==');
    const bigRes = await A.ev(`(async function () {
      var big = 'data:image/png;base64,' + new Array(40001).join('A');
      var today = SD.utils.today();
      SD.auth.set('safety_officer');
      var hz = await SD.api.createHazard({
        code: 'FZYH-B4-0001', title: '真实浏览器IDB', type: '消防', severity: 'general',
        dept: '安全环保部', owner: '测试', location: 'A区', foundDate: today, dueDate: today,
        photos: [big]
      });
      await SD.store.flush();
      var raw = localStorage.getItem(SD.CONFIG.storageKey) || '';
      var dbs = (await indexedDB.databases()).map(function (d) { return d.name; });
      var dbVal = await new Promise(function (resolve) {
        var req = indexedDB.open('sd_photo_vault');
        req.onerror = function () { resolve(''); };
        req.onsuccess = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains('photos')) { resolve(''); return; }
          var tx = db.transaction('photos', 'readonly');
          var all = tx.objectStore('photos').getAll();
          all.onsuccess = function () { resolve(all.result && all.result.length ? all.result[0] : ''); };
          all.onerror = function () { resolve(''); };
        };
      });
      return {
        id: hz.id, bigLen: big.length, rawLen: raw.length,
        rawHasRef: raw.indexOf('vault:') >= 0, rawHasBase: raw.indexOf('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA') >= 0,
        dbNames: dbs.join(','), idbMatches: dbVal === big, refShown: (raw.match(/vault:[^"]{0,20}/) || [''])[0]
      };
    })()`);
    ok('大图已写入隐患台账', !!bigRes.id, bigRes.id);
    ok('localStorage 快照只剩 vault: 引用（不含 base64 本体）', bigRes.rawHasRef && !bigRes.rawHasBase, bigRes.refShown);
    ok('localStorage 体积远小于原图（4 万字符）', bigRes.rawLen < bigRes.bigLen / 2, bigRes.rawLen + ' < ' + bigRes.bigLen);
    ok('真实 IndexedDB 里存在 sd_photo_vault 数据库', bigRes.dbNames.indexOf('sd_photo_vault') >= 0, bigRes.dbNames);
    ok('IndexedDB photos 仓里的值与原始 dataURL 完全一致', bigRes.idbMatches === true);

    /* 刷新页面 → 启动时从 IndexedDB 水合 */
    await cdp.send('Page.reload', {}, A.sid);
    const reBooted = await waitBoot(A);
    ok('刷新后页面重新就绪', reBooted);
    const hyd = await A.ev(`(function () {
      /* 刷新后 window.__BIG 已不在，按同样规则重建期望值 */
      var expect = 'data:image/png;base64,' + new Array(40001).join('A');
      var h = (SD.store.data().hazards || []).filter(function (x) { return x.code === 'FZYH-B4-0001'; })[0];
      return !!(h && h.photos && h.photos[0] === expect);
    })()`);
    ok('刷新后从真实 IndexedDB 水合回完整 dataURL', hyd === true);

    /* 文档附件前缀（vault:doc:）走真实 IDB */
    const docRes = await A.ev(`(async function () {
      var doc = 'data:application/pdf;base64,' + new Array(40001).join('B');
      var slim = await SD.photoVault.externalize({ f: doc });
      var back = await SD.photoVault.hydrate(slim);
      return { ref: slim.f, isDocRef: String(slim.f).indexOf('vault:doc:') === 0, backOK: back.f === doc };
    })()`);
    ok('文档附件外置引用带 vault:doc: 前缀', docRes.isDocRef === true, String(docRes.ref).slice(0, 24));
    ok('文档附件从真实 IndexedDB 水合还原一致', docRes.backOK === true);

    /* ================= C. 配额失败可见 ================= */
    console.log('== C. 配额失败可见（真实浏览器） ==');
    const quotaRes = await A.ev(`(async function () {
      var orig = Storage.prototype.setItem;
      var out = {};
      try {
        Storage.prototype.setItem = function () { throw new DOMException('quota', 'QuotaExceededError'); };
        var r = await SD.store.save();
        await SD.store.flush();
        out.saveFalse = (r === false);
        out.lastOk = SD.store.lastSave().ok;
        out.toast = (document.getElementById('toastRoot').textContent || '').indexOf('本地存储已满') >= 0;
      } finally {
        Storage.prototype.setItem = orig;
      }
      var r2 = await SD.store.save();
      await SD.store.flush();
      out.afterOk = (r2 === true);
      out.lastOkAfter = SD.store.lastSave().ok;
      return out;
    })()`);
    ok('setItem 抛 QuotaExceededError 时 save() 解析为 false（不再假成功）', quotaRes.saveFalse === true);
    ok('lastSave().ok === false', quotaRes.lastOk === false, String(quotaRes.lastOk));
    ok('界面上弹出「本地存储已满」提示', quotaRes.toast === true);
    ok('恢复后再次保存成功（lastSave().ok === true）', quotaRes.afterOk === true && quotaRes.lastOkAfter === true);

    /* ================= D. 真实多标签 storage 事件 ================= */
    console.log('== D. 真实多标签：A 写 → B 通过 storage 事件接管 ==');
    const B = await newTab(cdp, URL_);
    const bootedB = await waitBoot(B);
    ok('第二个标签页（同一浏览器、同源）启动就绪', bootedB);
    ok('两个标签页共用同一份 localStorage 快照', await B.ev(`(function () {
      var raw = localStorage.getItem(SD.CONFIG.storageKey) || '';
      return raw.indexOf('FZYH-B4-0001') >= 0;
    })()`) === true);

    const revBefore = await B.ev('SD.store.rev()');
    const writeA = await A.ev(`(async function () {
      var today = SD.utils.today();
      var hz = await SD.api.createHazard({
        code: 'FZYH-B4-0002', title: '多标签同步测试', type: '消防', severity: 'general',
        dept: '安全环保部', owner: '测试', location: 'B区', foundDate: today, dueDate: today
      });
      await SD.store.flush();
      return { id: hz.id, rev: SD.store.rev() };
    })()`);
    let synced = false, revB = 0;
    for (let i = 0; i < 40; i++) {
      await wait(200);
      revB = await B.ev('SD.store.rev()');
      if (revB >= writeA.rev) { synced = true; break; }
    }
    ok('B 的 rev 跟上 A 写入后的版本（storage 事件驱动接管）', synced, 'A rev=' + writeA.rev + ' / B rev=' + revB + '（之前 ' + revBefore + '）');
    ok('B 的数据里出现 A 新建的隐患', await B.ev(`(function () {
      return (SD.store.data().hazards || []).some(function (h) { return h.code === 'FZYH-B4-0002'; });
    })()`) === true);
    ok('B 的界面自动重载（状态数据与 store 同步）', await B.ev(`(function () {
      return !!(SD.app.state.data && (SD.app.state.data.hazards || []).some(function (h) { return h.code === 'FZYH-B4-0002'; }));
    })()`) === true);

  } catch (e) {
    fail++;
    console.log('  FAIL 未预期异常：' + (e && e.message ? e.message : e));
  } finally {
    try { if (br && br.proc) br.proc.kill(); } catch (e) {}
    try { if (br && br.cdp) br.cdp.close(); } catch (e) {}
    await wait(300);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (e) {}
  }
  console.log('结果：通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
