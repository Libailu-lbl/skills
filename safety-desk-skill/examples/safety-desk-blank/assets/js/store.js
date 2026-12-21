/* =========================================================
   store.js — 本地持久化层（localStorage）
   职责单一：读写本机快照，不做任何业务计算，不碰 DOM。
   本版本不带示例数据：首次打开即为空白状态，之后所有写操作
   （登记隐患、推进状态、标记完成…）都落到这里，刷新页面不丢。
   「清空数据」= 丢弃本机改动，恢复到这个空白初始状态。
   ========================================================= */
window.SD = window.SD || {};

SD.store = (function () {
  var KEY = SD.CONFIG.storageKey;
  var U = SD.utils;

  /* ★ 2026-11-06：数据集合的「唯一清单」
     以前 load() 和 importJSON() 各写一份白名单，加新台账时容易只改一处：
     2026-11-05 排查跨机迁移方案时发现 importJSON 漏了 devicePersonnel /
     shiftLogs，用「导出备份 → 导入恢复」搬数据会静默丢掉特种设备人员台账
     和交接班记录。现在两处共用这一份，新增集合只改这里。
     同时导出 SD.store.DATA_KEYS，供迁移脚本做两机数据对数。 */
  var DATA_KEYS = [
    'hazards', 'inspections', 'trainings', 'certificates', 'notices', 'violations',
    'trend', 'deptTrend', 'specialPersonnel', 'devicePersonnel', 'workPermits', 'shiftLogs',
    'keyWorks'      // 安全重要工作看板（★ 2026-11-10）
  ];

  /* 内存态：{ data, thresholds, source, rev, dirty } */
  var mem = null;

  /** 默认内存态（首次打开 / 清空时使用空白数据） */
  function defaults() {
    return {
      rev: 0,                // 快照版本戳（★ 2026-12-21：多标签同步用，每次落盘 +1）
      version: 1,
      source: 'local',
      thresholds: {
        soonDays: SD.CONFIG.thresholds.soonDays,
        certWarnDays: SD.CONFIG.thresholds.certWarnDays,
        certNoticeDays: SD.CONFIG.thresholds.certNoticeDays
      },
      data: SD.initial.build(),
      dirty: false,          // 是否已有本地改动（用于「清空数据」提示）
      savedAt: null,
      settings: {
        appName: '安全员工作台',     // 左上角工作台名称（可自定义）
        appSub: 'EHS 日常办公台',    // 左上角副标题（可自定义）
        appIcon: 'shield'            // 左上角图标（内置图标名，或 dataURL 自定义图片）
      }
    };
  }

  /** 读取工作台外观设置（缺字段时回退默认，保证向后兼容） */
  function getSettings() {
    var d = defaults().settings;
    var cur = get().settings || {};
    return {
      appName: (typeof cur.appName === 'string' && cur.appName.trim()) ? cur.appName : d.appName,
      appSub: (typeof cur.appSub === 'string') ? cur.appSub : d.appSub,
      appIcon: (typeof cur.appIcon === 'string' && cur.appIcon) ? cur.appIcon : d.appIcon
    };
  }

  /** 写入工作台外观设置并落盘 */
  function setSettings(s) {
    var cur = getSettings();
    get().settings = {
      appName: (s && typeof s.appName === 'string' && s.appName.trim()) ? s.appName.trim() : cur.appName,
      appSub: (s && typeof s.appSub === 'string') ? s.appSub : cur.appSub,
      appIcon: (s && typeof s.appIcon === 'string' && s.appIcon) ? s.appIcon : cur.appIcon
    };
    save();
    return get().settings;
  }

  /** 只读 localStorage 原始 JSON；不存在或损坏返回 null（不动内存态） */
  function readRaw() {
    try {
      var s = localStorage.getItem(KEY);
      return s ? JSON.parse(s) : null;
    } catch (e) {
      console.warn('[store] 读取本地数据失败，将使用空白初始状态', e);
      return null;
    }
  }

  /** 把读到的原始快照补齐成内存态（旧备份缺字段只补空，不补假数据） */
  function normalize(raw) {
    var m;
    if (raw && raw.data && Array.isArray(raw.data.hazards)) {
      m = raw;
      m.rev = (typeof m.rev === 'number' && isFinite(m.rev)) ? m.rev : 0;
      // 补齐可能缺失的字段，保证向后兼容（旧备份缺字段时补空，不补假数据）
      m.thresholds = Object.assign({}, defaults().thresholds, m.thresholds || {});
      // 老快照缺哪一类就补空数组（含 2026-10-25 交接班、2026-11-04 考核单）
      DATA_KEYS.forEach(function (k) {
        if (!Array.isArray(m.data[k])) m.data[k] = [];
      });
      // 老快照里的培训可能没有 photos 字段，补齐成空数组
      (m.data.trainings || []).forEach(function (t) { if (!Array.isArray(t.photos)) t.photos = []; });
      m.settings = Object.assign({}, defaults().settings, m.settings || {});
    } else {
      m = defaults();
    }
    return m;
  }

  /** 初始化：优先读本机快照，读不到就用空白初始状态 */
  function load() {
    mem = normalize(readRaw());
    return mem;
  }

  /** 取内存数据（尚未加载过则先 load） */
  function get() { return mem || load(); }

  /** 同步配置阈值到 CONFIG（计算层统一从 CONFIG 读） */
  function syncConfig() {
    var t = get().thresholds || {};
    SD.CONFIG.thresholds.soonDays = t.soonDays != null ? t.soonDays : 3;
    SD.CONFIG.thresholds.certWarnDays = t.certWarnDays != null ? t.certWarnDays : 30;
    SD.CONFIG.thresholds.certNoticeDays = t.certNoticeDays != null ? t.certNoticeDays : 90;
    SD.CONFIG.source = get().source || 'local';
  }

  /* ---------------- 落盘状态 / 多标签同步（★ 2026-12-21） ----------------
     以前的问题：
       · 启用 IndexedDB 外置时 save() 立刻返回 true，真正写 localStorage
         失败只弹一次 toast，且 quotaWarned 永不复位 → 用户以为存住了；
       · 多标签各自读写内存里的旧快照，互不知情 → 旧标签保存时静默覆盖新数据。
     现在：
       · 每份快照带单调递增 rev；写入前对比本地已有 rev，取较大者 +1；
       · 监听 storage 事件 + 切回页面的 checkExternal()，发现更新的 rev 就整份接管；
       · 落盘结果可查（lastSave() / flush()），成功一次即复位失败提示。 */
  var saveQueue = Promise.resolve();   // 串行写，避免连续保存时旧快照覆盖新快照
  var quotaWarned = false;
  var conflictWarned = false;
  var saveState = { ok: null, error: null, rev: null, at: null };
  var externalCbs = [];
  var adoptChain = Promise.resolve();

  /** 组装落盘快照：rev 放第一字段，readStoredRev() 正则只读头部即可 */
  function snapshot(m, data, rev, savedAt) {
    return {
      rev: rev,
      version: m.version || 1,
      source: m.source || 'local',
      thresholds: m.thresholds,
      data: data,
      dirty: !!m.dirty,
      savedAt: savedAt || m.savedAt || null,
      settings: m.settings
    };
  }

  /** 读本地已有快照的 rev（没有 rev 字段的老快照按 0 算） */
  function readStoredRev() {
    try {
      var s = localStorage.getItem(KEY);
      if (!s) return 0;
      var g = /^\{"rev":(\d+)/.exec(s);
      return g ? Number(g[1]) : 0;
    } catch (e) { return 0; }
  }

  /** 真正落到 localStorage（失败提示一次，成功一次后复位，下次失败会再提示） */
  function writeLocal(snap) {
    try {
      localStorage.setItem(KEY, JSON.stringify(snap));
      quotaWarned = false;
      saveState = { ok: true, error: null, rev: snap.rev, at: new Date().toISOString() };
      return true;
    } catch (e) {
      console.warn('[store] 本地存储写入失败', e);
      saveState = { ok: false, error: (e && e.message) || '写入失败', rev: null, at: new Date().toISOString() };
      if (!quotaWarned) {
        quotaWarned = true;
        if (U && U.toast) {
          U.toast('本地存储已满：照片或附件太大存不下。可减少附件数量 / 降低照片张数，或把 config.js 的 photo.compress 设为 true 改用压缩', 'err');
        }
      }
      return false;
    }
  }

  /** 多标签写冲突提示：一次会话只弹一次，写成功后由调用方复位 conflictWarned */
  function warnConflict() {
    if (conflictWarned) return;
    conflictWarned = true;
    if (U && U.toast) {
      U.toast('检测到其他标签页有更新的改动，本次保存已以当前页面为准；其他标签页会自动同步', 'err');
    }
  }

  /**
   * 落盘
   * 照片不再压缩（2026-10-24 起保留原图），大图由 photoVault 外置到 IndexedDB，
   * JSON 里只留 `vault:<key>` 引用 —— localStorage 不会再被几张原图撑爆。
   * 不支持 IndexedDB 时退回整包写 localStorage（数据量小时与以前一致）。
   *
   * 返回值（★ 2026-12-21）：
   *   · 未启用外置仓库：boolean，同步写入是否成功；
   *   · 启用外置仓库：Promise<boolean>，排队写完才知道结果。
   *   需要结果再继续的调用方请 await 返回值或调用 flush()。
   */
  function save() {
    var m = get();
    var at = new Date().toISOString();
    m.savedAt = at;

    if (!(SD.photoVault && SD.photoVault.enabled())) {
      var stored = readStoredRev();
      var conflict = stored > (m.rev || 0);
      var rev = Math.max(m.rev || 0, stored) + 1;
      var ok = writeLocal(snapshot(m, m.data, rev, at));
      if (ok) {
        m.rev = rev;
        if (conflict) warnConflict(); else conflictWarned = false;
      }
      return ok;
    }

    // 捕获本次要落盘的数据对象；不延后到队列执行时再取，避免 reset() 后紧跟 load() 被换掉
    var owner = m, dataRef = m.data, atCaptured = at;
    var p = saveQueue.then(function () {
      var stored2 = readStoredRev();
      var conflict2 = stored2 > (owner.rev || 0);
      var rev2 = Math.max(owner.rev || 0, stored2) + 1;
      return SD.photoVault.externalize(dataRef).then(function (slim) {
        return slim;
      }, function () {
        return dataRef;
      }).then(function (data2) {
        var ok2 = writeLocal(snapshot(owner, data2, rev2, atCaptured));
        if (ok2) {
          owner.rev = rev2;
          if (conflict2) warnConflict(); else conflictWarned = false;
        }
        return ok2;
      });
    });
    saveQueue = p.then(function () {}, function () {});
    return p;
  }

  /** 等队列里的写全部落完，返回最终落盘状态副本（{ok,error,rev,at}） */
  function flush() {
    return saveQueue.then(function () { return Object.assign({}, saveState); });
  }

  /** 最近一次落盘结果（还没写过时 ok 为 null） */
  function lastSave() { return Object.assign({}, saveState); }

  /** 当前内存快照的 rev */
  function rev() { return get().rev || 0; }

  /* ---------------- 多标签：别处写了新快照就整份接管 ---------------- */
  function notifyExternal(revIn) {
    externalCbs.slice().forEach(function (fn) {
      try { fn({ rev: revIn }); } catch (e) { console.warn('[store] 外部更新回调异常', e); }
    });
  }

  /** 接管其他标签页写入的较新快照（★ 第一批 #1）：含启用外置仓库时的水合与外部更新回调 */
  function adoptExternal(raw) {
    var next = normalize(raw);
    mem = next;
    syncConfig();
    var target = next, revIn = target.rev;
    if (SD.photoVault && SD.photoVault.enabled()) {
      adoptChain = adoptChain.then(function () {
        return SD.photoVault.hydrate(target.data).then(function (full) {
          if (mem === target) target.data = full;
        }, function () {}).then(function () {
          if (mem === target) notifyExternal(revIn);
        });
      });
    } else {
      notifyExternal(revIn);
    }
    return true;
  }

  /** 主动检查 localStorage 是否有比内存更新的快照（storage 事件漏了/被节流时兜底） */
  function checkExternal() {
    var raw = readRaw();
    if (!raw || !raw.data) return false;
    var inRev = (typeof raw.rev === 'number' && isFinite(raw.rev)) ? raw.rev : 0;
    if (inRev <= (get().rev || 0)) return false;
    return adoptExternal(raw);
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('storage', function (e) {
      if (e && e.key === KEY) checkExternal();
    });
  }

  /** 注册「其他标签页更新了数据」回调，返回取消函数 */
  function onExternalChange(fn) {
    if (typeof fn !== 'function') return function () {};
    externalCbs.push(fn);
    return function () {
      var i = externalCbs.indexOf(fn);
      if (i >= 0) externalCbs.splice(i, 1);
    };
  }

  /**
   * 启动初始化（异步）：读本地快照 + 把 IndexedDB 里的大图水合回内存。
   * 之后 get / data 拿到的仍是完整 dataURL，视图代码无需改。
   */
  function init() {
    load();
    if (!(SD.photoVault && SD.photoVault.enabled())) return Promise.resolve(mem);
    return SD.photoVault.hydrate(mem.data).then(function (full) {
      mem.data = full;
      return mem;
    }, function () { return mem; });
  }

  /** 取整份业务数据（可变副本由调用方自行 clone） */
  function data() { return get().data; }

  /** 写整份业务数据，并标记本地已改动 */
  function setData(d) {
    get().data = d;
    get().dirty = true;
    save();
  }

  /** 清空数据：丢弃本机全部改动，恢复空白初始状态（保留阈值与外观设置） */
  function reset() {
    var th = get().thresholds, st = get().settings;
    mem = defaults();
    mem.thresholds = th;
    mem.settings = st;
    save();
    // 清仓库要排在保存之后：保存是异步外置，先清会被随后的写入又填回来
    if (SD.photoVault && SD.photoVault.clear) {
      saveQueue = saveQueue.then(function () { return SD.photoVault.clear(); });
    }
    return mem;
  }

  /** 写入数据来源标记并落盘（切换数据源时用） */
  function setSource(v) { get().source = v; save(); }
  /** 读取阈值配置（与 CONFIG.thresholds 同步后的最新值） */
  function getThresholds() { return get().thresholds; }
  /** 合并写入阈值配置，并同步到 CONFIG 后落盘 */
  function setThresholds(t) {
    get().thresholds = Object.assign({}, get().thresholds, t || {});
    syncConfig(); save();
  }

  /* ---------------- 导出 / 导入 ---------------- */
  function exportJSON() {
    var snap = get();
    return JSON.stringify({
      app: (snap.settings && snap.settings.appName) || '安全员工作台',
      version: snap.version || 1,
      exportedAt: new Date().toISOString(),
      thresholds: snap.thresholds,
      settings: snap.settings,
      data: snap.data
    }, null, 2);
  }

  /**
   * 导入恢复
   * 编号（2026-10-21 起手动必填）在导入时同样校验：
   *   · 七类单据逐条查「编号为空 / 同类型重复」，不静默补号
   *   · 有问题的记录在错误信息里点名（最多列 5 条），用户改备份文件后再导
   * @returns {{ok:boolean, msg:string}}
   */
  function importJSON(text) {
    var obj;
    try { obj = JSON.parse(text); }
    catch (e) { return { ok: false, msg: '不是合法的 JSON 文件' }; }

    var d = obj && obj.data ? obj.data : obj;
    if (!d || !Array.isArray(d.hazards)) {
      return { ok: false, msg: '文件里没有找到隐患数据，请确认是本工作台导出的备份' };
    }

    // 编号校验：空号 / 同类型重号一律拒入（数据层与表单层同一套口径）
    if (SD.code && SD.code.COLLECTIONS) {
      var bad = [];
      Object.keys(SD.code.COLLECTIONS).forEach(function (type) {
        var coll = SD.code.COLLECTIONS[type];
        var arr = Array.isArray(d[coll]) ? d[coll] : [];
        var seen = {};
        arr.forEach(function (x, i) {
          var c = String((x && x.code) == null ? '' : x.code).trim();
          var label = SD.code.label(type);
          if (!c) { bad.push('第 ' + (i + 1) + ' 条' + label + '为空'); return; }
          var key = c.toUpperCase();
          if (seen[key]) { bad.push(label + '「' + c + '」重复'); return; }
          seen[key] = true;
        });
      });
      if (bad.length) {
        return { ok: false, msg: '编号校验未通过（编号已改为手动填写，不可为空、不可重复）：' +
          bad.slice(0, 5).join('；') + (bad.length > 5 ? ' 等 ' + bad.length + ' 处' : '') };
      }
    }

    // ★ 按唯一清单逐类搬运：漏一类就等于迁移时丢一类台账（2026-11-06 修复）
    var next = { updatedAt: d.updatedAt || new Date().toISOString() };
    DATA_KEYS.forEach(function (k) {
      next[k] = Array.isArray(d[k]) ? d[k] : [];
    });
    get().data = next;
    if (obj.thresholds) get().thresholds = Object.assign({}, get().thresholds, obj.thresholds);
    if (obj.settings) get().settings = Object.assign({}, defaults().settings, obj.settings);
    get().dirty = true;
    syncConfig();
    save();
    return { ok: true, msg: '导入成功' };
  }

  return {
    DATA_KEYS: DATA_KEYS,
    init: init,
    load: load, get: get, save: save,
    data: data, setData: setData, reset: reset,
    setSource: setSource,
    getThresholds: getThresholds, setThresholds: setThresholds,
    getSettings: getSettings, setSettings: setSettings,
    syncConfig: syncConfig,
    flush: flush, lastSave: lastSave, rev: rev,
    checkExternal: checkExternal, onExternalChange: onExternalChange,
    exportJSON: exportJSON, importJSON: importJSON
  };
})();
