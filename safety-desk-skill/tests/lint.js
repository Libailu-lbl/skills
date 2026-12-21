/* 安全员工作台 · 静态检查（lint，第四批 #11，2026-12-21）
   ─────────────────────────────────────────────────────────
   为什么不用 ESLint / 打包链：整站是 file:// 可直接双击打开的原生 JS，
   为了 lint 引入 node_modules 与配置反而增加交付面。这里用零依赖 Node
   脚本固化几条「人肉 review 才会发现」的硬约束：

     A. 语法：assets/js 下每个脚本都能被 V8 编译（vm.Script，不执行）
     B. index.html：
        · 引用的 JS / CSS 文件都存在，且没有重复引用
        · assets/js 下没有「写了但没挂进页面」的孤儿脚本
        · 加载顺序符合依赖分层：config → utils → auth → store → code →
          dataSource → metrics → 组件 → 视图 → router → app（app 必须最后）
        · 路由表里的每个 id 都有对应的 SD.views.<id> 实现
     C. 规范：
        · 交付脚本里不出现 console.log / debugger
        · 操作人姓名只允许出现在 config.js（其余文件用 operatorName）
        · 静态内联 style 已收口：style=" 后必须是运行时拼接（' + 或 prop:' +）
          —— xlsxWriter / docxWriter 里的 style=" 是 OOXML 属性，不在此列
        · 核心数据模块（utils/store/dataSource/metrics/auth）的顶层函数
          正上方必须有注释（JSDoc 覆盖率 100%，防止「只有自己看得懂」）
     D. 唯一来源：视图里不得再出现月份解析 / 隐患状态机 / 作业票流转表的副本

   用法：
     node lint.js                      # 默认检查 ../safety-desk-blank
     node lint.js <工作台目录>          # 技能仓库里：node lint.js examples/safety-desk-blank
   退出码：0 全过 / 1 有失败项
   ───────────────────────────────────────────────────────── */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', 'safety-desk-blank'));

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name + (detail != null ? '  -> ' + detail : '')); }
  else { fail++; failures.push(name + (detail != null ? ' [' + detail + ']' : '')); console.log('  FAIL ' + name + (detail != null ? '  -> ' + detail : '')); }
}

function read(p) { return fs.readFileSync(p, 'utf8'); }
function rel(p) { return path.relative(ROOT, p).replace(/\\/g, '/'); }
function walk(dir, out) {
  out = out || [];
  fs.readdirSync(dir).forEach(function (n) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  });
  return out;
}

if (!fs.existsSync(ROOT)) {
  console.error('找不到工作台目录：' + ROOT);
  process.exit(1);
}

const JS_DIR = path.join(ROOT, 'assets', 'js');
const jsFiles = walk(JS_DIR).filter(function (p) { return /\.js$/.test(p); }).sort();
const html = read(path.join(ROOT, 'index.html'));

/* ================= A. 语法 ================= */
console.log('== A. 语法（vm.Script 编译，不执行） ==');
{
  const bad = [];
  jsFiles.forEach(function (p) {
    try { new vm.Script(read(p), { filename: rel(p) }); }
    catch (e) { bad.push(rel(p) + ': ' + e.message); }
  });
  ok('assets/js 全部 ' + jsFiles.length + ' 个脚本语法通过', bad.length === 0, bad.slice(0, 3).join(' | '));
}

/* ================= B. index.html 清单与顺序 ================= */
console.log('== B. index.html：文件清单 / 加载顺序 / 路由闭环 ==');
const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(function (m) { return m[1].replace(/^\.\//, ''); });
const links = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]*href="([^"]+)"/g)].map(function (m) { return m[1].replace(/^\.\//, ''); });
{
  const missing = scripts.concat(links).filter(function (f) { return !fs.existsSync(path.join(ROOT, f)); });
  ok('引用的 JS/CSS 文件全部存在', missing.length === 0, missing.join(', '));

  const dupJs = scripts.filter(function (f, i) { return scripts.indexOf(f) !== i; });
  ok('没有重复引用的脚本', dupJs.length === 0, dupJs.join(', '));

  const referenced = new Set(scripts);
  const orphans = jsFiles.map(function (p) { return 'assets/js/' + path.relative(JS_DIR, p).replace(/\\/g, '/'); })
    .filter(function (f) { return !referenced.has(f); });
  ok('assets/js 下没有未挂进页面的孤儿脚本', orphans.length === 0, orphans.join(', '));

  /* 分层顺序：每一层的首个文件必须排在上一层之后 */
  const idx = function (f) { return scripts.indexOf(f); };
  const layer = {
    config: idx('assets/js/config.js'),
    utils: idx('assets/js/utils.js'),
    auth: idx('assets/js/auth.js'),
    store: idx('assets/js/store.js'),
    code: idx('assets/js/code.js'),
    dataSource: idx('assets/js/dataSource.js'),
    metrics: idx('assets/js/metrics.js')
  };
  const cmp = [['config', 'utils'], ['utils', 'auth'], ['auth', 'store'], ['store', 'code'], ['code', 'dataSource'], ['dataSource', 'metrics']];
  const badOrder = cmp.filter(function (c) { return !(layer[c[0]] >= 0 && layer[c[1]] >= 0 && layer[c[0]] < layer[c[1]]); })
    .map(function (c) { return c[0] + '<' + c[1]; });
  ok('基础层顺序：config → utils → auth → store → code → dataSource → metrics', badOrder.length === 0, badOrder.join(', '));

  const firstComp = Math.min.apply(null, scripts.filter(function (f) { return /\/components\//.test(f); }).map(idx));
  const firstView = Math.min.apply(null, scripts.filter(function (f) { return /\/views\//.test(f); }).map(idx));
  const routerI = idx('assets/js/router.js'), appI = idx('assets/js/app.js');
  ok('metrics 先于所有视图加载（早期只含图标/仓库的组件可提前）', layer.metrics < firstView, layer.metrics + ' / ' + firstView);
  ok('组件先于视图加载', firstComp < firstView, firstComp + ' < ' + firstView);
  ok('router.js 与 app.js 在最后且 app.js 是最后一个脚本', routerI < appI && appI === scripts.length - 1, routerI + ' / ' + appI + ' / ' + (scripts.length - 1));
  ok('config.js 是第一个脚本', idx('assets/js/config.js') === 0, idx('assets/js/config.js'));

  /* 路由表 ↔ 视图注册 闭环 */
  const routerSrc = read(path.join(JS_DIR, 'router.js'));
  const routeIds = [...routerSrc.matchAll(/\{\s*id:\s*'([A-Za-z0-9_]+)'/g)].map(function (m) { return m[1]; });
  const viewIds = new Set();
  walk(path.join(JS_DIR, 'views')).concat([path.join(JS_DIR, 'components', 'keyBoard.js')]).forEach(function (p) {
    const s = read(p);
    [...s.matchAll(/SD\.views\.([A-Za-z0-9_]+)\s*=/g)].forEach(function (m) { viewIds.add(m[1]); });
  });
  const noView = routeIds.filter(function (id) { return !viewIds.has(id); });
  ok('路由表 ' + routeIds.length + ' 个 id 都有对应的 SD.views 实现', routeIds.length > 10 && noView.length === 0, noView.join(', '));
}

/* ================= C. 规范：日志 / 姓名 / 静态内联 style / JSDoc ================= */
console.log('== C. 规范：日志清理 / 姓名唯一来源 / 静态内联 style / JSDoc ==');
const srcOf = {};
jsFiles.forEach(function (p) { srcOf[rel(p)] = read(p); });
{
  const logs = [], dbg = [];
  Object.keys(srcOf).forEach(function (f) {
    if (/console\.log\(/.test(srcOf[f])) logs.push(f);
    if (/\bdebugger\b/.test(srcOf[f])) dbg.push(f);
  });
  ok('交付脚本无 console.log 残留', logs.length === 0, logs.join(', '));
  ok('交付脚本无 debugger 语句', dbg.length === 0, dbg.join(', '));

  /* 操作人姓名：取 config.js 里 operatorName 的值，其他脚本不应出现该字面量 */
  const cfg = srcOf['assets/js/config.js'] || '';
  const m = /operatorName\s*:\s*'([^']+)'/.exec(cfg);
  const opName = m ? m[1] : '';
  ok('config.js 能读到 operatorName', opName.length >= 2, opName);
  const leaks = Object.keys(srcOf).filter(function (f) { return f !== 'assets/js/config.js' && srcOf[f].indexOf(opName) >= 0; });
  ok('操作人姓名只出现在 config.js', leaks.length === 0, leaks.join(', '));
  const typo = Object.keys(srcOf).filter(function (f) { return srcOf[f].indexOf('\u674e\u4f2f\u9646') >= 0; });
  ok('全站无错字姓名「李伯陆」', typo.length === 0, typo.join(', '));

  /* 静态内联 style：style=" 之后必须是运行时拼接（' + 或 prop:' +） */
  const badStyle = [];
  const XML_FILES = { 'assets/js/components/xlsxWriter.js': 1, 'assets/js/components/docxWriter.js': 1 };
  Object.keys(srcOf).forEach(function (f) {
    if (XML_FILES[f]) return;
    const s = srcOf[f];
    let at = -1;
    while ((at = s.indexOf('style="', at + 1)) >= 0) {
      const rest = s.slice(at + 7);
      if (/^'\s*\+/.test(rest) || /^[-\w]+:'\s*\+/.test(rest)) continue;   // 动态值：合法
      badStyle.push(f + ' @' + (s.slice(0, at).split('\n').length) + ' ' + rest.slice(0, 34).replace(/\n/g, ' '));
    }
  });
  ok('JS 内没有写死的静态 style="..."（只允许运行时拼接）', badStyle.length === 0, badStyle.slice(0, 4).join(' | '));

  /* JSDoc：核心数据模块的顶层函数正上方必须有注释 */
  const CORE = ['assets/js/utils.js', 'assets/js/store.js', 'assets/js/metrics.js', 'assets/js/dataSource.js', 'assets/js/auth.js'];
  const missDoc = [];
  let funcCount = 0;
  CORE.forEach(function (f) {
    const lines = srcOf[f].split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!/^  function [A-Za-z0-9_]+\(/.test(lines[i]) && !/^  var [A-Za-z0-9_]+ = function/.test(lines[i])) continue;
      funcCount++;
      let j = i - 1;
      if (j >= 0 && lines[j].trim() === '') j--;
      const t = j >= 0 ? lines[j].trim() : '';
      if (!(t.endsWith('*/') || t.startsWith('//') || t.startsWith('/*'))) {
        missDoc.push(f.replace('assets/js/', '') + ':' + (i + 1) + ' ' + lines[i].trim().slice(0, 40));
      }
    }
  });
  ok('核心模块 ' + funcCount + ' 个顶层函数都有注释（JSDoc 覆盖 100%）', missDoc.length === 0, missDoc.slice(0, 5).join(' | '));
}

/* ================= D. 唯一来源：不得重新长出状态机/月份工具副本 ================= */
console.log('== D. 唯一来源：月份工具 / 状态机副本 ==');
{
  const viewFiles = Object.keys(srcOf).filter(function (f) { return /^assets\/js\/views\//.test(f); });
  /* 视图里可以留一行转发用的薄别名（function monthOf(x){ return MB.monthOf(x); }），
     但不允许再出现「取前 7 位 + 正则校验」或跨年加减的实现代码（那是 yearBar.js 的活） */
  const dupMonth = viewFiles.filter(function (f) {
    const s = srcOf[f];
    return /slice\(0,\s*7\)/.test(s) && /function monthOf\(/.test(s) ||
      /Math\.floor\(\(mo - 1\) \/ 12\)/.test(s) ||
      /\/\^\(\\d\{4\}\)-\(\\d\{2\}\)\$\//.test(s);
  });
  ok('视图里不再自带月份解析/加减实现（统一 SD.comp.monthNav）', dupMonth.length === 0, dupMonth.join(', '));
  const dupState = [];
  Object.keys(srcOf).forEach(function (f) {
    const s = srcOf[f];
    if (f === 'assets/js/metrics.js') return;
    if (/var\s+HAZARD_STATUS_NAME\s*=\s*\{/.test(s) || /var\s+PERMIT_TRANSITIONS\s*=\s*\{/.test(s) || /var\s+PERMIT_ACTION_NAME\s*=\s*\{/.test(s)) dupState.push(f);
  });
  ok('隐患状态名 / 作业票流转表只在 metrics.js 定义一次', dupState.length === 0, dupState.join(', '));
  const todoDup = /var PREV\s*=\s*U\.clone\(state\.data\)/.test(srcOf['assets/js/app.js'] || '') ||
                  /U\.clone\(state\.data\)/.test(srcOf['assets/js/app.js'] || '');
  ok('待办一键推进不再做整包 U.clone(state.data) 快照', !todoDup);
}

/* ================= 汇总 ================= */
console.log('');
console.log('lint：通过 ' + pass + ' / 失败 ' + fail);
if (fail) {
  console.log('失败项：');
  failures.forEach(function (f) { console.log('  - ' + f); });
}
process.exit(fail ? 1 : 0);
