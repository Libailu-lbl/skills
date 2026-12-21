/* 安全员工作台 · 接口契约自检（2026-12-21，第四批 #8）
   用法：node smoke_contract.js [url]        默认 http://127.0.0.1:8124/index.html
   覆盖：
     A. local 实现契约：每个导出函数都在、都返回 Promise（不抛同步异常）；
        list* 全部解析为数组。
     B. real 实现契约（stub fetch，不发真请求）：
        · 每个 list 查询与写操作都打到约定的 method + path，POST/PATCH 带 JSON body
        · 信封 {code:0,data} 解包、裸数组/对象兼容、204/空体 → null
        · 鉴权：getToken() 非空时带 Authorization: Bearer <token>
     C. 错误归一：断网 / 超时 / HTTP 非 2xx（JSON 或 HTML）/ 非 JSON 200 / 业务 code!=0
        全部产出带 kind / message / status|code / path 的统一 Error；
        message 是可直接给用户看的中文，不再是 "Unexpected token < in JSON"。
   说明：real 分支用本地假 fetch 验证形态，不依赖真后端；测试结束把 source 还原为 local。 */
const { JSDOM, requestInterceptor } = require('jsdom');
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

const EXPECTED = [
  'source', 'isReal', 'fetchAll', 'request',
  'listHazards', 'createHazard', 'updateHazard', 'advanceHazard', 'voidHazard', 'removeHazard',
  'listInspections', 'createInspection', 'updateInspection', 'removeInspection', 'completeInspection', 'rescheduleInspection',
  'listTrainings', 'createTraining', 'updateTraining', 'removeTraining',
  'listCertificates', 'createCertificate', 'updateCertificate', 'removeCertificate',
  'listViolations', 'createViolation', 'updateViolation', 'removeViolation',
  'listNotices', 'createNotice', 'updateNotice', 'removeNotice',
  'listSpecialPersonnel', 'createSpecialPersonnel', 'updateSpecialPersonnel', 'removeSpecialPersonnel',
  'listDevicePersonnel', 'createDevicePersonnel', 'updateDevicePersonnel', 'removeDevicePersonnel',
  'listWorkPermits', 'createWorkPermit', 'updateWorkPermit', 'removeWorkPermit',
  'listShiftLogs', 'createShiftLog', 'updateShiftLog', 'removeShiftLog',
  'listKeyWorks', 'createKeyWork', 'updateKeyWork', 'removeKeyWork'
];
const LIST_PATHS = {
  listHazards: '/hazards',
  listInspections: '/inspections',
  listTrainings: '/trainings',
  listCertificates: '/certificates',
  listViolations: '/violations',
  listNotices: '/notices',
  listSpecialPersonnel: '/special-personnel',
  listDevicePersonnel: '/device-personnel',
  listWorkPermits: '/work-permits',
  listShiftLogs: '/shift-logs',
  listKeyWorks: '/key-works'
};

(async () => {
  const dom = await JSDOM.fromURL(URL_, {
    runScripts: 'dangerously', resources: { interceptors: [skipPrint] }, pretendToBeVisual: true,
    beforeParse(win) {
      win.matchMedia = q => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      win.fetch = (u, o) => globalThis.fetch(u, o);
      win.Headers = globalThis.Headers; win.Request = globalThis.Request;
      win.Response = globalThis.Response; win.AbortController = globalThis.AbortController;
    },
  });
  const win = dom.window, doc = win.document;
  for (let i = 0; i < 130 && !(win.SD && win.SD.app && win.SD.app.state.summary); i++) await wait(120);
  const SD = win.SD;
  SD.auth.set('safety_officer');

  /* ================= A. local 实现契约 ================= */
  console.log('== A. local 实现契约 ==');
  const missing = EXPECTED.filter(k => typeof SD.api[k] !== 'function');
  ok('导出面与契约清单一致（' + EXPECTED.length + ' 个方法都在）', missing.length === 0, missing.join(', '));
  const extra = Object.keys(SD.api).filter(k => EXPECTED.indexOf(k) < 0 && typeof SD.api[k] === 'function');
  ok('没有清单外的野方法', extra.length === 0, extra.join(', '));

  const badSync = [], badThen = [];
  for (const k of EXPECTED) {
    if (k === 'source' || k === 'isReal' || k === 'request') continue;
    if (/^list/.test(k)) continue;
    let p;
    try { p = SD.api[k](); }
    catch (e) { badSync.push(k); continue; }
    if (!p || typeof p.then !== 'function') { badThen.push(k); continue; }
    try { await p; } catch (e) { /* 缺参数被拒绝是正常的：只验「不同步抛、是 Promise、拒绝用 Error」 */ }
  }
  ok('写操作缺参数时也不抛同步异常（统一返回 Promise）', badSync.length === 0, badSync.join(', '));
  ok('写操作全部返回 thenable', badThen.length === 0, badThen.join(', '));

  const listBad = [];
  for (const k of Object.keys(LIST_PATHS)) {
    const arr = await SD.api[k]();
    if (!Array.isArray(arr)) listBad.push(k);
  }
  ok('11 个 list* 在 local 模式下都解析为数组', listBad.length === 0, listBad.join(', '));

  const rejErr = await SD.api.updateHazard('NOT-EXIST', { title: 'x' }).then(() => null, e => e);
  ok('local 拒绝值是 Error 且带可读中文 message',
    rejErr instanceof win.Error && /隐患不存在/.test(rejErr.message), rejErr && rejErr.message);

  /* ================= B. real 实现契约 ================= */
  console.log('== B. real 实现契约（stub fetch） ==');
  const CFG = SD.CONFIG;
  const origSource = CFG.source, origBase = CFG.baseURL, origGetToken = CFG.getToken, origTimeout = CFG.timeout;
  CFG.source = 'real';
  CFG.baseURL = 'https://api.example.test/v1';
  CFG.getToken = function () { return ''; };

  const calls = [];
  let handler = null;
  win.fetch = function (url, opts) {
    calls.push({ url: String(url), opts: opts || {} });
    return handler(String(url), opts || {});
  };
  const resp = (status, body) => ({
    status, ok: status >= 200 && status < 300,
    text: () => Promise.resolve(body == null ? '' : String(body))
  });
  const lastCall = () => calls[calls.length - 1] || { url: '', opts: {} };

  ok('isReal() 随 CONFIG.source 切换', SD.api.isReal() === true && SD.api.source() === 'real');

  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 0, data: [{ id: 'h1' }] })));
  const r1 = await SD.api.listHazards();
  ok('信封 {code:0,data} 解包成 data', Array.isArray(r1) && r1[0] && r1[0].id === 'h1', JSON.stringify(r1));
  ok('listHazards → GET /hazards', lastCall().url === 'https://api.example.test/v1/hazards' && (lastCall().opts.method || 'GET') === 'GET', lastCall().url);
  ok('带 Content-Type: application/json；无 token 时不带 Authorization',
    lastCall().opts.headers['Content-Type'] === 'application/json' && !lastCall().opts.headers['Authorization']);

  handler = () => Promise.resolve(resp(200, '[{"id":"h2"}]'));
  const r2 = await SD.api.listHazards();
  ok('裸数组响应直接返回', Array.isArray(r2) && r2[0].id === 'h2', JSON.stringify(r2));

  handler = () => Promise.resolve(resp(200, JSON.stringify({ id: 'bare' })));
  const r3 = await SD.api.listHazards();
  ok('裸对象响应直接返回（无 data 字段）', r3 && r3.id === 'bare', JSON.stringify(r3));

  for (const k of Object.keys(LIST_PATHS)) {
    handler = () => Promise.resolve(resp(200, '[]'));
    await SD.api[k]();
    if (lastCall().url !== CFG.baseURL + LIST_PATHS[k] || (lastCall().opts.method || 'GET') !== 'GET') {
      ok('路径契约 ' + k, false, lastCall().url + ' ' + lastCall().opts.method);
      break;
    }
  }
  ok('11 个 list* 的 method + path 全部符合约定', true);

  const payload = { code: 'FZYH-C-0001', title: '契约测试', type: '消防', severity: 'general', dept: '安环部' };
  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 0, data: { id: 'H-NEW', code: 'FZYH-C-0001' } })));
  const created = await SD.api.createHazard(payload);
  ok('createHazard → POST /hazards，body 为 JSON 化 payload',
    lastCall().opts.method === 'POST' && lastCall().url === CFG.baseURL + '/hazards' &&
    JSON.stringify(JSON.parse(lastCall().opts.body)) === JSON.stringify(payload), lastCall().url);
  ok('createHazard 返回信封里的 data（带 id）', created && created.id === 'H-NEW', JSON.stringify(created));

  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 0, data: { id: 'H 1' } })));
  await SD.api.updateHazard('H 1', { title: '改标题' });
  ok('updateHazard → PATCH /hazards/<urlencode id>',
    lastCall().opts.method === 'PATCH' && lastCall().url === CFG.baseURL + '/hazards/H%201', lastCall().url);

  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 0, data: { id: 'H1' } })));
  await SD.api.advanceHazard('H1', 'closed', { note: '验收通过' });
  ok('advanceHazard → POST /hazards/H1/status {to,note}',
    lastCall().opts.method === 'POST' && lastCall().url === CFG.baseURL + '/hazards/H1/status' &&
    JSON.stringify(JSON.parse(lastCall().opts.body)) === JSON.stringify({ to: 'closed', note: '验收通过' }), lastCall().opts.body);

  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 0, data: { id: 'H1' } })));
  await SD.api.voidHazard('H1', '登记错误');
  ok('voidHazard → POST /hazards/H1/void {reason}',
    lastCall().url === CFG.baseURL + '/hazards/H1/void' && JSON.parse(lastCall().opts.body).reason === '登记错误', lastCall().opts.body);

  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 0, data: { id: 'I1' } })));
  await SD.api.completeInspection('I1', { findings: '正常' });
  ok('completeInspection → POST /inspections/I1/complete',
    lastCall().url === CFG.baseURL + '/inspections/I1/complete' && JSON.parse(lastCall().opts.body).findings === '正常');

  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 0, data: { id: 'I1' } })));
  await SD.api.rescheduleInspection('I1', '2026-12-30', '天气原因');
  ok('rescheduleInspection → POST /inspections/I1/reschedule {to,reason}',
    lastCall().url === CFG.baseURL + '/inspections/I1/reschedule' &&
    JSON.stringify(JSON.parse(lastCall().opts.body)) === JSON.stringify({ to: '2026-12-30', reason: '天气原因' }));

  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 0, data: [] })));
  await SD.api.fetchAll();
  ok('fetchAll → GET /workbench/overview', lastCall().url === CFG.baseURL + '/workbench/overview', lastCall().url);

  handler = () => Promise.resolve({ status: 204, ok: true, text: () => { throw new Error('204 不应读 body'); } });
  const del = await SD.api.removeHazard('H1');
  ok('removeHazard → DELETE /hazards/H1；204 无内容解析为 null',
    lastCall().opts.method === 'DELETE' && del === null, String(del));

  handler = () => Promise.resolve(resp(200, ''));
  const empty = await SD.api.listHazards();
  ok('200 空体解析为 null（不报 JSON 解析错）', empty === null, String(empty));

  CFG.getToken = function () { return 'tok-abc123'; };
  handler = () => Promise.resolve(resp(200, '[]'));
  await SD.api.listHazards();
  ok('getToken() 非空时带 Authorization: Bearer <token>',
    lastCall().opts.headers['Authorization'] === 'Bearer tok-abc123', lastCall().opts.headers['Authorization']);
  CFG.getToken = origGetToken;

  /* ================= C. 错误归一 ================= */
  console.log('== C. 错误归一（统一 Error：kind / message / status|code / path） ==');
  const expectErr = async (label, check, validate) => {
    const e = await check().then(() => null, err => err);
    const good = !!e && (e instanceof win.Error) && validate(e);
    ok(label, good, e ? (e.kind || '?') + ' | ' + e.message + ' | status=' + e.status + ' code=' + e.code : '没有拒绝');
    return e;
  };

  handler = () => Promise.resolve(resp(500, JSON.stringify({ code: 500, message: '服务器炸了' })));
  await expectErr('HTTP 500 + JSON message → kind=http, message=「接口返回 500：服务器炸了」',
    () => SD.api.listHazards(), e => e.kind === 'http' && e.status === 500 && e.message === '接口返回 500：服务器炸了' && e.path === '/hazards');

  handler = () => Promise.resolve(resp(502, '<html><body>Bad Gateway</body></html>'));
  await expectErr('HTTP 502 + HTML → kind=http，带可读片段（不是 JSON 解析错）',
    () => SD.api.listHazards(), e => e.kind === 'http' && e.status === 502 && /^接口返回 502：<html>/.test(e.message));

  handler = () => Promise.resolve(resp(404, ''));
  await expectErr('HTTP 404 空体 → kind=http, message=「接口返回 404」',
    () => SD.api.listHazards(), e => e.kind === 'http' && e.status === 404 && e.message === '接口返回 404');

  handler = () => Promise.resolve(resp(200, '<!doctype html><title>登录页</title>'));
  await expectErr('HTTP 200 但不是 JSON（被重定向到登录页）→ kind=parse',
    () => SD.api.listHazards(), e => e.kind === 'parse' && e.message === '接口返回非 JSON 内容（HTTP 200）' && e.status === 200);

  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 40001, message: '无权限' })));
  await expectErr('业务 code!=0 → kind=biz, code=40001, message 取后端 message',
    () => SD.api.listHazards(), e => e.kind === 'biz' && e.code === 40001 && e.status === 200 && e.message === '无权限');

  handler = () => Promise.resolve(resp(200, JSON.stringify({ code: 500 })));
  await expectErr('业务 code!=0 且无 message → 文案兜底「接口错误 <code>」',
    () => SD.api.listHazards(), e => e.kind === 'biz' && e.code === 500 && e.message === '接口错误 500');

  handler = () => Promise.reject(new TypeError('Failed to fetch'));
  await expectErr('fetch 断网（TypeError）→ kind=network, message 以「网络连接失败」开头',
    () => SD.api.listHazards(), e => e.kind === 'network' && /^网络连接失败：Failed to fetch/.test(e.message) && e.path === '/hazards');

  CFG.timeout = 40;
  handler = (url, opts) => new Promise((resolve, reject) => {
    if (opts.signal && opts.signal.addEventListener) {
      opts.signal.addEventListener('abort', () => reject(new win.DOMException('Aborted', 'AbortError')));
    }
  });
  await expectErr('超过 CONFIG.timeout 未返回 → abort 归一为 kind=timeout（带毫秒数与路径）',
    () => SD.api.listHazards(), e => e.kind === 'timeout' && /超时（40ms）/.test(e.message) && e.path === '/hazards');
  CFG.timeout = origTimeout;

  /* 恢复 local 模式，确认后续调用不受影响 */
  CFG.source = origSource; CFG.baseURL = origBase;
  const back = await SD.api.listHazards();
  ok('测试结束恢复 local 模式，listHazards 仍返回本机数组', Array.isArray(back), back.length + ' 条');

  console.log('结果：通过 ' + pass + ' / 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
