/* 安全员工作台 · 数据安全自检（2026-12-21，第一批 #1）
   用法：node smoke_store_safety.js [url]        默认 http://127.0.0.1:8124/index.html
   覆盖：A. 落盘状态可见：save() 同步失败返回 false；lastSave()/flush() 可查；
            配额提示失败 1 次、连续失败不刷屏、成功一次后复位、再失败会再提示。
         B. 多标签：storage 事件 / checkExternal() 发现更新的 rev → 整份接管 +
            回调通知 + 应用自动重载；旧 rev、损坏 JSON 被忽略；接管后 rev 继续递增；
            写入前发现本地已有更高 rev 时提示「以本次保存为准」。
         C. 启用 IndexedDB 外置时：save() 返回 Promise<boolean>；排队写照常成功；
            外置/写盘失败时 Promise 解析为 false（不再立刻返回 true），rev 不推进。 */
const { JSDOM, requestInterceptor } = require('jsdom');
const { indexedDB: fakeIDB, IDBKeyRange } = require('fake-indexeddb');
const skipPrint = requestInterceptor(r => {
  if (String(r.url).indexOf('print-only.css') >= 0) {
    return new Response('', { headers: { 'Content-Type': 'text/css' } });
  }
});
const wait = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  PASS ' + n + (x != null ? '  -> ' + x : '')); }
  else { fail++; console.log('  FAIL ' + n + (x != null ? '  -> ' + x : '')); }
};

const URL_ = process.argv[2] || 'http://127.0.0.1:8124/index.html';

async function boot(withIDB) {
  const dom = await JSDOM.fromURL(URL_, {
    runScripts: 'dangerously', resources: { interceptors: [skipPrint] }, pretendToBeVisual: true,
    beforeParse(win) {
      win.matchMedia = q => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      win.fetch = (u, o) => globalThis.fetch(u, o);
      win.Headers = globalThis.Headers; win.Request = globalThis.Request;
      win.Response = globalThis.Response; win.AbortController = globalThis.AbortController;
      if (withIDB) { win.indexedDB = fakeIDB; win.IDBKeyRange = IDBKeyRange; }
    },
  });
  const win = dom.window;
  win.console.warn = function () {};   // 本套件会主动模拟写入失败，静音预期的告警堆栈
  for (let i = 0; i < 150 && !(win.SD && win.SD.app && win.SD.app.state.summary); i++) await wait(120);
  win.SD.auth.set('safety_officer');
  return { win, SD: win.SD };
}

(async () => {
  /* ================= A. 保存状态可见 + 配额提示可复位 ================= */
  console.log('== A. 保存状态可见 + 配额提示可复位 ==');
  const A = await boot(false);
  const win = A.win, SD = A.SD;
  const key = SD.CONFIG.storageKey;

  ok('store 暴露 flush/lastSave/rev/checkExternal/onExternalChange',
    ['flush', 'lastSave', 'rev', 'checkExternal', 'onExternalChange'].every(f => typeof SD.store[f] === 'function'));
  ok('空白启动 rev() = 0', SD.store.rev() === 0, SD.store.rev());
  ok('未写过时 lastSave().ok === null', SD.store.lastSave().ok === null, String(SD.store.lastSave().ok));

  const r1 = SD.store.save();
  ok('未启用外置仓库时 save() 同步返回 true', r1 === true, String(r1));
  const raw1 = JSON.parse(win.localStorage.getItem(key));
  ok('快照带 rev 且为 1', raw1.rev === 1, raw1.rev);
  ok('lastSave().ok === true 且 rev = 1', SD.store.lastSave().ok === true && SD.store.lastSave().rev === 1);
  const fl = await SD.store.flush();
  ok('flush() 返回上次落盘结果', fl.ok === true && fl.rev === 1);

  const toasts = [];
  const origToast = SD.utils.toast;
  SD.utils.toast = function (msg, type) { toasts.push({ msg: String(msg), type: type }); };
  const quotaToasts = () => toasts.filter(t => t.msg.indexOf('本地存储已满') >= 0).length;

  const proto = win.Storage.prototype;
  const origSet = proto.setItem;
  let failMode = true;
  proto.setItem = function (k, v) {
    if (failMode && k === key) {
      const e = new win.Error('QuotaExceededError');
      e.name = 'QuotaExceededError';
      throw e;
    }
    return origSet.call(this, k, v);
  };

  const r2 = SD.store.save();
  ok('同步写失败时 save() 返回 false（不再假装成功）', r2 === false, String(r2));
  const ls1 = SD.store.lastSave();
  ok('lastSave().ok === false 且带 error', ls1.ok === false && typeof ls1.error === 'string' && ls1.error.length > 0, ls1.error);
  ok('失败不推进 rev', SD.store.rev() === 1, SD.store.rev());
  ok('失败时 localStorage 保留上一份成功快照', JSON.parse(win.localStorage.getItem(key)).rev === 1);
  ok('配额失败提示 1 次', quotaToasts() === 1, quotaToasts());

  SD.store.save();
  ok('连续失败不刷屏（仍 1 次）', quotaToasts() === 1, quotaToasts());

  failMode = false;
  const r3 = SD.store.save();
  ok('恢复后保存成功、rev 升到 2', r3 === true && SD.store.rev() === 2, SD.store.rev());
  ok('成功一次后 lastSave().ok === true', SD.store.lastSave().ok === true);

  failMode = true;
  SD.store.save();
  ok('成功复位后再次失败会重新提示（共 2 次）', quotaToasts() === 2, quotaToasts());
  failMode = false;
  SD.store.save();
  proto.setItem = origSet;
  SD.utils.toast = origToast;

  /* ================= B. 多标签同步 ================= */
  console.log('== B. 多标签：storage 事件 / 轮询接管 + 版本戳 ==');
  const B = await boot(false);
  const win2 = B.win, SD2 = B.SD;
  const key2 = SD2.CONFIG.storageKey;
  ok('B 初始落盘成功', SD2.store.save() === true);
  const baseRev = SD2.store.rev();
  const notified = [];
  SD2.store.onExternalChange(function (info) { notified.push(info); });

  const readSnap = () => JSON.parse(win2.localStorage.getItem(key2));
  const writeSnap = s => win2.localStorage.setItem(key2, JSON.stringify(s));
  function fireStorage(newValue) {
    let ev;
    try {
      ev = new win2.StorageEvent('storage', { key: key2, oldValue: null, newValue: newValue });
    } catch (e) {
      ev = win2.document.createEvent('Event');
      ev.initEvent('storage', false, false);
      ev.key = key2;
      ev.newValue = newValue;
    }
    win2.dispatchEvent(ev);
  }
  function mkHazard(id, code) {
    const t = SD2.utils.today();
    return {
      id: id, code: code, title: '其他标签页新增', dept: '安全环保部', location: '一车间',
      desc: '多标签同步测试', severity: 'general', status: 'pending', owner: '测试',
      foundDate: t, dueDate: t, delayCount: 0, flow: []
    };
  }

  const snap1 = readSnap();
  snap1.rev = baseRev + 3;
  snap1.data.hazards = (snap1.data.hazards || []).concat([mkHazard('h-ext-1', 'FZYH-7777001')]);
  writeSnap(snap1);
  fireStorage(JSON.stringify(snap1));
  ok('storage 事件后接管外部快照（rev 跟上）', SD2.store.rev() === baseRev + 3, SD2.store.rev());
  ok('内存数据包含另一标签页新增记录', (SD2.store.data().hazards || []).some(h => h.id === 'h-ext-1'));
  ok('onExternalChange 收到通知', notified.length === 1 && notified[0].rev === baseRev + 3, JSON.stringify(notified));
  await wait(450);
  ok('本页应用已自动重载并拿到最新数据',
    !!(SD2.app.state.data && (SD2.app.state.data.hazards || []).some(h => h.id === 'h-ext-1')));

  fireStorage(JSON.stringify(snap1));
  ok('相同 rev 的事件被忽略', SD2.store.rev() === baseRev + 3 && notified.length === 1, notified.length);

  const goodRaw = win2.localStorage.getItem(key2);
  win2.localStorage.setItem(key2, '{broken');
  fireStorage('{broken');
  ok('损坏的外部快照不抛错也不改状态', SD2.store.rev() === baseRev + 3);
  win2.localStorage.setItem(key2, goodRaw);

  // 轮询兜底：没收到 storage 事件，但本地已有更新的快照
  const snap2 = readSnap();
  snap2.rev = snap2.rev + 2;
  snap2.data.hazards = (snap2.data.hazards || []).concat([mkHazard('h-poll-1', 'FZYH-7777002')]);
  writeSnap(snap2);
  const polled = SD2.store.checkExternal();
  ok('checkExternal() 发现更新的快照并接管', polled === true && SD2.store.rev() === baseRev + 5, SD2.store.rev());
  ok('接管后内存含轮询到的记录', (SD2.store.data().hazards || []).some(h => h.id === 'h-poll-1'));
  ok('轮询接管也触发通知', notified.length === 2 && notified[1].rev === baseRev + 5, notified.length);
  await wait(350);
  ok('轮询接管后应用同步到最新',
    !!(SD2.app.state.data && (SD2.app.state.data.hazards || []).some(h => h.id === 'h-poll-1')));
  ok('无更新时 checkExternal() 返回 false', SD2.store.checkExternal() === false);

  const revBeforeSave = SD2.store.rev();
  const rAfter = SD2.store.save();
  ok('接管后继续保存：rev 在最新值上继续 +1', rAfter === true && SD2.store.rev() === revBeforeSave + 1,
    revBeforeSave + ' -> ' + SD2.store.rev());

  // 写入时冲突提示：本地已存在比内存更高的 rev（例如漏收事件的另一个标签页刚写过）
  const conflictToasts = [];
  SD2.utils.toast = function (msg) { conflictToasts.push(String(msg)); };
  const snap3 = readSnap();
  const ahead = snap3.rev + 5;
  snap3.rev = ahead;
  writeSnap(snap3);
  const rConflict = SD2.store.save();
  ok('写入前发现本地 rev 更高：仍按较大 rev +1 落盘', rConflict === true && SD2.store.rev() === ahead + 1, SD2.store.rev());
  ok('冲突保存给出提示（不静默覆盖）',
    conflictToasts.some(m => m.indexOf('其他标签页有更新的改动') >= 0), conflictToasts.join(' | '));
  ok('落盘快照 rev 与内存一致', JSON.parse(win2.localStorage.getItem(key2)).rev === SD2.store.rev());

  /* ================= C. IndexedDB 外置路径：异步结果不再假装成功 ================= */
  console.log('== C. IndexedDB 外置路径：save() 返回 Promise + 失败可见 ==');
  const C = await boot(true);
  const win3 = C.win, SD3 = C.SD;
  const key3 = SD3.CONFIG.storageKey;
  ok('C 环境 IndexedDB 外置已启用', SD3.photoVault.enabled() === true);

  const revC0 = SD3.store.rev();
  const pOk = SD3.store.save();
  ok('启用外置时 save() 返回 Promise（不再立即返回 true）', !!(pOk && typeof pOk.then === 'function'));
  const rOk = await pOk;
  ok('排队写成功：Promise 解析为 true', rOk === true, String(rOk));
  ok('成功后 rev +1', SD3.store.rev() === revC0 + 1, revC0 + ' -> ' + SD3.store.rev());
  const lsC = SD3.store.lastSave();
  ok('lastSave().ok === true 且 rev 与内存一致', lsC.ok === true && lsC.rev === SD3.store.rev());

  const origExt = SD3.photoVault.externalize;
  const proto3 = win3.Storage.prototype;
  const origSet3 = proto3.setItem;
  const toasts3 = [];
  const origToast3 = SD3.utils.toast;
  SD3.utils.toast = function (msg) { toasts3.push(String(msg)); };
  SD3.photoVault.externalize = function () { return Promise.reject(new Error('模拟外置失败')); };
  let fail3 = true;
  proto3.setItem = function (k, v) {
    if (fail3 && k === key3) { throw new win3.Error('QuotaExceededError'); }
    return origSet3.call(this, k, v);
  };

  const revBeforeFail = SD3.store.rev();
  const pFail = SD3.store.save();
  ok('外置失败路径仍走排队写（返回 Promise）', !!(pFail && typeof pFail.then === 'function'));
  const rFail = await pFail;
  ok('排队写盘失败：Promise 解析为 false', rFail === false, String(rFail));
  const lsFail = SD3.store.lastSave();
  ok('lastSave().ok === false 且带 error', lsFail.ok === false && typeof lsFail.error === 'string' && lsFail.error.length > 0, lsFail.error);
  const flFail = await SD3.store.flush();
  ok('flush() 返回同一失败结果', flFail.ok === false);
  ok('失败不推进 rev', SD3.store.rev() === revBeforeFail, SD3.store.rev());
  ok('失败有配额提示', toasts3.some(m => m.indexOf('本地存储已满') >= 0), toasts3.join(' | '));
  ok('失败后本地仍是上一份成功快照',
    JSON.parse(win3.localStorage.getItem(key3)).rev === revBeforeFail);

  fail3 = false;
  SD3.photoVault.externalize = origExt;
  proto3.setItem = origSet3;
  SD3.utils.toast = origToast3;
  const rBack = await SD3.store.save();
  ok('恢复后排队保存成功', rBack === true && SD3.store.rev() === revBeforeFail + 1, SD3.store.rev());

  console.log('\n结果：通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
