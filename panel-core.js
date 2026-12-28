/* 芒着拉片 · 日志面板核心（popup 与侧边栏共用）v2.0 */
'use strict';

const MPP = (() => {
  // ─── 注入页面 MAIN world 执行（自包含）──────
  // 弹窗/侧边栏：跟随当前窗口的激活标签页——切换网页后记录随之同步；
  // 独立窗口：当前窗口是扩展窗口，需回退到记忆的来源视频标签页。
  function findTab() {
    if (isWindowMode()) {
      return chrome.storage.session.get('mpp_src_tab').then(({ mpp_src_tab }) => {
        if (mpp_src_tab == null) return null;
        return chrome.tabs.get(mpp_src_tab).then(
          t => (t && t.id != null && t.url && /^https?:/.test(t.url)) ? t : null,
          () => { chrome.storage.session.remove('mpp_src_tab').catch(() => { }); return null; }
        );
      }).then(mem => {
        if (mem) return mem;
        return chrome.tabs.query({}).then(all => {
          const cands = all.filter(t => t.id != null && t.url && /^https?:/.test(t.url));
          cands.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
          const mgtv = cands.find(t => /mgtv\.com/.test(t.url));
          return (mgtv || cands[0]) || null;
        });
      });
    }
    return chrome.tabs.query({ active: true, currentWindow: true }).then(tabs => {
      const t = tabs && tabs[0];
      if (t && t.id != null && t.url && /^https?:/.test(t.url)) return t;
      return null;
    });
  }

  function rememberSrcTab(tabId) {
    if (tabId != null) chrome.storage.session.set({ mpp_src_tab: tabId }).catch(() => { });
  }

  function execInPage(func, args) {
    return findTab().then(t => {
      const id = t && t.id;
      if (!id) throw new Error('no-tab');
      return chrome.scripting.executeScript({
        target: { tabId: id },
        world: 'MAIN',
        func,
        args: args || []
      });
    }).then(results => (results && results[0]) ? results[0].result : undefined);
  }

  function fnGetLogs(knownVersion) {
    function vkey() {
      if (window.__mgpVkey) { try { return window.__mgpVkey(); } catch (e) { } }
      const m = location.pathname.match(/(\d+)\/(\d+)\.html$/);
      if (m) return 'id:' + m[1] + '_' + m[2];
      const m1 = location.pathname.match(/(\d+)\.html$/);
      if (m1) return 'id:' + m1[1];
      const v = window.__mgp_video && window.__mgp_video.dataset;
      if (v) { const d = v.id || v.vid || v.mgpid; if (d) return 'id:' + d; }
      return location.origin + location.pathname;
    }
    // 网页标题：优先取自定义标题（mpp_titles 中 custom 标记），否则读 <title>
    function pgTitle() {
      try {
        const t = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {};
        const e = t[vkey()];
        // 用户手动改过的标题优先
        if (e && e.custom === true && String(e.title || '').trim()) return String(e.title).trim();
      } catch (e) { }
      // 未手动改名：芒果TV / 百度网盘自动标题优先（系列名+分集名+期数 或 文件名）
      try {
        if (window.__mgpAPI && typeof window.__mgpAPI.getAutoTitle === 'function') {
          const a = String(window.__mgpAPI.getAutoTitle() || '').trim();
          if (a) return a;
        }
      } catch (e) { }
      try {
        const t = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {};
        const e = t[vkey()];
        if (e && String(e.title || '').trim()) return String(e.title).trim();
      } catch (e) { }
      // 最后兜底：页面标题（去掉站点后缀）
      return (document.title || '').replace(/\s*[-_|–—]?\s*(?:芒果TV|芒果tv|MangoTV|mgtv|百度网盘)[^]*$/i, '').trim() || (document.title || '').trim();
    }
    const api = window.__mgpAPI;
    const version = api?.logVersion?.() || '';
    const meta = { version, videoKey: vkey(), host: location.hostname, baseURL: location.origin + location.pathname,
      title: pgTitle(), unsaved: !!api?.hasUnsavedLogs?.() };
    if (version && knownVersion === version) return { ...meta, unchanged: true };
    let data;
    // 旧版本页面残留的 __mgpAPI 缺少 clearAll，其内存缓存可能与本地存储不一致，
    // 此时回退直接读 localStorage，避免记录“删不掉”的假象。
    if (window.__mgpAPI && typeof window.__mgpAPI.clearAll === 'function') {
      data = window.__mgpAPI.getLogs();
    } else {
      try {
        const raw = localStorage.getItem('mpp_logs');
        let map = JSON.parse(raw || '{}') || {};
        const key = vkey();
        if (map && Array.isArray(map.inOut) && Array.isArray(map.marks)) map = { [key]: map };
        const e = map[key] || { inOut: [], marks: [] };
        data = { inOut: e.inOut || [], marks: e.marks || [] };
      } catch (e) { data = { inOut: [], marks: [] }; }
    }
    return { ...meta, logs: data };
  }
  function fnRemove(selObj) {
    if (window.__mgpAPI) return window.__mgpAPI.removeLogs(selObj);
    return 0;
  }
  function fnToast(msg) {
    try { if (window.__mgpToast) window.__mgpToast(msg, true); } catch (e) { }
  }
  // 页面 videoKey（与 control-bar 一致）
  function fnPageKey() {
    if (window.__mgpVkey) return window.__mgpVkey();
    const m = location.pathname.match(/(\d+)\/(\d+)\.html$/);
    if (m) return 'id:' + m[1] + '_' + m[2];
    const m1 = location.pathname.match(/(\d+)\.html$/);
    if (m1) return 'id:' + m1[1];
    const v = window.__mgp_video && window.__mgp_video.dataset;
    if (v) { const d = v.id || v.vid || v.mgpid; if (d) return 'id:' + d; }
    return location.origin + location.pathname;
  }
  // 日志导入合并到当前页面（control-bar __mgpAPI.importLogs），返回新增条数
  function fnImportLogs(marks, inOut) {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.importLogs === 'function') {
        return window.__mgpAPI.importLogs(marks, inOut);
      }
    } catch (e) { }
    return 0;
  }
  // 网页全屏切换：进入返回 true，退出返回 false
  function fnToggleWebFs() {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.toggleWebFs === 'function') {
        return window.__mgpAPI.toggleWebFs() === true;
      }
    } catch (e) { }
    return false;
  }
  // 直播模式（时间码取系统时间）：状态存在页面端（不落盘，直播页默认开），面板只负责开关
  function fnGetRealtime() {
    try { return window.__mgpAPI && typeof window.__mgpAPI.getRealtime === 'function' ? window.__mgpAPI.getRealtime() === true : false; }
    catch (e) { return false; }
  }
  function fnSetRealtime(on) {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.setRealtime === 'function') return window.__mgpAPI.setRealtime(on === true) === true;
    } catch (e) { }
    return false;
  }
  // 撤销：页面侧维护同一个撤销栈（打点 / 备注 / 颜色 / 时间码 / 导入 / 删除 / 清空）
  function fnUndo() {
    try { return (window.__mgpAPI && typeof window.__mgpAPI.undo === 'function') ? window.__mgpAPI.undo() : { ok: false }; }
    catch (e) { return { ok: false }; }
  }
  // 仅导入「其他视频」记录时：在页面撤销栈压一个标记（撤销顺序不乱）
  function fnPushImportMarker() {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.pushUndoMark === 'function') {
        window.__mgpAPI.pushUndoMark('导入记录');
        return true;
      }
    } catch (e) { }
    return false;
  }
  function fnJump(time) {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.jumpTo === 'function') {
        return window.__mgpAPI.jumpTo(time);
      }
    } catch (e) { }
    const v = window.__mgp_video || document.querySelector('video');
    if (!v || time == null || !isFinite(time) || time < 0) return false;
    try {
      v.currentTime = Math.min(time, v.duration || time);
      if (v.paused) v.play().catch(() => { });
      return true;
    } catch (e) { return false; }
  }
  // 编辑记录时间码：type 'mk'|'io'，field 'time'|'in'|'out'；fp = 记录指纹（优先用它定位记录）
  function fnSetTime(type, idx, field, sec, fp) {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.setTime === 'function') {
        return window.__mgpAPI.setTime(type, idx, field, sec, fp) === true;
      }
    } catch (e) { }
    return false;
  }
  // 当前播放时刻（面板「用当前时间码替换」按钮）：返回 {sec, tc} 或 null
  function fnNowTime() {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.nowTime === 'function') {
        const n = window.__mgpAPI.nowTime();
        if (n && typeof n.sec === 'number' && isFinite(n.sec)) return n;
      }
    } catch (e) { }
    const v = window.__mgp_video || document.querySelector('video');
    if (!v) return null;
    return { sec: v.currentTime, tc: null };
  }
  // 批量截图 / 录制：items = [{type:'mk'|'io', time, start, end}]，mode 'shot'|'rec'
  function fnBatchRun(items, mode) {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.batchRun === 'function') {
        return window.__mgpAPI.batchRun(items, mode);
      }
    } catch (e) { }
    return null;
  }
  // 取消批量任务（面板窗口按 Esc 时调用；页面焦点下由页面自身监听 Esc）
  function fnBatchCancel() {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.batchCancel === 'function') {
        return window.__mgpAPI.batchCancel() === true;
      }
    } catch (e) { }
    return false;
  }
  // 页面端是否仍有批量任务在跑（面板据此判断任务是否结束）
  // 批量进度：页面端返回 { busy, i, total, mode }
  function fnBatchState() {
    if (window.__mgpAPI && typeof window.__mgpAPI.batchState === 'function') {
      try { return window.__mgpAPI.batchState(); } catch (e) { return null; }
    }
    return null;
  }
  function fnBatchBusy() {
    try {
      if (window.__mgpAPI && typeof window.__mgpAPI.batchBusy === 'function') {
        return window.__mgpAPI.batchBusy() === true;
      }
    } catch (e) { }
    return false;
  }
  // 标记颜色：fp = 记录指纹（优先用它定位；页面没了就按指纹在本地存储里找同一条）
  function fnSetMarkColor(idx, color, fp) {
    function vkey() {
      if (window.__mgpVkey) { try { return window.__mgpVkey(); } catch (e) { } }
      const m = location.pathname.match(/(\d+)\/(\d+)\.html$/);
      if (m) return 'id:' + m[1] + '_' + m[2];
      const m1 = location.pathname.match(/(\d+)\.html$/);
      if (m1) return 'id:' + m1[1];
      const v = window.__mgp_video && window.__mgp_video.dataset;
      if (v) { const d = v.id || v.vid || v.mgpid; if (d) return 'id:' + d; }
      return location.origin + location.pathname;
    }
    // 按指纹在当前视频的记录里找同一条（本地兜底路径同样不能按序号写错记录）
    function fpIdx(arr) {
      if (!fp || typeof fp !== 'object' || !Array.isArray(arr)) return -1;
      return arr.findIndex(r => r && r.tc === fp.tc && Math.abs((r.time || 0) - (fp.time || 0)) < 0.002);
    }
    let ok = false;
    const list = (color === null || color === undefined) ? []
      : (Array.isArray(color) ? color.filter(x => typeof x === 'string' && x) : [color]);
    const api = window.__mgpAPI;
    let apiTried = false;
    if (api) {
      try {
        // 新版页面：多色走 setMarkColors；单色 / 清空走 setMarkColor（与旧版兼容）
        if (Array.isArray(color) && typeof api.setMarkColors === 'function') {
          apiTried = true;
          ok = api.setMarkColors(idx, list, fp) === true;
        } else if (!Array.isArray(color) && typeof api.setMarkColor === 'function') {
          apiTried = true;
          ok = api.setMarkColor(idx, color === undefined ? null : color, fp) === true;
        }
      } catch (e) { }
    }
    // 页面端有对应 API 但明确拒绝（记录已不存在等）：绝不绕过页面内存写 localStorage，
    // 否则页面之后一 saveLogs 就会把「已保存」的颜色覆盖回去
    if (apiTried) return ok;
    // 兼容旧页面脚本（没有 setMarkColors）或控制栏未注入：写 localStorage 的同时同步页面内存
    // window.__mgp_logs，并推进 savedAt，页面后续保存不会用旧内存把颜色盖掉
    try {
      const raw = localStorage.getItem('mpp_logs');
      let map = JSON.parse(raw || '{}') || {};
      const key = vkey();
      if (map && Array.isArray(map.inOut) && Array.isArray(map.marks)) map = { [key]: map };
      const e = map[key] || { inOut: [], marks: [] };
      const apply = rec => {
        if (!rec) return false;
        if (!list.length) { delete rec.color; delete rec.colors; }
        else { rec.color = list[0]; rec.colors = list; }
        return true;
      };
      const at = fp ? fpIdx(e.marks) : idx;
      let hit = false;
      if (e.marks && e.marks[at]) {
        apply(e.marks[at]);
        e.savedAt = Date.now();
        map[key] = e;
        localStorage.setItem('mpp_logs', JSON.stringify(map));
        hit = true;
      }
      const mem = window.__mgp_logs;
      if (mem && Array.isArray(mem.marks)) {
        const mi = fp ? fpIdx(mem.marks) : idx;
        if (mem.marks[mi] && apply(mem.marks[mi])) hit = true;
      }
      ok = hit;
    } catch (e) { }
    return ok;
  }
  // v2.0 打点备注：type 为 'mk' / 'io'
  // fp：记录指纹（时间码 + 时刻）—— 面板与页面的记录顺序可能不一致（导入 / 排序 / 其他窗口
  // 改过），一律用指纹定位，避免备注写到别的记录上或写不进去
  function fnSetNote(type, idx, note, fp) {
    if (window.__mgpAPI && typeof window.__mgpAPI.setNote === 'function') {
      try { return window.__mgpAPI.setNote(type, idx, note, fp) === true; } catch (e) { }
    }
    return false;
  }
  // 记录指纹：与 keepSelection 用同一套（时间码 + 时刻），保证「改哪条」始终一致
  function fpOf(type, rec) {
    if (!rec) return null;
    return type === 'mk'
      ? { tc: rec.tc, time: rec.time }
      : { inTC: rec.inTC, inTime: rec.inTime, outTime: rec.outTime };
  }
  // v2.0 标题重命名：写入 mpp_titles 并标记 custom，页面端保存记录时保留自定义标题
  function fnSetTitle(title, expectedPage) {
    if (expectedPage && window.__mgpVkey &&
        expectedPage !== location.origin + location.pathname + '|' + window.__mgpVkey()) return false;
    const t = String(title || '').trim();
    if (window.__mgpAPI && typeof window.__mgpAPI.setTitle === 'function') {
      try { return window.__mgpAPI.setTitle(t) === true; } catch (e) { return false; }
    }
    function vkey() {
      if (window.__mgpVkey) { try { return window.__mgpVkey(); } catch (e) { } }
      const m = location.pathname.match(/(\d+)\/(\d+)\.html$/);
      if (m) return 'id:' + m[1] + '_' + m[2];
      const m1 = location.pathname.match(/(\d+)\.html$/);
      if (m1) return 'id:' + m1[1];
      const v = window.__mgp_video && window.__mgp_video.dataset;
      if (v) { const d = v.id || v.vid || v.mgpid; if (d) return 'id:' + d; }
      return location.origin + location.pathname;
    }
    try {
      const titles = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {};
      const key = vkey();
      if (!t) {
        if (titles[key]) { delete titles[key].custom; delete titles[key].title; }
      } else {
        titles[key] = { title: t, url: location.href, custom: true };
      }
      localStorage.setItem('mpp_titles', JSON.stringify(titles));
      return true;
    } catch (e) { return false; }
  }
  // v2.0 历史：列出所有有标记记录的视频（标题 + 链接 + 记录数）；
  // 同时返回本页已知但已无记录的 key，供面板清除全局索引中的残留条目
  function fnGetHistory() {
    let map = {}, titles = {};
    try { map = JSON.parse(localStorage.getItem('mpp_logs') || '{}') || {}; } catch (e) { }
    try { titles = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {}; } catch (e) { }
    if (map && Array.isArray(map.inOut)) map = {};
    const out = [], zeroKeys = [];
    for (const k of Object.keys(map)) {
      const e = map[k] || {};
      const marks = Array.isArray(e.marks) ? e.marks.length : 0;
      const inOut = Array.isArray(e.inOut) ? e.inOut.length : 0;
      if (marks + inOut === 0) { zeroKeys.push(k); continue; }
      const t = titles[k] || {};
      // times / ioKeys：给面板算「页面记录 ∪ 导入明细」的并集用，避免重复导入把历史计数越叠越大
      const times = (Array.isArray(e.marks) ? e.marks : [])
        .map(m => (m && m.time != null && isFinite(m.time)) ? Math.round(Number(m.time) * 100) / 100 : null)
        .filter(v => v != null).slice(0, 600);
      const ioKeys = (Array.isArray(e.inOut) ? e.inOut : [])
        .map(u => (u && isFinite(u.inTime) && isFinite(u.outTime))
          ? (Math.round(u.inTime * 100) / 100) + '|' + (Math.round(u.outTime * 100) / 100)
          : (u && u.inTC ? (u.inTC + '|' + u.outTC) : null))
        .filter(Boolean).slice(0, 400);
      out.push({ key: k, title: String(t.title || '').trim(), group: String(t.group || '').trim(), url: t.url || '', marks, inOut,
        times: times, ioKeys: ioKeys,
        savedAt: Number(e.savedAt) || 0, createdAt: Number(e.createdAt) || Number(e.savedAt) || 0 });
    }
    for (const k of Object.keys(titles)) {
      if (!(k in map) && zeroKeys.indexOf(k) === -1) zeroKeys.push(k);
    }
    out.sort((a, b) => (b.marks + b.inOut) - (a.marks + a.inOut));
    return { items: out, zeroKeys };
  }
  // 历史批量导出：按 videoKey 取本地记录明细（同一站点所有视频的记录都在本页 localStorage 里）
  // 只取需要的那几个 key，避免把整份记录都传回面板
  function fnLogsFor(keys) {
    let map = {}, titles = {};
    try { map = JSON.parse(localStorage.getItem('mpp_logs') || '{}') || {}; } catch (e) { }
    try { titles = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {}; } catch (e) { }
    if (map && Array.isArray(map.inOut)) map = {};
    const out = {};
    (Array.isArray(keys) ? keys : []).forEach(k => {
      const e = map[k];
      if (!e) return;
      const t = titles[k] || {};
      out[k] = {
        marks: Array.isArray(e.marks) ? e.marks : [],
        inOut: Array.isArray(e.inOut) ? e.inOut : [],
        title: String(t.title || '').trim(),
        url: t.url || ''
      };
    });
    return out;
  }
  // v2.0 历史：按 videoKey 批量清除；若包含当前视频则同时重置页面端状态
  function fnRemoveHistory(keys) {
    function vkey() {
      if (window.__mgpVkey) { try { return window.__mgpVkey(); } catch (e) { } }
      const m = location.pathname.match(/(\d+)\/(\d+)\.html$/);
      if (m) return 'id:' + m[1] + '_' + m[2];
      const m1 = location.pathname.match(/(\d+)\.html$/);
      if (m1) return 'id:' + m1[1];
      const v = window.__mgp_video && window.__mgp_video.dataset;
      if (v) { const d = v.id || v.vid || v.mgpid; if (d) return 'id:' + d; }
      return location.origin + location.pathname;
    }
    let map = {}, titles = {};
    try { map = JSON.parse(localStorage.getItem('mpp_logs') || '{}') || {}; } catch (e) { }
    try { titles = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {}; } catch (e) { }
    let removed = 0;
    keys.forEach(k => { if (k in map || k in titles) removed++; delete map[k]; delete titles[k]; });
    localStorage.setItem('mpp_logs', JSON.stringify(map));
    localStorage.setItem('mpp_titles', JSON.stringify(titles));
    window.__mgpAPI?.discardDrafts?.(keys);
    if (keys.indexOf(vkey()) !== -1) {
      try { window.dispatchEvent(new CustomEvent('mgp-reload')); } catch (e) { }
    }
    return removed;
  }
  // v2.0 历史：全选后清除 = 清除所有记录，直接清空整个存储（含未被列表列出的残留 key）
  function fnClearAll() {
    let removed = 0;
    try { removed = Object.keys(JSON.parse(localStorage.getItem('mpp_logs') || '{}') || {}).length; } catch (e) { }
    localStorage.removeItem('mpp_logs');
    localStorage.removeItem('mpp_titles');
    window.__mgpAPI?.discardDrafts?.();
    try { window.dispatchEvent(new CustomEvent('mgp-reload')); } catch (e) { }
    return removed;
  }

  // ─── 状态 ───────────────────────────────────
  let logs = { inOut: [], marks: [] };
  // 颜色保存按顺序排队：连续快速点多个颜色时，最后一次一定生效，不会被先发的请求盖回去
  let colorSaveChain = Promise.resolve();
  let baseURL = '';
  let curOrigin = '';
  let curHost = '';
  let sel = { io: new Set(), mk: new Set() };
  let lastSig = '', lastVersion = '', warnedUnsaved = false;
  let lastBaseURL = null;     // 上一次成功读到记录的页面 URL（用于检测换集 / 换页）
  let loadSeq = 0;            // 载入请求序号：慢的旧请求不能覆盖新页面
  let loadRetryTimer = 0;
  let show = 'mk';
  let els = {};
  let histItems = [];
  let histSel = new Set();
  let histGroupMap = {};   // 手动分组：{ 历史 key: 分组名 }（优先于自动分组；存在 chrome.storage.local）

  const MARK_COLORS = [
    ['红', '#e74c3c'], ['橙', '#ff7a1a'], ['蓝', '#3498db'], ['绿', '#2ecc71'], ['灰', '#9aa0a6']
  ];
  // 颜色查找表：没有设置项 —— 由页面端按 Q 在 REC.709 / SLog3 / CLog3 之间循环
  // 颜色名 / hex 统一成 hex（导入的表格可能是「红」「红、蓝」）
  function normColorHex(v) {
    if (!v) return '';
    const s = String(v).trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s.toLowerCase();
    const name = s.replace(/色$/, '');
    const hit = MARK_COLORS.find(([n]) => n === name);
    return hit ? hit[1] : '';
  }
  // 标记点颜色（支持多个）：读取 colors 数组 / 旧 color 单个 / 导入的多色文本
  function markColors(m) {
    if (!m) return [];
    const raw = [];
    if (Array.isArray(m.colors)) m.colors.forEach(c => raw.push(c));
    if (m.color) String(m.color).split(/[、,&/，;；\s]+/).forEach(c => raw.push(c));
    const out = [];
    raw.forEach(c => {
      const hex = normColorHex(c);
      if (hex && out.indexOf(hex) < 0) out.push(hex);
    });
    return out;
  }
  function markColor(m) { const c = markColors(m); return c[0] || null; }
  function markColorNames(m) {
    return markColors(m).map(colorName).filter(Boolean).join('、');
  }
  function colorName(hex) {
    const c = MARK_COLORS.find(([, v]) => v === hex);
    return c ? c[0] : '';
  }
  const $ = s => document.querySelector(s);

  // ─── 工具 ───────────────────────────────────
  function fmtDur(s) { return String(Math.round(s * 2) / 2); }
  // 片段时长（秒）：优先用记录的 dur，缺 / 为 0 时按入出点自动算间隔——
  // 导入的片段表可能没填时长，这里兜底，面板与导出都显示算出来的秒数
  function durOf(u) {
    const d = Number(u && u.dur);
    if (isFinite(d) && d > 0) return d;
    const inT = Number(u && u.inTime) || 0, outT = Number(u && u.outTime) || 0;
    return Math.max(0, outT - inT);
  }
  // 列表序号：固定两位（1 → 01），超过两位按实际位数（100 → 100）
  function seqNo(i) { const n = (Number(i) || 0) + 1; return n < 10 ? '0' + n : String(n); }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function linkFor(time, url) {
    const base = (url || baseURL).split('#')[0];
    try {
      return /mgtv\.com$/.test(new URL(base).hostname) ? base + '#mpp=' + time : base;
    } catch (e) { return base; }
  }
  function copyText(text) {
    return navigator.clipboard.writeText(text).catch(() => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { }
      document.body.removeChild(ta);
      if (!ok) throw new Error('copy-fail');
    });
  }

  const SETTINGS_KEY = 'mpp_settings';
  // 默认白名单站点：无需「应用于当前网页」授权即可打点（芒果TV 与百度网盘）
  function isMgtv(host) { return !!host && /mgtv\.com$/.test(host); }
  function isDefaultHost(host) { return isMgtv(host) || host === 'pan.baidu.com'; }
  // ─── 面板轻提示（导入 / 删除 / 导出等面板操作反馈）──
  let panelToastTimer = null;
  function panelToast(msg, opts) {
    let t = document.getElementById('mpp-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'mpp-toast';
      document.body.appendChild(t);
    }
    // 单条 Toast：同一个节点复用，新的提示直接替换旧的（不叠罗汉）
    t.textContent = msg;
    // 可选动作（目前用于「删除撤销」）
    if (opts && opts.action && opts.action.label) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-act';
      b.textContent = opts.action.label;
      b.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        try { opts.action.fn && opts.action.fn(); } catch (e) { }
        t.classList.remove('show');
      });
      t.appendChild(b);
    }
    t.classList.add('show');
    clearTimeout(panelToastTimer);
    panelToastTimer = setTimeout(() => t.classList.remove('show'), opts && opts.action ? 5000 : 2400);
  }
  // ─── 标题圆点：切换亮色 / 暗色（悬停变成太阳 / 月亮；只有圆点可点，标题文字不触发）───
  let lastRecCount = null;   // 上次记录数（新记录时圆点脉冲）
  function syncThemeDot(theme) {
    const d = document.getElementById('brand-dot');
    if (!d) return;
    const light = theme === 'light';
    d.title = light ? '切换到暗色模式' : '切换到亮色模式';
    d.setAttribute('aria-label', d.title);
  }
  function bindBrandTheme() {
    const d = document.getElementById('brand-dot');
    if (!d) return;
    d.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const cur = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      const theme = cur === 'light' ? 'dark' : 'light';
      applyTheme(theme);
      try { chrome.runtime.sendMessage({ type: 'saveSettings', patch: { theme: theme } }).catch(() => { }); } catch (err) { }
    });
    syncThemeDot(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  }
  function brandBump() {
    document.querySelectorAll('.brand').forEach(b => {
      b.classList.remove('bump');
      void b.offsetWidth;
      b.classList.add('bump');
      setTimeout(() => b.classList.remove('bump'), 700);
    });
  }

  function getSettings() {
    return chrome.storage.local.get(SETTINGS_KEY).then(s =>
      Object.assign({ enabled: true, activeHosts: [], theme: 'dark', logEnabled: true, barEnabled: true, noteFileName: true }, s[SETTINGS_KEY] || {}));
  }

  // ─── 二次确认弹窗 ──────────────────────────
  // 键盘：← / → 在「取消 / 确认」之间切换焦点，Enter 触发当前聚焦按钮；
  // 默认聚焦主操作（确认），危险操作（danger）默认聚焦「取消」，避免误按 Enter 删除
  // opts.input = { label, value, maxLength, hint } → 弹窗里多一个可编辑输入框
  //   （批量截图 / 录制用它确认「标题」：标题会写进这次产出的文件名）
  let confirmResolve = null;
  function confirmDlgEx(message, okLabel, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      let m = document.getElementById('mpp-confirm');
      if (!m) {
        m = document.createElement('div');
        m.id = 'mpp-confirm';
        m.className = 'mpp-mask';
        m.innerHTML =
          '<div class="mpp-modal">' +
            '<div class="mpp-modal-title">确认操作</div>' +
            '<div class="mpp-modal-msg"></div>' +
            '<div class="mpp-modal-field" hidden>' +
              '<span class="mpp-modal-label"></span>' +
              '<input type="text" spellcheck="false">' +
              '<span class="mpp-modal-hint" hidden></span>' +
            '</div>' +
            '<div class="mpp-modal-actions">' +
              '<button type="button" class="mpp-cancel">取消</button>' +
              '<button type="button" class="mpp-ok danger">确认</button>' +
            '</div>' +
          '</div>';
        document.body.appendChild(m);
        const cancelEl = m.querySelector('.mpp-cancel');
        const okEl0 = m.querySelector('.mpp-ok');
        const fieldEl = m.querySelector('.mpp-modal-field');
        const inpEl = fieldEl.querySelector('input');
        cancelEl.addEventListener('click', () => finishConfirm(false));
        okEl0.addEventListener('click', () => finishConfirm(true));
        m.addEventListener('click', e => { if (e.target === m) finishConfirm(false); });
        document.addEventListener('keydown', e => {
          if (m.hidden) return;
          if (e.key === 'Escape') { e.preventDefault(); finishConfirm(false); return; }
          // 输入框里左右键要移光标，不抢去切按钮
          const inField = !fieldEl.hidden && document.activeElement === inpEl;
          if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !inField) {
            e.preventDefault();
            const to = document.activeElement === okEl0 ? cancelEl : okEl0;
            to.focus();
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            const cur = document.activeElement;
            (cur === cancelEl || cur === okEl0 ? cur : okEl0).click();
          }
        });
      }
      const msgEl = m.querySelector('.mpp-modal-msg');
      const okEl = m.querySelector('.mpp-ok');
      const cancelEl = m.querySelector('.mpp-cancel');
      const field = m.querySelector('.mpp-modal-field');
      const inp = field.querySelector('input');
      const cfgIn = opts.input;
      msgEl.textContent = message;
      okEl.textContent = okLabel || '确认';
      // 危险操作（删除类）主按钮用红色样式，且默认焦点落在「取消」，避免误按 Enter
      okEl.classList.toggle('danger', !!opts.danger);
      if (cfgIn) {
        field.hidden = false;
        field.querySelector('.mpp-modal-label').textContent = cfgIn.label || '';
        inp.value = cfgIn.value == null ? '' : String(cfgIn.value);
        inp.maxLength = cfgIn.maxLength || 80;
        const hintEl = field.querySelector('.mpp-modal-hint');
        hintEl.textContent = cfgIn.hint || '';
        hintEl.hidden = !cfgIn.hint;
      } else {
        field.hidden = true;
        inp.value = '';
      }
      confirmResolve = resolve;
      m.hidden = false;
      // 默认焦点：危险操作停在「取消」，其余停在主操作按钮（带输入框时停在输入框）
      setTimeout(() => {
        if (m.hidden) return;
        const target = okEl.classList.contains('danger') ? cancelEl : (cfgIn ? inp : okEl);
        target.focus();
        if (cfgIn && target === inp) { try { inp.select(); } catch (e) { } }
      }, 0);
    });
  }
  // 返回布尔（沿用旧调用方）：确认 / 取消；opts.danger 用于删除类操作
  function confirmDlg(message, okLabel, opts) {
    return confirmDlgEx(message, okLabel, opts).then(r => !!r.ok);
  }
  function finishConfirm(val) {
    const m = document.getElementById('mpp-confirm');
    const field = m ? m.querySelector('.mpp-modal-field') : null;
    const value = (field && !field.hidden) ? field.querySelector('input').value : '';
    if (m) m.hidden = true;
    if (confirmResolve) { const r = confirmResolve; confirmResolve = null; r({ ok: val === true, value: value }); }
  }

  // ─── 6 位紧凑时间码：让用户确认读法 ─────────────
  // 「011218」既能读作 时:分:秒（01:12:18:00），也能读作 分:秒:帧（00:01:12:18），
  // 两种都成立时弹出这个弹窗由用户选定；导入路径整批用同一种读法，不逐条打断。
  // opts = { raw, options:[{form,formName,sec}], fps, title, message }
  // 返回 Promise：选中的选项对象 { form, formName, sec }；取消 → null
  let tcFormResolve = null, tcFormOpts = null;
  function tcFormText(sec, fps) { return fmtTcStd(sec, fps); }
  // 秒 → 标准时间码 HH:MM:SS:FF：导入的记录统一按这个形式呈现 / 存储，
  // 表里手填的紧凑写法（011218）与中文冒号也会归一化成标准形式
  function fmtTcStd(sec, fps) {
    const lib = window.MPGTcParse;
    const F = fps > 0 ? fps : 25;
    if (lib && typeof lib.fmtTC === 'function') return lib.fmtTC(sec, F);
    return fmtSec(sec) + ':00';
  }
  function chooseTcForm(opts) {
    opts = opts || {};
    return new Promise(resolve => {
      let m = document.getElementById('mpp-tcform');
      if (!m) {
        m = document.createElement('div');
        m.id = 'mpp-tcform';
        m.className = 'mpp-mask';
        m.innerHTML =
          '<div class="mpp-modal">' +
            '<div class="mpp-modal-title">时间码读法</div>' +
            '<div class="mpp-modal-msg"></div>' +
            '<div class="mpp-tc-opts"></div>' +
            '<div class="mpp-modal-actions">' +
              '<button type="button" class="mpp-cancel">取消</button>' +
              '<button type="button" class="mpp-ok">确定</button>' +
            '</div>' +
          '</div>';
        document.body.appendChild(m);
        const okEl = m.querySelector('.mpp-ok');
        m.querySelector('.mpp-cancel').addEventListener('click', () => finishTcForm(null));
        okEl.addEventListener('click', () => {
          const on = m.querySelector('.mpp-tc-opts input:checked');
          finishTcForm(on ? Number(on.value) : null);
        });
        m.addEventListener('click', e => { if (e.target === m) finishTcForm(null); });
        // 捕获阶段拦截键盘：避免 Esc 同时被底下的导入弹窗接走（那会直接把导入弹窗退一步）
        document.addEventListener('keydown', e => {
          if (m.hidden) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finishTcForm(null); return; }
          if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); okEl.click(); return; }
          if (/^[1-9]$/.test(e.key)) {
            const t = m.querySelectorAll('.mpp-tc-opts input')[Number(e.key) - 1];
            if (t) { e.preventDefault(); e.stopImmediatePropagation(); t.checked = true; }
          }
        }, true);
      }
      const list = m.querySelector('.mpp-tc-opts');
      tcFormOpts = (opts.options || []).slice();
      tcFormResolve = resolve;
      m.querySelector('.mpp-modal-title').textContent = opts.title || '时间码读法';
      m.querySelector('.mpp-modal-msg').textContent = opts.message ||
        ('「' + opts.raw + '」有两种读法，请选择一种');
      list.innerHTML = tcFormOpts.map((o, i) =>
        '<label class="mpp-tc-opt">' +
          '<input type="radio" name="mpp-tcform" value="' + i + '"' + (i === 0 ? ' checked' : '') + '>' +
          '<span class="mpp-tc-name">' + o.formName + '</span>' +
          '<span class="mpp-tc-val">' + tcFormText(o.sec, opts.fps) + '</span>' +
        '</label>').join('');
      m.hidden = false;
      setTimeout(() => {
        if (m.hidden) return;
        const r = list.querySelector('input:checked') || list.querySelector('input');
        if (r) r.focus();
      }, 0);
    });
  }
  function finishTcForm(idx) {
    const m = document.getElementById('mpp-tcform');
    if (m) m.hidden = true;
    const opts = tcFormOpts || [];
    tcFormOpts = null;
    const picked = (idx == null || !opts[idx]) ? null : opts[idx];
    if (tcFormResolve) { const r = tcFormResolve; tcFormResolve = null; r(picked); }
  }

  // ─── 初始化 ─────────────────────────────────
  function init(cfg) {
    els.mkList = $(cfg.mkList);
    els.ioList = $(cfg.ioList);
    els.cntMk = $(cfg.cntMk);
    els.cntIo = $(cfg.cntIo);
    els.sumIo = $(cfg.sumIo);
    els.selCount = $(cfg.selCount);
    els.btnAll = $(cfg.btnAll);
    els.btnClear = $(cfg.btnClear);
    els.btnExport = $(cfg.btnExport);
    els.btnShortcuts = $(cfg.btnShortcuts);
    els.btnSettings = $(cfg.btnSettings);
    els.settingsMenu = $(cfg.settingsMenu);
    els.btnMode = $(cfg.btnMode);
    els.modeMenu = $(cfg.modeMenu);
    els.togAvoid = $(cfg.togAvoid);
    els.togPip = $(cfg.togPip);
    els.togRt = $(cfg.togRt);
    els.togBar = $(cfg.togBar);
    els.togDanmu = $(cfg.togDanmu);
    els.togAll = $(cfg.togAll);
    els.togAds = $(cfg.togAds);
    els.setRowAll = $(cfg.setRowAll);
    els.btnWebFs = $(cfg.btnWebFs);
    els.btnHelp = $(cfg.btnHelp);
    els.sumSep = $(cfg.sumSep);
    els.btnSearch = $(cfg.btnSearch);
    els.searchBar = $(cfg.searchBar);
    els.searchIn = $(cfg.searchIn);
    els.searchHit = $(cfg.searchHit);
    els.searchClear = $(cfg.searchClear);
    els.searchColors = $(cfg.searchColors);
    els.err = $(cfg.err);
    els.wrap = $(cfg.wrap);
    els.footer = $(cfg.footer);
    els.pageTitle = $(cfg.pageTitle);
    els.btnHistory = $(cfg.btnHistory);
    els.historyMenu = $(cfg.historyMenu);
    els.histList = $(cfg.histList);
    els.histImport = $(cfg.histImport);
    els.histAll = $(cfg.histAll);
    els.histExport = $(cfg.histExport);
    els.histClear = $(cfg.histClear);
    els.histGroup = $(cfg.histGroup);
    els.histSort = $('#hist-sort');
    bindBrandTheme();
    els.btnMatchNotes = document.getElementById('btn-match-notes');
    if (els.btnMatchNotes) els.btnMatchNotes.addEventListener('click', matchClipNotes);
    // 历史索引 / 导入明细变化时自动刷新（不再靠固定轮询去发现）
    try {
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area !== 'local') return;
        if (!ch || (!ch.mpp_history && !ch.mpp_imported && !ch.mpp_hist_gone && !ch.mpp_hist_group_map)) return;
        if (els.historyMenu && !els.historyMenu.hidden) loadHistory();
      });
    } catch (e) { }
    // 页面变化（标签页导航 / 切换）时尽快刷新记录，不等下一次 1s 轮询
    try {
      let pageKickTimer = 0;
      const kick = force => {
        clearTimeout(pageKickTimer);
        pageKickTimer = setTimeout(() => { try { load(!!force); } catch (e) { } }, 150);
      };
      chrome.tabs.onUpdated.addListener((id, info) => {
        if (info && (info.title || info.status === 'complete' || info.status === 'loading' || info.url)) kick(false);
      });
      chrome.tabs.onActivated.addListener(() => kick(true));
    } catch (e) { }
    els.histSortDir = $('#hist-sort-dir');
    els.histSelInfo = $('#hist-sel');
    els.togRecHigh = $('#tog-rec-high');
    if (isWindowMode()) document.title = '芒着拉片 | MG Player+';
    bindList(els.mkList);
    if (els.ioList !== els.mkList) bindList(els.ioList);
    els.btnAll.addEventListener('click', toggleAll);
    bindSearch();
    els.btnClear.addEventListener('click', clearSel);
    els.btnExport.addEventListener('click', exportExcel);
    if (els.btnShortcuts) els.btnShortcuts.addEventListener('click', () => { openShortcutsDlg(); });
    bindSettings();
    bindModeMenu();
    bindCollapse();
    bindSelectAll();
    bindHistory();
    try {
      chrome.storage.session.get('mpp_hist_group_undo').then(r => {
        if (r && Array.isArray(r.mpp_hist_group_undo)) histGroupUndoStack = r.mpp_hist_group_undo.slice(-30);
      }).catch(() => { });
    } catch (e) { }
    if (els.histSort) {
      els.histSort.value = histSortMode();
      histSortDirSet(histSortDir());
      els.histSort.addEventListener('change', e => {
        const v = e.target.value === 'modified' || e.target.value === 'name' ? e.target.value : 'added';
        try { localStorage.setItem(HIST_SORT_KEY, v); } catch (e2) { }
        // 换排序字段时给一个合乎直觉的默认方向：名称 A→Z，时间类新在前
        try { localStorage.removeItem(HIST_SORT_DIR_KEY); } catch (e2) { }
        histSortDirSet(histSortDir());
        sortHistItems();
        renderHistory();
      });
      enhanceSelect(els.histSort);
    }
    if (els.histSortDir) {
      els.histSortDir.addEventListener('click', () => {
        histSortDirSet(histSortDir() === 'asc' ? 'desc' : 'asc');
        sortHistItems();
        renderHistory();
      });
    }
    bindTitleEdit();
    bindBatchKeys();   // 面板内按 S / R 批量截图、录制
    bindPanelKeys();   // Esc 关菜单、/ 搜索、Ctrl+A 全选
  }

  // ─── 自定义下拉框：替代原生 <select> 的外观（保留原 select 做数据与 change 事件）───
  function enhanceSelect(sel) {
    if (!sel || sel.dataset.enhanced) return;
    sel.dataset.enhanced = '1';
    sel.hidden = true;
    const dd = document.createElement('div');
    dd.className = 'dd';
    dd.innerHTML =
      '<button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false" title="' + esc(sel.title || '') + '">' +
        '<span class="dd-label"></span>' +
        '<svg class="dd-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6.5L8 10l3.5-3.5"/></svg>' +
      '</button>' +
      '<div class="dd-menu" role="listbox" hidden>' +
        [...sel.options].map(o => '<button type="button" class="dd-opt" role="option" data-v="' + esc(o.value) + '">' + esc(o.textContent) + '</button>').join('') +
      '</div>';
    sel.after(dd);
    const btn = dd.querySelector('.dd-btn'), menu = dd.querySelector('.dd-menu');
    const label = dd.querySelector('.dd-label');
    const opts = [...dd.querySelectorAll('.dd-opt')];
    const sync = () => {
      const cur = sel.options[sel.selectedIndex];
      label.textContent = cur ? cur.textContent : '';
      opts.forEach(o => { const on = o.dataset.v === sel.value; o.classList.toggle('on', on); o.setAttribute('aria-selected', on ? 'true' : 'false'); });
    };
    const open = show => {
      menu.hidden = !show;
      dd.classList.toggle('open', show);
      btn.setAttribute('aria-expanded', show ? 'true' : 'false');
      if (show) (opts.find(o => o.classList.contains('on')) || opts[0]).focus();
    };
    dd.ddClose = () => { if (!menu.hidden) { open(false); btn.focus(); return true; } return false; };
    btn.addEventListener('click', e => { e.stopPropagation(); open(menu.hidden); });
    menu.addEventListener('click', e => {
      const o = e.target.closest('.dd-opt');
      if (!o) return;
      e.stopPropagation();
      if (sel.value !== o.dataset.v) {
        sel.value = o.dataset.v;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      sync();
      open(false);
      btn.focus();
    });
    menu.addEventListener('keydown', e => {
      const i = opts.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        opts[(i + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length].focus();
      }
    });
    btn.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(true); }
    });
    document.addEventListener('click', e => { if (!menu.hidden && !dd.contains(e.target)) open(false); });
    sel.addEventListener('change', sync);
    sync();
  }
  // 关闭面板内的浮层（自定义下拉）：Esc 优先关最上层
  function closeFloating() {
    const dd = document.querySelector('.dd.open');
    if (dd && dd.ddClose) return dd.ddClose();
    return false;
  }

  // ─── 面板快捷键：提升键盘操作效率 ───────────
  // Esc：关闭顶部弹出菜单（设置 / 历史 / 模式）；/ 或 Ctrl+F：打开备注搜索；Ctrl+A：全选 / 取消全选
  function bindPanelKeys() {
    const menus = () => [els.settingsMenu, els.historyMenu, els.modeMenu].filter(Boolean);
    document.addEventListener('keydown', e => {
      if (isDialogOpen()) return;
      if (e.key === 'Escape' && closeFloating()) { e.preventDefault(); return; }
      const open = menus().filter(m => !m.hidden);
      if (e.key === 'Escape' && open.length) {
        open.forEach(m => { m.hidden = true; });
        e.preventDefault();
        return;
      }
      if (isTextEntry(e.target)) return;
      // 历史菜单打开时：Z / Ctrl+Z 优先撤销上一步手动分组
      if (els.historyMenu && !els.historyMenu.hidden && String(e.key || '').toLowerCase() === 'z' && !e.altKey && !e.shiftKey) {
        if (histGroupUndoStack.length) { e.preventDefault(); undoHistGroup(); return; }
      }
      if (open.length) return;
      if (!pageValid || (els.wrap && els.wrap.hidden)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = String(e.key || '').toLowerCase();
      if ((!mod && !e.altKey && e.key === '/') || (mod && !e.altKey && k === 'f')) {
        e.preventDefault();
        openSearch(true);
      } else if (mod && !e.altKey && !e.shiftKey && k === 'a') {
        e.preventDefault();
        toggleAll();
      }
      else if (!e.altKey && !e.shiftKey && k === 'z') {
        e.preventDefault();
        execInPage(fnUndo).then(async r => {
          if (r && r.ok) {
            panelToast('已撤销' + (r.reason ? '：' + r.reason : ''));
            if (/导入/.test(String(r.reason || ''))) {
              // 撤销的是导入：把「其他视频」的导入明细也一起还原
              const entry = importUndoStack.pop();
              if (entry && entry.entries && entry.entries.length) await restoreImportedEntries(entry.entries);
              if (els.historyMenu && !els.historyMenu.hidden) loadHistory();
            }
            load(true);
          } else panelToast('没有可撤销的操作');
        }).catch(() => panelToast('撤销失败'));
      }
    });
  }

  // ─── 导入撤销 ───────────────────────────────
  // 每次导入在页面撤销栈里都有一条（导入当前视频用 importLogs 的压栈；只导入其他视频用 fnPushImportMarker），
  // 这里记录「其他视频」导入明细在导入前的快照，撤销时按顺序还原。
  let importUndoStack = [];
  async function restoreImportedEntries(entries) {
    if (!entries || !entries.length) return;
    try {
      const cur = await chrome.storage.local.get('mpp_imported').catch(() => ({}));
      const map = (cur.mpp_imported && typeof cur.mpp_imported === 'object') ? cur.mpp_imported : {};
      entries.forEach(e => {
        if (!e || !e.key) return;
        if (e.before) map[e.key] = e.before;
        else delete map[e.key];
      });
      await chrome.storage.local.set({ mpp_imported: map });
    } catch (e) { }
  }
  async function undoImportEntry(entry) {
    if (!entry) return;
    const idx = importUndoStack.indexOf(entry);
    if (idx >= 0) importUndoStack.splice(idx, 1);
    let r = null;
    try { r = await execInPage(fnUndo); } catch (e) { }
    if (r && r.ok) {
      if (/导入/.test(String(r.reason || ''))) {
        await restoreImportedEntries(entry.entries);
        panelToast('已撤销导入');
        load(true);
        if (els.historyMenu && !els.historyMenu.hidden) loadHistory();
      } else {
        // 撤销的是别的操作（期间又打了点等）：不动导入明细，按普通撤销处理
        panelToast('已撤销' + (r.reason ? '：' + r.reason : ''));
        load(true);
      }
      return;
    }
    // 页面没有对应步骤：只还原导入明细
    if (entry.entries && entry.entries.length) {
      await restoreImportedEntries(entry.entries);
      panelToast('已撤销导入');
      load(true);
      if (els.historyMenu && !els.historyMenu.hidden) loadHistory();
    } else {
      panelToast('没有可撤销的导入');
    }
  }

  // ─── 数据加载 ───────────────────────────────
  async function load(force) {
    const mySeq = ++loadSeq;
    let res;
    try { res = await execInPage(fnGetLogs, [force ? '' : lastVersion]); } catch (e) { res = null; }
    if (mySeq !== loadSeq) return true;
    clearTimeout(loadRetryTimer);
    // 页面切换 / 导航瞬间可能取不到（脚本暂时不可用）：保留当前列表、稍后重试，不清空
    if (!res) {
      loadRetryTimer = setTimeout(() => { try { load(false); } catch (e) { } }, 250);
      return false;
    }
    const settings = await getSettings();
    if (mySeq !== loadSeq) return true;   // 已有更新的请求：丢弃旧结果（避免旧页面覆盖新页面）
    if (res && res.baseURL) {
      try {
        const u = new URL(res.baseURL);
        if (/^https?:$/.test(u.protocol)) { curOrigin = u.origin; curHost = u.hostname; }
      } catch (e) { }
    }
    const onDefault = isDefaultHost(res && res.host);
    const active = !!(res && res.host) && Array.isArray(settings.activeHosts) && settings.activeHosts.indexOf(res.host) !== -1;
    // v2.0：面板是否可用取决于「日志记录」开关（与视频控制栏开关互不影响）
    const logOn = settings.logEnabled !== false;
    const valid = !!(res && res.host) && logOn && (onDefault || active);
    if (els.togAll) els.togAll.checked = !onDefault && active;
    if (els.setRowAll) els.setRowAll.hidden = onDefault;
    // 在线广告是芒果TV专属功能：其他站点不显示这个开关
    if (els.togAds) {
      const row = els.togAds.closest('.set-row');
      if (row) row.hidden = !isMgtv(res && res.host);
    }
    // 时间码显示回避：未手动设置过时按站点默认（芒果TV开、其他站点关）
    // 百度网盘：页面端强制不回避，这里的开关置灰并说明（其他站点仍按设置）
    const onBaidu = /^(pan|yun)\.baidu\.com$/.test((res && res.host) || '');
    if (els.togAvoid) {
      els.togAvoid.checked = onBaidu ? false
        : (settings.avoidTimecode === undefined ? isMgtv(res && res.host) : settings.avoidTimecode !== false);
      els.togAvoid.disabled = onBaidu;
      const row = els.togAvoid.closest('.set-row');
      if (row) row.title = onBaidu ? '百度网盘上固定不回避（站点自身没有会挡住时间码的悬浮 UI）' : '';
    }
    // 打点自动截图功能已移除（打点不再自动截图）
    if (els.err) {
      els.err.innerHTML = settings.logEnabled === false
        ? '日志记录已关闭<br>点击右上角设置按钮重新开启'
        : '请在芒果TV视频页面打开此面板<br>或开启「应用于当前网页」';
    }
    setVisible(valid);
    pageValid = valid;
    if (res.unsaved && !warnedUnsaved) panelToast('日志尚未保存，请先导出备份');
    warnedUnsaved = !!res.unsaved;
    if (els.pageTitle) {
      const t = (res && res.title) || '';
      // 标题编辑中不打断显隐，避免输入框与标题同时出现
      if (document.querySelector('.pg-title-edit')) {
        els.pageTitle.textContent = t;
      } else if (t) {
        els.pageTitle.textContent = t;
        els.pageTitle.title = t;
        els.pageTitle.hidden = false;
      } else {
        els.pageTitle.hidden = true;
      }
    }
    // 页面变化（换集 / 换页）：即使记录内容相同也要重新载入（标题、边界态、勾选都跟着换）
    if (res.unchanged) return true;
    const baseNow = (res.baseURL || '') + '|' + (res.videoKey || '');
    const pageChanged = !!baseNow && lastBaseURL !== null && baseNow !== lastBaseURL;

    if (!valid) return false;
    const sig = res.version || JSON.stringify(res.logs);
    if (!force && !pageChanged && sig === lastSig) return true;
    // 备注 / 标题 / 时间码编辑中：跳过本轮刷新，避免重建列表销毁输入框打断编辑（保存后下一轮自动同步）
    if (!force && document.querySelector('.note-edit:not([hidden])')) return true;
    if (!force && document.querySelector('.pg-title-edit')) return true;
    if (!force && document.querySelector('.tc-edit')) return true;
    if (pageChanged) { sel.io.clear(); sel.mk.clear(); }
    lastBaseURL = baseNow;
    lastVersion = res.version || '';
    lastSig = sig;
    // 圆点小玩法：记录数变化时脉冲一下（首次加载不算）
    const recCount = (res.logs && res.logs.marks ? res.logs.marks.length : 0) + (res.logs && res.logs.inOut ? res.logs.inOut.length : 0);
    const firstLoad = lastRecCount === null || pageChanged;
    if (!firstLoad && recCount !== lastRecCount) brandBump();
    lastRecCount = recCount;
    // 数据变化时按记录指纹保留仍存在的选中项，避免轮询刷新打断勾选
    const prev = logs;
    logs = res.logs || { inOut: [], marks: [] };
    baseURL = res.baseURL || '';
    keepSelection(prev);
    // 新增的标记 / 片段：2 秒高亮 + 自动滚动定位（参考批量截图/录制的高亮）
    const newRecs = [];
    if (!firstLoad) {
      const oldMk = new Set((prev.marks || []).map(fpMark).filter(Boolean));
      const oldIo = new Set((prev.inOut || []).map(fpIO).filter(Boolean));
      (logs.marks || []).forEach((m, i) => { if (!oldMk.has(fpMark(m))) newRecs.push({ type: 'mk', idx: i }); });
      (logs.inOut || []).forEach((u, i) => { if (!oldIo.has(fpIO(u))) newRecs.push({ type: 'io', idx: i }); });
    }
    render();
    if (newRecs.length) flashNewRecords(newRecs);
    // 历史菜单打开期间记录变化（打点 / 删除）时同步刷新列表
    if (els.historyMenu && !els.historyMenu.hidden) loadHistory();
    return true;
  }

  // 记录指纹：以时间码与时刻定位记录（备注 / 颜色等可变字段不参与匹配）
  function fpMark(m) {
    return m && m.tc != null ? 'mk:' + m.tc + ':' + (m.time != null ? m.time.toFixed(3) : '') : '';
  }
  function fpIO(u) {
    return u && u.inTC != null
      ? 'io:' + u.inTC + ':' + (u.inTime != null ? u.inTime.toFixed(3) : '') + ':' + (u.outTime != null ? u.outTime.toFixed(3) : '')
      : '';
  }
  function keepSelection(prev) {
    const oldIo = new Set([...sel.io].map(i => prev.inOut[i]).filter(Boolean).map(fpIO));
    const oldMk = new Set([...sel.mk].map(i => prev.marks[i]).filter(Boolean).map(fpMark));
    sel.io = new Set(logs.inOut.map((u, i) => (oldIo.has(fpIO(u)) ? i : -1)).filter(i => i >= 0));
    sel.mk = new Set(logs.marks.map((m, i) => (oldMk.has(fpMark(m)) ? i : -1)).filter(i => i >= 0));
  }

  function setVisible(valid) {
    if (els.wrap) els.wrap.hidden = !valid;
    if (els.footer) els.footer.hidden = !valid;
    if (els.searchBar) els.searchBar.hidden = !valid || (!searchOpen && !noteQuery);
    if (els.err) els.err.hidden = valid;
  }

  // ─── 渲染 ───────────────────────────────────
  // 备注搜索：仅按备注文本过滤列表（大小写不敏感），记录与勾选状态都不受影响
  let noteQuery = '';
  function noteMatch(note) {
    if (!noteQuery) return true;
    return String(note || '').toLowerCase().indexOf(noteQuery) !== -1;
  }
  // 颜色筛选只对标记点生效（片段没有颜色）
  function colorMatch(m) {
    if (!colorQuery.size) return true;
    return markColors(m).some(c => colorQuery.has(c));
  }
  function filteredIdx(kind) {
    const arr = kind === 'io' ? logs.inOut : logs.marks;
    return arr.map((r, i) => {
      if (!r) return -1;
      if (kind === 'mk' && !colorMatch(r)) return -1;
      return noteMatch(r.note) ? i : -1;
    }).filter(i => i >= 0);
  }
  function matchCount() {
    return filteredIdx('mk').length + filteredIdx('io').length;
  }
  // 备注文本 → 可安全插入的 HTML：搜索命中的片段包进 <mark> 高亮（逐段转义，防 XSS）
  function noteHTML(text) {
    const src = String(text == null ? '' : text);
    if (!noteQuery) return esc(src);
    const lower = src.toLowerCase();
    let out = '', from = 0;
    for (let at = lower.indexOf(noteQuery); at >= 0; at = lower.indexOf(noteQuery, from)) {
      out += esc(src.slice(from, at)) + '<mark class="hl">' + esc(src.slice(at, at + noteQuery.length)) + '</mark>';
      from = at + noteQuery.length;
      if (!noteQuery.length) break;
    }
    return out + esc(src.slice(from));
  }

  // 列表滚动容器：弹窗只有一条列表（mkList === ioList），侧边栏两条
  function listScrollers() {
    const out = [];
    [els.mkList, els.ioList].forEach(el => { if (el && out.indexOf(el) < 0) out.push(el); });
    return out;
  }
  // 滚动位置快照 / 还原：render() 会整表重建（list.innerHTML = ''），重建过程会让滚动容器
  // 的滚动位置被浏览器重新计算 —— 表现为「保存备注后列表跳一下」（每秒轮询刷新即触发）。
  // 重建前后按像素还原，用户当前浏览的位置就不会动。
  function anchorScroll() {
    const snap = listScrollers().map(el => [el, el.scrollTop, el.scrollLeft]);
    return () => snap.forEach(s => {
      if (s[0].scrollTop !== s[1]) s[0].scrollTop = s[1];
      if (s[0].scrollLeft !== s[2]) s[0].scrollLeft = s[2];
    });
  }

  function render() {
    const restoreScroll = anchorScroll();
    updateSearchBar();
    els.mkList.classList.add('cards');
    if (els.ioList === els.mkList) {
      if (show === 'mk') renderMarks(els.mkList);
      else renderIO(els.ioList);
    } else {
      els.ioList.classList.add('cards');
      renderMarks(els.mkList);
      renderIO(els.ioList);
    }
    updateSel();
    restoreScroll();
    if (batchHi) paintBatchHi();   // 列表重建后保持批量高亮
  }

  // 新增记录高亮 + 定位：弹窗只有一个列表时先切到对应页签；高亮 2 秒后自动消失
  function flashNewRecords(list) {
    try {
      const hasTabs = !!document.getElementById('tabs');
      if (hasTabs && list.length) {
        const hasMk = list.some(x => x.type === 'mk');
        const hasIo = list.some(x => x.type === 'io');
        if (show === 'mk' && !hasMk && hasIo) setTab('io');
        else if (show === 'io' && !hasIo && hasMk) setTab('mk');
        // 高亮当前页签里能看到的
        document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === show));
      }
      setTimeout(() => {
        const rows = [];
        list.forEach(x => {
          const attr = x.type === 'mk' ? 'mk' : 'io';
          const row = document.querySelector('.row[data-' + attr + '="' + x.idx + '"]');
          if (row) rows.push(row);
        });
        if (!rows.length) return;
        rows.forEach(r => {
          r.classList.add('run');
          r.classList.add('newly');
          clearTimeout(r.__newFlash);
          r.__newFlash = setTimeout(() => { try { r.classList.remove('run'); r.classList.remove('newly'); } catch (e) { } }, 2000);
        });
        try { rows[rows.length - 1].scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { }
      }, 40);
    } catch (e) { }
  }

  function setTab(t) {
    show = t;
    render();
    // 切标签页要的是一个全新的列表：回到顶部（render 的滚动还原只服务于「刷新不跳动」）
    listScrollers().forEach(el => { el.scrollTop = 0; });
  }

  function noteLineHTML(hasNote) {
    return '<span class="note-line"' + (hasNote ? '' : ' hidden') + '>' +
      '<span class="note-text"></span>' +
      '<textarea class="note-edit" rows="1" spellcheck="false" hidden></textarea>' +
      '</span>';
  }

  // 渲染时的「序号 → 记录指纹」：批量开始前用它把过期的勾选序号校正到当前 logs，
  // 避免轮询刷新后序号错位（会表现为「跳错位置 / 文件名没备注」）
  const renderFp = { mk: new Map(), io: new Map() };
  function fpKey(type, rec) {
    const f = fpOf(type, rec);
    if (!f) return '';
    return type === 'mk'
      ? String(f.tc || '') + '@' + String(f.time)
      : String(f.inTC || '') + '@' + String(f.inTime) + '>' + String(f.outTime);
  }
  function renderMarks(list) {
    renderFp.mk.clear();
    if (!logs.marks.length) { list.innerHTML = '<div class="empty">暂无标记点记录</div>'; return; }
    const idxs = filteredIdx('mk');
    if (!idxs.length) { list.innerHTML = '<div class="empty">' + esc(noMatchText('标记点')) + '</div>'; return; }
    list.innerHTML = '';
    idxs.forEach(i => {
      const m = logs.marks[i];
      const row = document.createElement('div');
      row.className = 'row' + (sel.mk.has(i) ? ' sel' : '');
      row.dataset.mk = i;
      renderFp.mk.set(i, fpKey('mk', m));
      row.innerHTML =
        '<input type="checkbox" class="chk"' + (sel.mk.has(i) ? ' checked' : '') + '>' +
        '<span class="idx">' + seqNo(i) + '</span>' +
        // esc() 转义：tc 来自页面 localStorage（mpp_logs），恶意站点页面脚本可注入任意内容，
        // 未转义会在扩展面板上下文执行（存储型 XSS → 扩展权限提升）
        '<span class="tc mk">' + esc(m.tc) + '</span>' +
        // 小按钮：把这条标记的时间码改成「当前播放的时间码」（画面停在哪儿就用哪儿）
        '<button type="button" class="tc-sync" data-sync="' + i + '" title="用当前播放的时间码替换这条记录的时间码">' +
          '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13.5 2.5v3.2h-3.2"/></svg>' +
        '</button>' +
        '<span class="mk-colors">' + MARK_COLORS.map(([name, v]) =>
          '<span class="mc-dot' + (markColors(m).indexOf(v) >= 0 ? ' on' : '') + '" data-c="' + v + '" data-n="' + name + '" data-on="' + (markColors(m).indexOf(v) >= 0 ? '1' : '0') + '" style="--dc:' + v + '" title="' + (markColors(m).indexOf(v) >= 0 ? '取消' : '选择') + name + '色（可多选）" aria-pressed="' + (markColors(m).indexOf(v) >= 0 ? 'true' : 'false') + '"></span>'
        ).join('') + '</span>' +
        noteLineHTML(!!m.note);
      list.appendChild(row);
    });
  }

  function renderIO(list) {
    renderFp.io.clear();
    if (!logs.inOut.length) { list.innerHTML = '<div class="empty io">暂无入点到出点记录</div>'; return; }
    const idxs = filteredIdx('io');
    if (!idxs.length) { list.innerHTML = '<div class="empty io">' + esc(noMatchText('片段')) + '</div>'; return; }
    list.innerHTML = '';
    idxs.forEach(i => {
      const u = logs.inOut[i];
      const row = document.createElement('div');
      row.className = 'row' + (sel.io.has(i) ? ' sel' : '');
      row.dataset.io = i;
      renderFp.io.set(i, fpKey('io', u));
      row.innerHTML =
        '<input type="checkbox" class="chk"' + (sel.io.has(i) ? ' checked' : '') + '>' +
        '<span class="idx">' + seqNo(i) + '</span>' +
        // esc() 转义：时间码字段来自页面 localStorage，防存储型 XSS
        // 入点 / 出点各自带一个「用当前播放时间码替换」按钮：悬停该时间码时出现在它右侧；
        // 时间码区放在可裁切的容器里，挤不下时右侧淡出，时长固定在行尾
        '<span class="io-main">' +
          '<span class="tcw"><span class="tc in">' + esc(u.inTC) + '</span>' +
            '<button type="button" class="tc-sync" data-field="in" title="用当前播放的时间码替换入点"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13.5 2.5v3.2h-3.2"/></svg></button></span>' +
          '<span class="sep">&rarr;</span>' +
          '<span class="tcw"><span class="tc out">' + esc(u.outTC) + '</span>' +
            '<button type="button" class="tc-sync" data-field="out" title="用当前播放的时间码替换出点"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M13.5 2.5v3.2h-3.2"/></svg></button></span>' +
        '</span>' +
        '<span class="dur">' + fmtDur(durOf(u)) + 's</span>' +
        noteLineHTML(!!u.note);
      list.appendChild(row);
    });
  }
  // 无匹配时的空列表文案：说清是按什么筛掉的（备注关键词 / 颜色）
  function noMatchText(kindName) {
    const bits = [];
    if (noteQuery) bits.push('备注含「' + noteQuery + '」');
    if (colorQuery.size) bits.push('颜色为' + [...colorQuery].map(colorName).filter(Boolean).join('/'));
    return bits.length ? '没有' + bits.join('且') + '的' + kindName : '没有匹配的' + kindName;
  }

  function updateSel() {
    const n = sel.mk.size + sel.io.size;
    if (els.selCount) els.selCount.textContent = '已选' + n + '条记录';
  if (els.btnMatchNotes) els.btnMatchNotes.disabled = n === 0;
  if (els.btnClear) els.btnClear.disabled = n === 0;
    if (els.btnExport) els.btnExport.disabled = n === 0;
    // 计时：已选中的片段（入点到出点）总时长；没有勾选也显示「共0s」
    if (els.sumIo) {
      const selIo = logs.inOut.filter((u, i) => sel.io.has(i));
      const dur = selIo.reduce((a, u) => a + (u.outTime - u.inTime), 0);
      const zero = !selIo.length || !(dur > 0);
      els.sumIo.textContent = '共' + (zero ? '0' : fmtDur(dur)) + 's';
      // 时长为 0 时颜色 / 字重与「已选0条记录」一致（不高亮成橙色）
      els.sumIo.classList.toggle('zero', zero);
      if (els.sumSep) els.sumSep.hidden = true;
    }
    // 「全选」高亮按当前可见（搜索过滤后）的记录判断
    document.querySelectorAll('.sec-head .tag').forEach(tag => {
      const key = tag.dataset.set === 'io' ? 'io' : 'mk';
      const vis = filteredIdx(key);
      tag.classList.toggle('all-sel', vis.length > 0 && vis.every(i => sel[key].has(i)));
    });
    updateNoteLines();
  }

  // ─── 备注搜索（关键词 + 标记颜色筛选）────────
  let searchOpen = false;
  let colorQuery = new Set();          // 选中的颜色（hex）；空集 = 不按颜色筛
  function isFiltering() { return !!noteQuery || colorQuery.size > 0; }
  function filterSummary() {
    const bits = [];
    if (noteQuery) bits.push('备注「' + noteQuery + '」');
    if (colorQuery.size) bits.push([...colorQuery].map(colorName).filter(Boolean).join('/') + '色');
    return bits.join(' + ');
  }
  function updateSearchBar() {
    const on = isFiltering();
    if (els.searchBar) els.searchBar.hidden = !on && !searchOpen;
    if (els.searchHit) {
      const n = matchCount();
      els.searchHit.textContent = on ? (n ? '匹配 ' + n + ' 条' : '无匹配') : '';
    }
    if (els.btnSearch) els.btnSearch.classList.toggle('on', on);
    // 搜索时，标记 / 片段右侧「全选」上的数字改成搜索结果数（点击全选选中的就是这批）
    if (els.cntMk) els.cntMk.textContent = on ? filteredIdx('mk').length : logs.marks.length;
    if (els.cntIo) els.cntIo.textContent = on ? filteredIdx('io').length : logs.inOut.length;
  }
  // 颜色筛选圆点（在搜索输入框内部靠右）：按当前选中态刷新高亮
  function syncColorChips() {
    if (!els.searchColors) return;
    els.searchColors.querySelectorAll('.sc-dot').forEach(d => {
      d.classList.toggle('on', colorQuery.has(d.dataset.c));
    });
  }
  function openSearch(open) {
    searchOpen = open;
    if (els.searchBar) els.searchBar.hidden = !open && !noteQuery;
    if (open && els.searchIn) { els.searchIn.focus(); els.searchIn.select(); }
    if (!open && isFiltering()) {
      noteQuery = ''; colorQuery.clear();
      if (els.searchIn) els.searchIn.value = '';
      syncColorChips();
      render();
    } else if (!open) {
      syncColorChips();
      updateSearchBar();
    }
  }
  function clearSearch() {
    noteQuery = ''; colorQuery.clear();
    if (els.searchIn) els.searchIn.value = '';
    syncColorChips();
    render();
  }
  function bindSearch() {
    if (els.btnSearch) els.btnSearch.addEventListener('click', () => openSearch(els.searchBar ? els.searchBar.hidden : true));
    // 颜色筛选圆点（搜索输入框内部靠右）：按 MARK_COLORS 生成，避免两个页面各写一份
    // 再点一次即取消该颜色，因此不需要「清除」按钮
    if (els.searchColors && !els.searchColors.querySelector('.sc-dot')) {
      els.searchColors.innerHTML = MARK_COLORS.map(([name, v]) =>
        '<span class="sc-dot" data-c="' + v + '" style="--dc:' + v + '" title="只看' + name + '色标记点（再点取消）"></span>'
      ).join('');
      els.searchColors.addEventListener('click', e => {
        const dot = e.target.closest('.sc-dot');
        if (!dot) return;
        const c = dot.dataset.c;
        if (colorQuery.has(c)) colorQuery.delete(c); else colorQuery.add(c);
        syncColorChips();
        render();
      });
    }
    syncColorChips();
    if (els.searchIn) {
      let searchTimer;
      els.searchIn.addEventListener('input', () => {
        noteQuery = els.searchIn.value.trim().toLowerCase();
        clearTimeout(searchTimer);
        searchTimer = setTimeout(render, 100);
      });
      els.searchIn.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); openSearch(false); }
        else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); clearTimeout(searchTimer); render(); els.searchIn.blur(); }
        if (e.isComposing) return;
      });
    }
    if (els.searchClear) els.searchClear.addEventListener('click', () => {
      // 搜索栏为空（也没选颜色）时，× 直接关掉搜索栏；有内容时先清空内容
      const empty = !els.searchIn || !els.searchIn.value.trim();
      if (empty && !colorQuery.size) { openSearch(false); return; }
      clearSearch();
      if (els.searchIn) els.searchIn.focus();
    });
  }

  // ─── 打点备注：有备注的记录始终展示；选中单条时显示其备注行（可编辑）──
  function updateNoteLines() {
    document.querySelectorAll('.note-line').forEach(el => {
      const row = el.closest('.row');
      if (!row) return;
      // 备注与时间码左对齐（序号宽度不定，需实测行内偏移）
      const tc = row.querySelector('.tc');
      if (tc) {
        const padL = parseFloat(getComputedStyle(row).paddingLeft) || 0;
        el.style.marginLeft = (tc.getBoundingClientRect().left - row.getBoundingClientRect().left - padL) + 'px';
      }
      const isMk = row.dataset.mk !== undefined;
      const idx = parseInt(isMk ? row.dataset.mk : row.dataset.io, 10);
      const rec = isMk ? logs.marks[idx] : logs.inOut[idx];
      const hasNote = !!(rec && rec.note);
      // 正在编辑这一行的备注时不要把它藏起来（否则输入会突然被打断）
      const editingHere = !!el.querySelector('.note-edit:not([hidden])');
      el.hidden = !hasNote && !editingHere;
      const text = el.querySelector('.note-text');
      if (text) {
        // 搜索命中处高亮（noteHTML 内部已逐段转义）
        text.innerHTML = hasNote ? noteHTML(rec.note) : '添加备注…';
        text.classList.toggle('empty', !hasNote);
      }
      const edit = el.querySelector('.note-edit');
      // 正在编辑的输入框不被覆写，避免选中态变化时清空已输入内容
      if (edit && edit !== document.activeElement) edit.value = rec ? (rec.note || '') : '';
    });
    if (sel.mk.size + sel.io.size !== 1) return;
    let idx = -1, type = '';
    if (sel.mk.size === 1) { idx = [...sel.mk][0]; type = 'mk'; }
    else if (sel.io.size === 1) { idx = [...sel.io][0]; type = 'io'; }
    else return;
    const target = type === 'mk' ? els.mkList : els.ioList;
    const row = target.querySelector('.row[data-' + type + '="' + idx + '"]');
    if (!row) return;
    const line = row.querySelector('.note-line');
    if (!line) return;
    const rec = type === 'mk' ? logs.marks[idx] : logs.inOut[idx];
    if (!rec) return;
    line.hidden = false;
    const text = line.querySelector('.note-text');
    if (text) {
      text.innerHTML = rec.note ? noteHTML(rec.note) : '添加备注…';
      text.classList.toggle('empty', !rec.note);
    }
    const edit = line.querySelector('.note-edit');
    if (edit) edit.value = rec.note || '';
  }

  // 多行备注：输入时按内容自动增高（保留手动拖拽改高的余地）。
  // scrollHeight 不含上下边框，需加上边框高度，否则内容溢出 2px 触发内部滚动条，
  // 滚动条挤窄文本宽度导致换行点变化，编辑与完成状态行数不一致。
  function growEdit(edit) {
    edit.style.height = 'auto';
    const extra = (edit.offsetHeight - edit.clientHeight) || 2;
    edit.style.height = Math.max(18, edit.scrollHeight + extra) + 'px';
  }
  function enterNoteEdit(edit) {
    const text = edit.parentElement.querySelector('.note-text');
    if (text) {
      // 进入编辑态时与展示文本同高，避免布局跳动（多行备注也不会塌缩成一行）
      edit.style.height = Math.max(18, text.getBoundingClientRect().height) + 'px';
      text.hidden = true;
    }
    delete edit.dataset.committing;
    edit.hidden = false;
    edit.focus();
    try { edit.setSelectionRange(edit.value.length, edit.value.length); } catch (e) { }
  }
  function cancelNoteEdit(edit) {
    const text = edit.parentElement.querySelector('.note-text');
    edit.hidden = true;
    if (text) text.hidden = false;
    // 编辑态曾把显示文本写成纯文本：取消 / 结束后恢复成带搜索高亮的样子
    updateNoteLines();
  }
  function commitNoteEdit(edit) {
    // 防重提交：Enter 后失焦会再触发一次 blur 保存，跳过避免用旧值覆盖已存内容
    if (edit.dataset.committing) return;
    const line = edit.closest('.note-line');
    const row = line && line.closest('.row');
    if (!row) return;
    const isMk = row.dataset.mk !== undefined;
    const idx = parseInt(isMk ? row.dataset.mk : row.dataset.io, 10);
    const rec = isMk ? logs.marks[idx] : logs.inOut[idx];
    const val = edit.value.trim();
    // rec 拿不到（列表刚好被刷新过）：放开标记、提示重试，不能把输入框卡死在「提交中」
    if (!rec) { delete edit.dataset.committing; panelToast('记录已变化，请重新点击备注再保存'); return; }
    edit.dataset.committing = '1';
    const clear = () => { delete edit.dataset.committing; };
    execInPage(fnSetNote, [isMk ? 'mk' : 'io', idx, val, fpOf(isMk ? 'mk' : 'io', rec)]).then(ok => {
      if (!ok) {
        // 保存失败：恢复输入内容、停留编辑态，并明确提示（不再静默失败）
        edit.value = val;
        clear();
        panelToast('备注保存失败，请重试');
        return;
      }
      if (val) rec.note = val; else delete rec.note;
      clear();
      // 原地更新显示，不重建整表（避免打断勾选等其他交互）
      cancelNoteEdit(edit);
      updateNoteLines();
    }).catch(() => {
      edit.value = val;
      clear();
      panelToast('备注保存失败，请重试');
    });
  }

  // ─── 侧边栏：折叠 + 标题点击全选 ─────────────
  function bindCollapse() {
    document.querySelectorAll('.collapse').forEach(btn => {
      btn.addEventListener('click', () => {
        const sec = btn.closest('.card') || btn.closest('section');
        if (!sec) return;
        sec.classList.toggle('collapsed');
        if (sec.classList.contains('collapsed')) {
          const other = sec.id === 'mk-sec'
            ? document.getElementById('io-sec')
            : document.getElementById('mk-sec');
          if (other) other.classList.remove('collapsed');
        }
      });
    });
  }

  function bindSelectAll() {
    document.querySelectorAll('.sec-head .tag').forEach(tag => {
      tag.addEventListener('click', () => {
        const key = tag.dataset.set === 'io' ? 'io' : 'mk';
        const total = key === 'io' ? logs.inOut.length : logs.marks.length;
        const allSel = total > 0 && sel[key].size === total;
        sel[key] = allSel ? new Set() : new Set(Array.from({ length: total }, (_, i) => i));
        render();
      });
    });
  }

  // 右键双击时间码：就地编辑（Enter 保存 / Esc 取消），保存后刷新列表
  function openTimeEdit(tcEl, isMk, idx, field) {
    if (!tcEl || tcEl.querySelector('.tc-edit')) return;
    const rec = isMk ? logs.marks[idx] : logs.inOut[idx];
    if (!rec) return;
    const cur = isMk ? rec.tc : (field === 'out' ? rec.outTC : rec.inTC);
    tcEl.style.position = 'relative';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'tc-edit';
    inp.spellcheck = false;
    inp.value = cur || '';
    inp.title = '修改时间码，Enter 保存，Esc 取消（支持 hh:mm:ss:ff / mm:ss:ff / mm:ss，或紧凑写法 hhmmssff / mmssff / mmss；中英文冒号、有无分隔符都可以）';
    tcEl.appendChild(inp);
    inp.focus();
    try { inp.select(); } catch (e) { }
    let done = false;
    const finish = save => {
      if (done) return;
      done = true;
      const val = inp.value.trim();
      if (inp.parentElement) inp.parentElement.removeChild(inp);
      if (!save || !val) return;
      execInPage(fnGetFps).catch(() => 25).then(fps => {
        const F = fps || 25;
        const apply = sec => execInPage(fnSetTime, [isMk ? 'mk' : 'io', idx, field, sec, fpOf(isMk ? 'mk' : 'io', rec)]).then(ok => {
          if (ok) { panelToast('已更新时间码'); load(true); }
          else panelToast('时间码更新失败，请刷新面板后重试');
        });
        const a = analyzeTcInput(val, F);
        if (a && !a.ok) { panelToast('无法识别的时间码：' + val); return; }
        if (a && a.ambiguous) {
          // 6 位紧凑写法：让用户确认是 时:分:秒 还是 分:秒:帧
          return chooseTcForm({ raw: val, options: a.options, fps: F }).then(o => o ? apply(o.sec) : null);
        }
        const sec = a ? a.sec : parseTcInput(val, F);
        if (sec == null) { panelToast('无法识别的时间码：' + val); return; }
        return apply(sec);
      }).catch(() => { });
    };
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.isComposing) return;   // 中文输入法组词中不拦截
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
    inp.addEventListener('click', e => e.stopPropagation());
    inp.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); });
  }

  // ─── 批量截图 / 录制：焦点在面板时按 S / R，对勾选的记录依次执行 ───
  let batchActive = false;   // 批量任务进行中（进行时面板内按 Esc 取消）
  let batchPoll = null;
  let batchPollState = null; // 批量进度轮询（高亮 / 自动滚动）
  let batchItems = [];       // 本次批量的条目（与页面端 items 同序，带 rowIdx / type）
  let batchHi = null;        // 当前高亮的记录：{ type:'mk'|'io', idx }

  // 批量进行中：把「正在处理的那条」在列表里高亮，并滚动到可见区域
  function clearBatchHi() {
    batchHi = null;
    document.querySelectorAll('.row.run').forEach(r => r.classList.remove('run'));
  }
  function paintBatchHi() {
    document.querySelectorAll('.row.run').forEach(r => r.classList.remove('run'));
    if (!batchHi) return;
    const sel = batchHi.type === 'mk'
      ? '#mk-list .row[data-mk="' + batchHi.idx + '"]'
      : '#io-list .row[data-io="' + batchHi.idx + '"]';
    const row = document.querySelector(sel);
    if (!row) return;
    row.classList.add('run');
    // 自动滚动：block:'nearest' 只滚最近的滚动容器，且已在视野内时不动
    try { row.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { }
  }
  function setBatchHi(type, idx) {
    batchHi = (type && idx >= 0) ? { type: type, idx: idx } : null;
    paintBatchHi();
  }
  // 任务是否结束：优先用 batchRun 的返回结果，兜底轮询页面端 batchBusy
  // （executeScript 对 Promise 返回值是否等待由浏览器决定，轮询保证状态一定收敛）
  function batchEnded(isShot, r) {
    if (!batchActive) return;
    batchActive = false;
    if (batchPoll) { clearInterval(batchPoll); batchPoll = null; }
    if (batchPollState) { clearInterval(batchPollState); batchPollState = null; }
    clearBatchHi();
    batchItems = [];
    if (r && r.reason === 'cancelled') {
      panelToast('已取消批量' + (isShot ? '截图' : '录制') + '（已完成 ' + (r.done || 0) + ' 条）');
    }
  }
  function startBatchWatch(isShot) {
    if (batchPoll) { clearInterval(batchPoll); batchPoll = null; }
    if (batchPollState) { clearInterval(batchPollState); batchPollState = null; }
    // 250ms 轮询一次批量进度：当前第几条 → 高亮并滚动到可见
    batchPollState = setInterval(() => {
      if (!batchActive) return;
      execInPage(fnBatchState, []).then(st => {
        if (!st || !st.busy) return;
        const it = batchItems[st.i];
        if (!it || it.rowIdx == null) return;
        if (batchHi && batchHi.type === it.type && batchHi.idx === it.rowIdx) return;   // 没变就不重绘
        setBatchHi(it.type, it.rowIdx);
      }).catch(() => { });
    }, 250);
    const startedAt = Date.now();
    batchPoll = setInterval(() => {
      // 起始 1.2s 内不判空：注入尚未落地时页面端 batchRunning 仍是 false
      if (Date.now() - startedAt < 1200) return;
      execInPage(fnBatchBusy, []).then(busy => { if (!busy) batchEnded(isShot, null); }).catch(() => { });
    }, 1000);
  }
  // 是否有「可见的」弹窗：确认弹窗元素常驻 DOM（关闭只是 hidden=true），
  // 必须过滤掉不可见元素——否则用过一次确认弹窗后，批量快捷键会永远被拦住
  function isDialogOpen() {
    const masks = document.querySelectorAll('.mpp-mask');
    for (let i = 0; i < masks.length; i++) if (!masks[i].hidden) return true;
    return false;
  }
  // 是否正在文本输入：只有文本类输入框 / 文本域 / 可编辑区域才让出快捷键。
  // 复选框、单选框（记录行勾选框）获得焦点时 S / R / Esc 仍应生效
  function isTextEntry(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag !== 'INPUT') return false;
    const type = String(el.type || 'text').toLowerCase();
    return type !== 'checkbox' && type !== 'radio' && type !== 'button' && type !== 'submit';
  }

  // 组装批量条目：先刷新一次记录（避免用到轮询前的旧数据），再按渲染时指纹校正序号。
  // 每条都带上 note / tc —— 页面端据此命名，不再靠「时刻 ±0.02s 匹配备注」这套易失效的逻辑。
  function buildBatchItems(isShot, idxs, fpSnap) {
    // 指纹必须在「按下 S/R 的那一刻」取（由调用方传入）：确认弹窗期间页面可能插入/删除记录，
    // 等 build 时再取 renderFp 就会拿到刷新后的映射，批量会作用到别的记录上
    const fpMap = fpSnap || new Map(isShot ? renderFp.mk : renderFp.io);
    return load(true).catch(() => { }).then(() => {
      const items = [];
      let lost = 0;
      idxs.forEach(i => {
        const want = fpMap.get(i) || '';
        const arr = isShot ? logs.marks : logs.inOut;
        let rec = arr[i];
        if (!want || !rec || fpKey(isShot ? 'mk' : 'io', rec) !== want) {
          // 序号已过期：在当前记录里按指纹找回来（找不到就跳过这一条）
          const j = arr.findIndex(x => fpKey(isShot ? 'mk' : 'io', x) === want);
          if (j < 0) { lost++; return; }
          rec = arr[j];
        }
        if (!rec) { lost++; return; }
        const rowIdx = arr.indexOf(rec);   // 记录在当前列表里的下标（高亮用）
        if (isShot) {
          if (rec.time == null) { lost++; return; }
          items.push({ type: 'mk', time: rec.time, note: rec.note || '', tc: rec.tc || '', rowIdx: rowIdx });
        } else {
          if (rec.inTime == null || rec.outTime == null) { lost++; return; }
          items.push({ type: 'io', start: rec.inTime, end: rec.outTime, note: rec.note || '', tc: rec.inTC || '', rowIdx: rowIdx });
        }
      });
      items.sort((a, b) => ((a.type === 'mk' ? a.time : a.start) || 0) - ((b.type === 'mk' ? b.time : b.start) || 0));
      return { items, lost };
    });
  }

  function bindBatchKeys() {
    document.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;   // 放行浏览器组合键
      if (isTextEntry(e.target)) return;                // 输入框内（备注 / 时间码 / 搜索 / 粘贴）不抢键
      // 批量任务进行中：Esc 取消（焦点在面板窗口时页面收不到 Esc）
      if (e.key === 'Escape') {
        if (!batchActive) return;
        e.preventDefault();
        execInPage(fnBatchCancel, []).then(ok => {
          if (ok) panelToast('正在取消批量任务…');
        }).catch(() => { });
        return;
      }
      const k = String(e.key || '').toLowerCase();
      if (k !== 's' && k !== 'r') return;
      if (isDialogOpen()) return;   // 有可见弹窗时不触发批量快捷键
      const isShot = k === 's';
      // 批量截图只对标记点生效；批量录制只对片段生效（另一类勾选不参与）
      const kindName = isShot ? '标记点' : '片段';
      const idxs = isShot ? [...sel.mk].sort((a, b) => a - b) : [...sel.io].sort((a, b) => a - b);
      // 此刻的渲染指纹快照（批量时用它定位记录，不受之后刷新影响）
      const fpSnap = new Map(isShot ? renderFp.mk : renderFp.io);
      if (!idxs.length) {
        if (!sel.mk.size && !sel.io.size) return;   // 完全未勾选：不拦截按键
        e.preventDefault();
        panelToast('批量' + (isShot ? '截图' : '录制') + '只对' + kindName + '生效，请勾选' + kindName);
        return;
      }
      e.preventDefault();
      const n = idxs.length;
      // 批量前先确认标题：产出文件名取「标题_时间码_备注」，标题不对整批文件都要改名
      const curTitle = els.pageTitle ? String(els.pageTitle.textContent || '').trim() : '';
      confirmDlgEx('确认对选中的 ' + n + ' 条' + kindName + '依次自动' + (isShot ? '截图' : '录制') + '？', '开始', {
        input: {
          label: '标题（写入文件名）',
          value: curTitle,
          maxLength: 80,
          hint: '文件名格式：标题_时间码_备注；留空则用网页标题'
        }
      }).then(r => {
        if (!r.ok) return;
        const t = String(r.value || '').trim();
        if (t && t !== curTitle) {
          if (els.pageTitle) { els.pageTitle.textContent = t; els.pageTitle.title = t; els.pageTitle.hidden = false; }
          execInPage(fnSetTitle, [t]).catch(() => { });
        }
        buildBatchItems(isShot, idxs, fpSnap).then(built => {
          const items = built.items;
          if (!items.length) { panelToast('选中的' + kindName + '没有可用时间码'); return; }
          if (built.lost) panelToast(built.lost + ' 条已失效，跳过');
          panelToast('已开始批量' + (isShot ? '截图' : '录制') + '（' + items.length + ' 条）· 按 Esc 取消');
          batchItems = items;
          batchActive = true;
          startBatchWatch(isShot);
          execInPage(fnBatchRun, [items, isShot ? 'shot' : 'rec']).then(r => {
            if (r && (r.ok === true || r.ok === false)) batchEnded(isShot, r);
          }).catch(() => { });
        });
      });
    });
    // 面板重新打开时：页面端可能仍在跑批量任务，同步一次状态，使 Esc 仍可取消
    execInPage(fnBatchBusy, []).then(busy => {
      if (busy && !batchActive) { batchActive = true; startBatchWatch(false); }
    }).catch(() => { });
  }

  // ─── 列表交互 ───────────────────────────────
  function bindList(list) {
    if (!list) return;
    list.addEventListener('click', e => {
      // 「用当前播放的时间码替换」小按钮：把该条标记的时间码改成当前画面时刻
      const syncBtn = e.target.closest('.tc-sync');
      if (syncBtn && syncBtn.dataset.field) {
        // 片段：入点 / 出点替换为当前播放时间码（入点必须早于出点）
        const row = e.target.closest('.row');
        if (!row || row.dataset.io === undefined) return;
        const idx = parseInt(row.dataset.io, 10);
        const u = logs.inOut[idx];
        if (!u) return;
        const field = syncBtn.dataset.field === 'out' ? 'out' : 'in';
        const fp = fpOf('io', u);
        execInPage(fnNowTime).then(n => {
          if (!n || typeof n.sec !== 'number' || !isFinite(n.sec)) { panelToast('拿不到当前播放时间'); return; }
          if (field === 'in' && u.outTime != null && n.sec >= u.outTime) { panelToast('入点需早于出点（' + (u.outTC || '') + '）'); return; }
          if (field === 'out' && u.inTime != null && n.sec <= u.inTime) { panelToast('出点需晚于入点（' + (u.inTC || '') + '）'); return; }
          execInPage(fnSetTime, ['io', idx, field, n.sec, fp]).then(ok => {
            if (!ok) { panelToast('时间码更新失败，请刷新面板后重试'); return; }
            panelToast(field === 'in' ? '入点已改为当前时间码' : '出点已改为当前时间码');
            load(true);
          }).catch(() => panelToast('时间码更新失败'));
        }).catch(() => panelToast('拿不到当前播放时间'));
        return;
      }
      if (syncBtn) {
        const row = e.target.closest('.row');
        if (!row || row.dataset.mk === undefined) return;
        const idx = parseInt(row.dataset.mk, 10);
        const m = logs.marks[idx];
        if (!m) return;
        execInPage(fnNowTime).then(n => {
          if (!n || typeof n.sec !== 'number' || !isFinite(n.sec)) { panelToast('拿不到当前播放时间'); return; }
          execInPage(fnSetTime, ['mk', idx, 'time', n.sec, fpOf('mk', m)]).then(ok => {
            if (!ok) { panelToast('时间码更新失败，请刷新面板后重试'); return; }
            panelToast('已改为当前时间码');
            load(true);
          }).catch(() => panelToast('时间码更新失败'));
        }).catch(() => panelToast('拿不到当前播放时间'));
        return;
      }
      const dot = e.target.closest('.mc-dot');
      if (dot) {
        const row = e.target.closest('.row');
        if (!row || row.dataset.mk === undefined) return;
        const idx = parseInt(row.dataset.mk, 10);
        const m = logs.marks[idx];
        if (!m) return;
        const color = dot.dataset.c;
        if (!color) return;
        const cur = markColors(m);
        const on = cur.indexOf(color) >= 0;
        const set = cur.slice();
        if (on) set.splice(set.indexOf(color), 1);
        else set.push(color);
        // 按调色板顺序排序；自定义颜色排在后面
        const palOrder = MARK_COLORS.map(([, v]) => v);
        const ordered = palOrder.filter(v => set.indexOf(v) >= 0).concat(set.filter(v => palOrder.indexOf(v) < 0));
        const next = ordered.length ? ordered : null;
        // 先乐观更新并立即重绘：连续快速点多个颜色时，下一次点击基于最新状态计算，不会丢色
        if (next === null) { delete m.color; delete m.colors; }
        else { m.color = next[0]; m.colors = next; }
        render();
        const name = dot.dataset.n || '';
        const msg = on
          ? (next === null ? '已取消标记颜色' : '已取消' + name + '色（剩' + next.length + '色）')
          : ('已加上' + name + '色（共' + next.length + '色）');
        const fp = fpOf('mk', m);
        const send = () => execInPage(fnSetMarkColor, [idx, next, fp]);
        colorSaveChain = colorSaveChain.then(send, send).then(ok => {
          if (!ok) {
            panelToast('颜色设置失败，请刷新面板后重试');
            try { load(true); } catch (e) { }
            return;
          }
          execInPage(fnToast, [msg]).catch(() => { });
          try { load(false); } catch (e) { }
        }).catch(() => {
          panelToast('颜色设置失败，请刷新面板后重试');
          try { load(true); } catch (e) { }
        });
        return;
      }
      // 备注行：点击进入编辑；输入框区域不触发行的其他行为
      const noteText = e.target.closest('.note-text');
      if (noteText) {
        const edit = noteText.parentElement.querySelector('.note-edit');
        if (edit) enterNoteEdit(edit);
        return;
      }
      if (e.target.closest('.note-line')) return;
      if (e.target.closest('.chk')) return;
      const row = e.target.closest('.row');
      if (!row) return;
      const isMk = row.dataset.mk !== undefined;
      const idx = parseInt(isMk ? row.dataset.mk : row.dataset.io, 10);
      const rec = isMk ? logs.marks[idx] : logs.inOut[idx];
      if (!rec) return;
      const tcEl = e.target.closest('.tc');
      if (tcEl) {
        // 左键单击时间码：跳转到对应时刻（延后 220ms：双击是编辑，不应先跳一下）
        if (tcEl.querySelector('.tc-edit')) return;
        let time;
        if (isMk) time = rec.time;
        else if (tcEl.classList.contains('out')) time = rec.outTime;
        else time = rec.inTime;
        if (time == null || !isFinite(time)) return;
        const key = (isMk ? 'mk' : 'io') + ':' + idx + ':' + (tcEl.classList.contains('out') ? 'out' : 'in');
        if (tcJumpTimer) clearTimeout(tcJumpTimer);
        tcJumpKey = key;
        tcJumpTimer = setTimeout(() => {
          tcJumpTimer = null;
          if (tcJumpKey !== key) return;
          tcJumpKey = '';
          execInPage(fnJump, [time]).catch(() => { });
        }, 220);
        return;
      }
      // 点击记录行其他区域：为该条记录添加 / 编辑备注（原「点击行空白复制时间码」
      // 已改为右键时间码复制）
      const lineEl = row.querySelector('.note-line');
      if (lineEl) {
        lineEl.hidden = false;
        const textEl = lineEl.querySelector('.note-text');
        if (textEl) {
          textEl.textContent = rec.note || '添加备注…';
          textEl.classList.toggle('empty', !rec.note);
        }
        const editEl = lineEl.querySelector('.note-edit');
        if (editEl) {
          editEl.value = rec.note || '';
          enterNoteEdit(editEl);
        }
      }
    });
    // 片段行：悬停出点时把时间码区滑到最右（让出点右侧的替换按钮完整可见），离开后滑回
    list.addEventListener('mouseover', e => {
      const w = e.target.closest('.tcw');
      const m = w && w.parentElement;
      if (!m || !m.classList.contains('io-main')) return;
      requestAnimationFrame(() => {
        const max = m.scrollWidth - m.clientWidth;
        const toEnd = w === m.lastElementChild && max > 1;
        m.classList.toggle('at-end', toEnd);
        m.scrollTo({ left: toEnd ? max : 0, behavior: 'smooth' });
      });
    });
    list.addEventListener('mouseout', e => {
      const m = e.target.closest('.io-main');
      if (!m || (e.relatedTarget && m.contains(e.relatedTarget))) return;
      m.classList.remove('at-end');
      m.scrollTo({ left: 0, behavior: 'smooth' });
    });
    // 右键点击时间码：单击复制紧凑时间码（如 00391214）；双击（同一条时间码
    // 400ms 内两次右键）进入时间码编辑，Enter 保存 / Esc 取消
    let ctxTimer = null, ctxKey = null;
    let tcJumpTimer = null, tcJumpKey = '';
    // 双击左键/右键时间码 → 就地编辑（与右键双击同一入口）
    list.addEventListener('dblclick', e => {
      const tcEl = e.target.closest('.tc');
      if (!tcEl || tcEl.querySelector('.tc-edit')) return;
      const row = tcEl.closest('.row');
      if (!row) return;
      const isMk = row.dataset.mk !== undefined;
      const idx = parseInt(isMk ? row.dataset.mk : row.dataset.io, 10);
      const rec = isMk ? logs.marks[idx] : logs.inOut[idx];
      if (!rec) return;
      const field = isMk ? 'time' : (tcEl.classList.contains('out') ? 'out' : 'in');
      clearTimeout(tcJumpTimer); tcJumpTimer = null; tcJumpKey = '';
      e.preventDefault();
      e.stopPropagation();
      openTimeEdit(tcEl, isMk, idx, field);
    });
    list.addEventListener('contextmenu', e => {
      const tcEl = e.target.closest('.tc');
      if (!tcEl) return;                 // 非时间码区域保留浏览器默认右键菜单
      e.preventDefault();
      const row = tcEl.closest('.row');
      if (!row) return;
      const isMk = row.dataset.mk !== undefined;
      const idx = parseInt(isMk ? row.dataset.mk : row.dataset.io, 10);
      const rec = isMk ? logs.marks[idx] : logs.inOut[idx];
      if (!rec) return;
      const field = isMk ? 'time' : (tcEl.classList.contains('out') ? 'out' : 'in');
      const key = (isMk ? 'mk' : 'io') + ':' + idx + ':' + field;
      // 右键双击 → 编辑该时间码
      if (ctxTimer && ctxKey === key) {
        clearTimeout(ctxTimer); ctxTimer = null; ctxKey = null;
        openTimeEdit(tcEl, isMk, idx, field);
        return;
      }
      ctxKey = key;
      clearTimeout(ctxTimer);
      ctxTimer = setTimeout(() => {
        ctxTimer = null; ctxKey = null;
        const raw = isMk ? rec.tc : (field === 'out' ? rec.outTC : rec.inTC);
        const compact = String(raw).replace(/:/g, '');
        copyText(compact)
          .then(() => execInPage(fnToast, ['已复制时间码 ( ' + compact + ' )']))
          .catch(() => { });
      }, 400);
    });
    list.addEventListener('change', e => {
      const chk = e.target.closest('.chk');
      if (!chk) return;
      const row = chk.closest('.row');
      const isMk = row.dataset.mk !== undefined;
      const idx = parseInt(isMk ? row.dataset.mk : row.dataset.io, 10);
      const set = isMk ? sel.mk : sel.io;
      if (chk.checked) set.add(idx); else set.delete(idx);
      row.classList.toggle('sel', chk.checked);
      updateSel();
    });
    // 备注输入：随内容自动增高
    list.addEventListener('input', e => {
      const edit = e.target.closest('.note-edit');
      if (edit) growEdit(edit);
    });
    // 备注编辑：Enter 保存 / Shift+Enter 换行 / Esc 取消 / 失焦保存
    // Enter 只结束编辑并保存，不改动勾选状态（选中项保持选中，便于接着批量截图 / 录制）
    list.addEventListener('keydown', e => {
      const edit = e.target.closest('.note-edit');
      if (!edit || edit.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); cancelNoteEdit(edit); return; }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        commitNoteEdit(edit);
      }
    });
    list.addEventListener('focusout', e => {
      const edit = e.target.closest('.note-edit');
      if (!edit || edit.hidden) return;
      commitNoteEdit(edit);
    });
  }

  // ─── 底部按钮 ───────────────────────────────
  // 全选：搜索过滤生效时只选中「当前可见（备注匹配）」的记录
  function toggleAll() {
    const mkVis = filteredIdx('mk');
    const ioVis = filteredIdx('io');
    if (els.mkList === els.ioList) {
      // popup 单列表：全选只作用于当前选项卡
      const isMk = show === 'mk';
      const set = isMk ? sel.mk : sel.io;
      const vis = isMk ? mkVis : ioVis;
      if (vis.length && vis.every(i => set.has(i))) vis.forEach(i => set.delete(i));
      else vis.forEach(i => set.add(i));
    } else {
      // 侧边栏双列表：全选作用于两种记录
      const allOn = (mkVis.length > 0 || ioVis.length > 0)
        && mkVis.every(i => sel.mk.has(i)) && ioVis.every(i => sel.io.has(i));
      if (allOn) { mkVis.forEach(i => sel.mk.delete(i)); ioVis.forEach(i => sel.io.delete(i)); }
      else { mkVis.forEach(i => sel.mk.add(i)); ioVis.forEach(i => sel.io.add(i)); }
    }
    render();
  }

  async function clearSel() {
    const selObj = {
      inOut: [...sel.io].sort((a, b) => a - b),
      marks: [...sel.mk].sort((a, b) => a - b)
    };
    const n = selObj.inOut.length + selObj.marks.length;
    if (!n) return;
    const ok = await confirmDlg('确认删除选中的 ' + n + ' 条记录？', '删除', { danger: true });
    if (!ok) return;
    // 先把要删的记录留一份：撤销时原样导回去（时间码 / 备注 / 颜色都在）
    const backup = {
      marks: selObj.marks.map(i => logs.marks[i]).filter(Boolean).map(m => ({ tc: m.tc, time: m.time, color: m.color, colors: markColors(m), note: m.note })),
      inOut: selObj.inOut.map(i => logs.inOut[i]).filter(Boolean).map(u => ({
        inTC: u.inTC, outTC: u.outTC, inTime: u.inTime, outTime: u.outTime, dur: u.dur, note: u.note
      }))
    };
    try { await execInPage(fnRemove, [selObj]); } catch (e) { }
    sel.io.clear();
    sel.mk.clear();
    await load(true);
    if (backup.marks.length + backup.inOut.length > 0) {
      panelToast('已删除 ' + n + ' 条记录', {
        action: {
          label: '撤销',
          fn: () => {
            execInPage(fnImportLogs, [backup.marks, backup.inOut]).then(added => {
              panelToast(added ? '已恢复 ' + added + ' 条记录' : '恢复失败：记录可能已存在');
              load(true);
            }).catch(() => panelToast('恢复失败'));
          }
        }
      });
    }
    // 历史菜单打开时同步刷新，避免删除后列表残留
    if (els.historyMenu && !els.historyMenu.hidden) loadHistory();
  }

  // 触发一次浏览器下载（导出日志 / 下载空表 / 历史批量导出共用）
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function exportExcel() {
    // 导出前先把列表同步成页面的最新状态：备注刚改过（还在保存 / 面板本地还是旧值）也不会漏
    const openEdit = document.querySelector('.note-edit:not([hidden])');
    if (openEdit) { commitNoteEdit(openEdit); await new Promise(r => setTimeout(r, 260)); }
    try { await load(true); } catch (e) { }
    const ioIdx = [...sel.io].sort((a, b) => a - b);
    const mkIdx = [...sel.mk].sort((a, b) => a - b);
    if (!ioIdx.length && !mkIdx.length) return;
    // v2.0：备注字段位于链接之前，标题位于链接之后
    const ioRows = [['序号', '入点时间码', '出点时间码', '时长', '备注', '入点链接', '标题']];
    ioIdx.forEach((i, n) => {
      const u = logs.inOut[i];
      ioRows.push([String(n + 1), u.inTC, u.outTC, fmtDur(durOf(u)), u.note || '', linkFor(u.inTime, u.url), u.title || '']);
    });
    const mkRows = [['序号', '时间码', '颜色', '备注', '链接', '标题']];
    mkIdx.forEach((i, n) => {
      const m = logs.marks[i];
      // 颜色列：多色用「、」连接；没有颜色、或颜色值不在调色板里（旧数据 / 外部表格导入）统一写「无」，不留空
      mkRows.push([String(n + 1), m.tc, markColorNames(m) || '无', m.note || '', linkFor(m.time, m.url), m.title || '']);
    });
    downloadBlob(new Blob([XlsxWriter.build(mkRows, ioRows)], { type: XLSX_MIME }), fileName());
    panelToast('已导出记录');
  }

  // 导出文件命名：【标题_日志记录_导出时间】
  // 日志导出不写记录的时间码与备注（备注只存在于表格内容里）；
  // 标题取首条选中记录的标题 / 面板标题；导出时间为本地时间 YYYYMMDDHHMMSS
  function sanitizeName(s) {
    return String(s).replace(/[\u0000-\u001f\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function stampNow(d) {
    const p = n => String(n).padStart(2, '0');
    const t = d || new Date();
    return String(t.getFullYear()) + p(t.getMonth() + 1) + p(t.getDate())
      + p(t.getHours()) + p(t.getMinutes()) + p(t.getSeconds());
  }
  function fileName() {
    const mkIdx = [...sel.mk].sort((a, b) => a - b);
    const ioIdx = [...sel.io].sort((a, b) => a - b);
    let rec = null;
    if (mkIdx.length) rec = logs.marks[mkIdx[0]];
    else if (ioIdx.length) rec = logs.inOut[ioIdx[0]];
    const fallback = els.pageTitle ? (els.pageTitle.textContent || '') : '';
    const title = sanitizeName((rec && rec.title) || fallback || '').replace(/\s+/g, '_').slice(0, 24);
    return (title ? title + '_' : '') + '日志记录_' + stampNow() + '.xlsx';
  }

  // ─── 显示模式切换（弹窗 / 侧边栏 / 独立窗口）────
  function isWindowMode() {
    try { return new URLSearchParams(location.search).get('win') === '1'; } catch (e) { return false; }
  }
  // 记忆上次使用的显示模式：浏览器重启后图标点击仍按该模式打开
  function saveLastMode(mode) {
    return getSettings().then(s => {
      s.lastMode = mode;
      return chrome.storage.local.set({ mpp_settings: s }).catch(() => { });
    });
  }
  function openSidebarMode() {
    chrome.action.setPopup({ popup: '' }).catch(() => { });
    // 点击图标由浏览器原生打开侧边栏，避免 onClicked 异步丢失手势
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => { });
    saveLastMode('sidebar');
    return findTab().then(t => {
      if (t && t.id != null) {
        return chrome.sidePanel.open({ tabId: t.id }).catch(() => { });
      }
    });
  }
  function openWindowMode() {
    // 独立窗口：复用侧边栏布局，以紧凑 popup 窗口打开（无地址栏/标签栏，近似 QQ 登录小窗）
    chrome.action.setPopup({ popup: '' }).catch(() => { });
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => { });
    saveLastMode('window');
    return findTab().then(t => {
      if (t && t.id != null) rememberSrcTab(t.id);
      return chrome.windows.create({
        url: 'sidebar.html?win=1',
        type: 'popup',
        width: 430,
        height: 680,
        focused: true
      }).catch(() => { });
    });
  }
  function openPopupMode() {
    chrome.action.setPopup({ popup: 'popup.html' }).catch(() => { });
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => { });
    saveLastMode('popup');
    // 手势窗口内直接调用 openPopup（不 await 异步链，避免丢失手势）；
    // 失败时给出提示而非静默
    return chrome.action.openPopup().catch(() => { panelToast('请再次点击浏览器右上角插件图标'); });
  }
  function bindModeMenu() {
    if (!els.btnMode || !els.modeMenu) return;
    els.btnMode.addEventListener('click', e => {
      e.stopPropagation();
      if (els.settingsMenu) els.settingsMenu.hidden = true;
      if (els.historyMenu) els.historyMenu.hidden = true;
      els.modeMenu.hidden = !els.modeMenu.hidden;
    });
    document.addEventListener('click', e => {
      if (els.modeMenu.hidden) return;
      if (!e.target.closest('#mode-menu') && !e.target.closest('#btn-mode')) els.modeMenu.hidden = true;
    });
    const cur = isWindowMode() ? 'window'
      : document.body.classList.contains('pg-sidebar') ? 'sidebar' : 'popup';
    els.modeMenu.querySelectorAll('.mode-item').forEach(b => {
      b.classList.toggle('active', b.dataset.mode === cur);
    });
    els.modeMenu.addEventListener('click', e => {
      const item = e.target.closest('.mode-item');
      if (!item || item.dataset.mode === cur) { els.modeMenu.hidden = true; return; }
      els.modeMenu.hidden = true;
      const mode = item.dataset.mode;
      const done = mode === 'sidebar' ? openSidebarMode() : mode === 'window' ? openWindowMode() : openPopupMode();
      done.finally(() => { try { window.close(); } catch (e) { } });
    });
  }

  // ─── 历史（有标记记录的视频列表）────────────
  // 选中状态持久化到会话存储：面板重开 / 历史菜单重开时恢复
  let histRestored = false;
  function saveHistSel() {
    chrome.storage.session.set({ mpp_hist_sel: [...histSel] }).catch(() => { });
  }
  function restoreHistSel() {
    if (histRestored) return;
    histRestored = true;
    chrome.storage.session.get('mpp_hist_sel').then(({ mpp_hist_sel }) => {
      if (!Array.isArray(mpp_hist_sel)) return;
      const valid = new Set(histItems.map(it => it.key));
      histSel = new Set(mpp_hist_sel.filter(k => valid.has(k)));
      renderHistory();
    }).catch(() => { });
  }
  function bindHistory() {
    if (!els.btnHistory || !els.historyMenu) return;
    els.btnHistory.addEventListener('click', e => {
      e.stopPropagation();
      if (els.settingsMenu) els.settingsMenu.hidden = true;
      if (els.modeMenu) els.modeMenu.hidden = true;
      els.historyMenu.hidden = !els.historyMenu.hidden;
      if (!els.historyMenu.hidden) loadHistory();
    });
    document.addEventListener('click', e => {
      if (els.historyMenu.hidden) return;
      // 弹窗（手动分组 / 重命名 / 确认框等）里的点击不关闭历史菜单（e.target 可能已随弹窗移除，closest 仍能找到）
      try { if (e.target && e.target.closest && (e.target.closest('.mpp-mask') || e.target.closest('#mpp-toast'))) return; } catch (err) { }
      if (!e.target.closest('#history-menu') && !e.target.closest('#btn-history')) els.historyMenu.hidden = true;
    });
    if (els.histList) {
      els.histList.addEventListener('click', e => {
        e.stopPropagation();   // 列表内点击后重绘会让 e.target 脱离 DOM，不拦住会误触发「点外面关闭历史」
        // 组头：复选框 = 全选本组；铅笔 = 重命名本组；其余区域 = 折叠 / 展开
        const gh = e.target.closest('.hist-ghead');
        if (gh) {
          const grpEl = gh.closest('.hist-group');
          if (!grpEl) return;
          const gname = grpEl.dataset.group || '';
          if (e.target.closest('.hist-gchk')) {
            const keys = [...grpEl.querySelectorAll('.hist-item')].map(r => r.dataset.key);
            const allSel = keys.length > 0 && keys.every(k => histSel.has(k));
            keys.forEach(k => { if (allSel) histSel.delete(k); else histSel.add(k); });
            renderHistory();
            saveHistSel();
            return;
          }
          if (e.target.closest('.hist-gedit')) { histRenameGroup(gname); return; }
          if (histCollapsed.has(gname)) histCollapsed.delete(gname); else histCollapsed.add(gname);
          saveHistCollapsed();
          grpEl.classList.toggle('collapsed', histCollapsed.has(gname));
          return;
        }
        const item = e.target.closest('.hist-item');
        if (!item) return;
        const key = item.dataset.key;
        if (e.target.closest('.hist-mv')) { histMoveDialog(key); return; }
        // 复选框：切换选中；其余区域：打开该视频
        if (e.target.closest('.chk')) {
          if (histSel.has(key)) histSel.delete(key); else histSel.add(key);
          // 仅更新当前行，不重建列表也不关闭菜单，便于连续勾选多项
          item.classList.toggle('sel', histSel.has(key));
          const chk = item.querySelector('.chk');
          if (chk) chk.checked = histSel.has(key);
          syncHistGroupChecks();
          updateHistFoot();
          saveHistSel();
          return;
        }
        const url = item.dataset.url;
        if (url) chrome.tabs.create({ url }).catch(() => { });
      });
    }
    // 导入：一个入口（表格文件导入弹窗）
    if (els.histImport) els.histImport.addEventListener('click', () => { openQcImport({}).catch(() => { }); });
    ['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => e.preventDefault()));
    document.addEventListener('drop', e => {
      e.preventDefault();
      const files = [...(e.dataTransfer ? e.dataTransfer.files : [])].filter(f => /\.xlsx?$/i.test(f.name));
      if (files.length) importLogsFromFiles(files);
    });
    if (els.histAll) els.histAll.addEventListener('click', () => {
      const allSel = histItems.length > 0 && histSel.size === histItems.length;
      histSel = allSel ? new Set() : new Set(histItems.map(it => it.key));
      saveHistSel();
      renderHistory();
    });
    if (els.histClear) els.histClear.addEventListener('click', async () => {
      const keys = [...histSel];
      if (!keys.length) return;
      // 全选后清除 = 清除所有记录（直接清空整个存储）
      const all = histItems.length > 0 && histSel.size === histItems.length;
      const ok = await confirmDlg(
        all ? '确认清除所有历史记录？此操作不可恢复。'
            : '确认清除选中的 ' + keys.length + ' 个视频的标记记录？此操作不可恢复。',
        all ? '清除所有' : '清除',
        { danger: true }
      );
      if (!ok) return;
      try { await execInPage(all ? fnClearAll : fnRemoveHistory, all ? [] : [keys]); } catch (e) { }
      // 同步清除全局历史索引（跨网站）；务必等待写入完成后再刷新列表，
      // 否则 loadHistory 会读到旧索引并合并写回，被删条目“复活”
      await chrome.storage.local.get('mpp_history').then(({ mpp_history }) => {
        const map = (mpp_history && typeof mpp_history === 'object') ? mpp_history : {};
        if (all) Object.keys(map).forEach(k => delete map[k]);
        else keys.forEach(k => delete map[k]);
        return chrome.storage.local.set({ mpp_history: map });
      }).catch(() => { });
      // 写删除墓碑：旧标签页 / 旧索引在重启后被重新上报时，只有比墓碑更新的记录才会被接受。
      // 否则会出现「删了、重启 Edge 又回来、再删也没用」的现象
      await chrome.storage.local.get(['mpp_hist_gone', 'mpp_history', 'mpp_imported']).then(({ mpp_hist_gone, mpp_history, mpp_imported }) => {
        const gone = (mpp_hist_gone && typeof mpp_hist_gone === 'object') ? mpp_hist_gone : {};
        const hist = (mpp_history && typeof mpp_history === 'object') ? mpp_history : {};
        const imp = (mpp_imported && typeof mpp_imported === 'object') ? mpp_imported : {};
        const now = Date.now();
        const targets = new Set(keys);
        if (all) {
          Object.keys(hist).forEach(k => targets.add(k));
          Object.keys(imp).forEach(k => targets.add(k));
          Object.keys(gone).forEach(k => targets.add(k));
        }
        targets.forEach(k => { gone[k] = now; });
        // 墓碑保留 60 天，避免无限增长
        const cut = now - 60 * 24 * 3600 * 1000;
        Object.keys(gone).forEach(k => { if (!(Number(gone[k]) > cut)) delete gone[k]; });
        return chrome.storage.local.set({ mpp_hist_gone: gone });
      }).catch(() => { });
      // 同步清除导入日志明细（与历史索引保持一致）
      await chrome.storage.local.get('mpp_imported').then(({ mpp_imported }) => {
        const imp = (mpp_imported && typeof mpp_imported === 'object') ? mpp_imported : {};
        if (all) Object.keys(imp).forEach(k => delete imp[k]);
        else keys.forEach(k => delete imp[k]);
        return chrome.storage.local.set({ mpp_imported: imp });
      }).catch(() => { });
      histSel = new Set();
      saveHistSel();
      loadHistory();
      load(true);
      panelToast('已清除 ' + keys.length + ' 个视频的记录');
    });
    if (els.histGroup) els.histGroup.addEventListener('click', async () => {
      const keys = [...histSel].filter(k => histItems.some(it => it.key === k));
      if (!keys.length) return;
      // 预填：已选记录都在同一组时带出该组名
      const grps = new Set(keys.map(k => { const it = histItems.find(x => x.key === k); return it ? histGroupOfItem(it) : ''; }).filter(Boolean));
      const initial = grps.size === 1 ? [...grps][0] : '';
      const name = await histGroupPrompt('批量分组', initial, '恢复自动分组');
      if (name == null) return;
      pushHistGroupUndo();
      keys.forEach(k => { if (name === '') delete histGroupMap[k]; else histGroupMap[k] = name; });
      applyHistGroups();
      saveHistGroupMap();
      histSel = new Set();   // 批量分组完成后自动取消选择
      saveHistSel();
      renderHistory();
      panelToast(name === '' ? ('已恢复自动分组（' + keys.length + ' 条）') : ('已把 ' + keys.length + ' 条记录移动到「' + name + '」'), { action: { label: '撤销', fn: () => undoHistGroup() } });
    });
    if (els.histExport) els.histExport.addEventListener('click', () => {
      exportHistory().catch(e => panelToast('导出失败：' + ((e && e.message) || e)));
    });
  }

  // ─── 历史批量导出：多选视频 → 每个视频一份日志表（两个以上打包成一个 zip）────
  // 记录来源：① 页面本地记录（同一站点所有视频都在 localStorage.mpp_logs 里）
  //          ② 导入明细（mpp_imported，跨站点汇总的导入记录）
  // 两者按时间码去重合并；只有计数、拿不到明细的视频会跳过并先告知
  // 导出的表格与「导出日志」同一套列与文本格式，链接带 #mpp= 定位，可再导回来
  function buildLogRows(title, url, marks, inOut, fps) {
    const F = fps > 0 ? fps : 25;
    const link = t => {
      const base = String(url || '').split('#')[0];
      try { return /mgtv\.com$/.test(new URL(base).hostname) ? base + '#mpp=' + t : base; } catch (e) { return base; }
    };
    // 时间码统一成标准形式；识别不了就原样保留
    const tcOf = (tc, t) => {
      const sec = (t != null && isFinite(t)) ? Number(t) : parseTcInput(tc, F);
      return sec == null ? (tc || '') : fmtTcStd(sec, F);
    };
    const mkRows = [['序号', '时间码', '颜色', '备注', '链接', '标题']];
    const ioRows = [['序号', '入点时间码', '出点时间码', '时长', '备注', '入点链接', '标题']];
    inOut.forEach((u, i) => {
      ioRows.push([String(i + 1), tcOf(u.inTC, u.inTime), tcOf(u.outTC, u.outTime), fmtDur(durOf(u)),
        u.note || '', link(Number(u.inTime) || 0), title]);
    });
    marks.forEach((m, i) => {
      mkRows.push([String(i + 1), tcOf(m.tc, m.time), markColorNames(m) || '无', m.note || '',
        link(Number(m.time) || 0), title]);
    });
    return { mkRows, ioRows, count: marks.length + inOut.length };
  }

  async function exportHistory() {
    const keys = histItems.filter(it => histSel.has(it.key)).map(it => it.key);
    if (!keys.length) return;
    let fps = 25;
    try { fps = (await execInPage(fnGetFps)) || 25; } catch (e) { }
    let localMap = {};
    try { localMap = (await execInPage(fnLogsFor, [keys])) || {}; } catch (e) { }
    const impMap = await chrome.storage.local.get('mpp_imported').then(({ mpp_imported }) =>
      (mpp_imported && typeof mpp_imported === 'object') ? mpp_imported : {}
    ).catch(() => ({}));

    const normMk = m => {
      const t = (m && m.time != null && isFinite(m.time)) ? Number(m.time) : parseTcInput(m && m.tc, fps);
      const sec = t == null ? 0 : t;
      return { time: sec, tc: fmtTcStd(sec, fps), color: (m && m.color) || null, colors: markColors(m), note: (m && m.note) || null };
    };
    const normIo = u => {
      const a = (u && u.inTime != null && isFinite(u.inTime)) ? Number(u.inTime) : (parseTcInput(u && u.inTC, fps) || 0);
      const b = (u && u.outTime != null && isFinite(u.outTime)) ? Number(u.outTime) : (parseTcInput(u && u.outTC, fps) || 0);
      return { inTime: a, outTime: b, inTC: fmtTcStd(a, fps), outTC: fmtTcStd(b, fps), dur: Math.max(0, b - a), note: (u && u.note) || null };
    };

    const packs = [], missing = [];
    keys.forEach(key => {
      const it = histItems.filter(x => x.key === key)[0] || {};
      const marks = [], inOut = [];
      const seenMk = new Set(), seenIo = new Set();
      [localMap[key], impMap[key]].forEach(src => {
        if (!src) return;
        (src.marks || []).forEach(m => { const n = normMk(m); if (!seenMk.has(n.tc)) { seenMk.add(n.tc); marks.push(n); } });
        (src.inOut || []).forEach(u => {
          const n = normIo(u), k2 = n.inTC + '|' + n.outTC;
          if (!seenIo.has(k2)) { seenIo.add(k2); inOut.push(n); }
        });
      });
      marks.sort((a, b) => a.time - b.time);
      inOut.sort((a, b) => a.inTime - b.inTime);
      const title = (it.title || (localMap[key] && localMap[key].title) || (impMap[key] && impMap[key].title) || key).toString();
      const url = it.url || (localMap[key] && localMap[key].url) || (impMap[key] && impMap[key].url) || '';
      if (!marks.length && !inOut.length) { missing.push(title); return; }
      packs.push({ key, title, url, marks, inOut });
    });

    if (!packs.length) { panelToast('选中的视频只有记录条数，没有可导出的记录明细'); return; }
    if (missing.length) {
      const ok = await confirmDlg(
        '选中的 ' + keys.length + ' 个视频里有 ' + missing.length + ' 个只有记录条数（本地已无明细），导出其余 ' + packs.length + ' 个视频的日志？',
        '导出');
      if (!ok) return;
    }

    const stamp = stampNow();
    const used = new Set();
    const files = packs.map(p => {
      let base = sanitizeName(p.title).replace(/\s+/g, '_').slice(0, 24) || '日志记录';
      let name = base + '_日志记录_' + stamp + '.xlsx';
      let n = 2;
      while (used.has(name)) name = base + '_日志记录_' + stamp + '_' + (n++) + '.xlsx';
      used.add(name);
      const r = buildLogRows(p.title, p.url, p.marks, p.inOut, fps);
      return { name: name, data: new Uint8Array(XlsxWriter.build(r.mkRows, r.ioRows)), count: r.count };
    });
    const total = files.reduce((s, f) => s + f.count, 0);
    const skipped = missing.length ? '，另有 ' + missing.length + ' 个没有明细已跳过' : '';

    if (files.length === 1) {
      downloadBlob(new Blob([files[0].data], { type: XLSX_MIME }), files[0].name);
      panelToast('已导出「' + sanitizeName(packs[0].title).slice(0, 16) + '」的日志（' + total + ' 条）' + skipped);
      return;
    }
    if (!XlsxWriter.zip) { panelToast('无法打包 zip，请单个导出'); return; }
    const zipName = '日志记录_批量导出' + files.length + '个_' + stamp + '.zip';
    downloadBlob(new Blob([XlsxWriter.zip(files.map(f => ({ name: f.name, data: f.data })))], { type: 'application/zip' }), zipName);
    panelToast('已导出 ' + files.length + ' 个视频的日志（' + total + ' 条），已打包为 zip' + skipped);
  }

  // ─── 日志 Excel 导入（仅支持本插件导出的 xlsx）──
  function keyFromUrl(url) {
    try {
      const u = new URL(String(url || ''));
      const m = u.pathname.match(/(\d+)\/(\d+)\.html$/);
      if (m) return 'id:' + m[1] + '_' + m[2];
      const m1 = u.pathname.match(/(\d+)\.html$/);
      if (m1) return 'id:' + m1[1];
      return u.origin + u.pathname;
    } catch (e) { return null; }
  }
  // 时间码 → 秒（帧号按页面校准帧率 fps 换算，与导出时一致；链接含 #mpp= 时用精确值）
  function tcToSec(tc, fps) {
    const f = fps || 25;
    const p = String(tc || '').split(':').map(Number);
    if (p.length < 2 || p.some(isNaN)) return null;
    if (p.length === 2) return p[0] * 60 + p[1];
    if (p.length === 3) return p[0] * 60 + p[1] + p[2] / f;
    if (p.length === 4) return p[0] * 3600 + p[1] * 60 + p[2] + p[3] / f;
    return null;
  }
  // 用户手动输入的时间码（面板就地编辑）：与页面控制栏右键输入完全同一套格式，
  // 支持 hh:mm:ss:ff / mm:ss:ff / mm:ss，以及无分隔的 hhmmssff / mmssff / mmss
  function parseTcInput(raw, fps) {
    const lib = window.MPGTcParse;
    if (lib && typeof lib.parseTCInput === 'function') return lib.parseTCInput(raw, fps);
    return tcToSec(raw, fps);
  }
  // 带歧义信息的时间码解析：6 位紧凑写法会给出两种读法 candidate，由调用方让用户确认
  function analyzeTcInput(raw, fps) {
    const lib = window.MPGTcParse;
    if (lib && typeof lib.analyzeTCInput === 'function') return lib.analyzeTCInput(raw, fps);
    return null;
  }
  // 按指定读法（form）解析：整批导入时用户选定的读法要套到每一条上
  function parseTcAs(raw, fps, form) {
    const a = analyzeTcInput(raw, fps);
    if (!a || !a.ok) return null;
    if (!form) return a.sec;
    const o = a.options.filter(x => x.form === form)[0];
    return o ? o.sec : parseTcInput(raw, fps);
  }
  // 页面校准帧率（control-bar 暴露；导出/导入按同一帧率换算）
  function fnGetFps() {
    try { return window.__mgpFps || 25; } catch (e) { return 25; }
  }
  // 当前视频元信息：记录表导入需要时长判定时间码读法（分:秒:帧 / 时:分:秒）
  function fnVideoMeta() {
    try {
      const v = window.__mgp_video;
      const d = v && isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      return { duration: d, fps: window.__mgpFps || 25 };
    } catch (e) { return { duration: 0, fps: 25 }; }
  }
  function fmtSec(s) {
    const t = Math.max(0, Number(s) || 0);
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = Math.floor(t % 60);
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
  }
  // ─── 导入记录弹窗（手动导入：① 选择文件 → ② 选工作表 → ③ 确认清单）──────
  // ���支持「表格文件」这一条路：拖入 .xlsx 或点「选择文件」。
  // 交互要点（尽量少点几下）：
  //   · 只有一张可导入的表 → 自动跳过第 ② 步，直接看清单
  //   · 第 ② 步键盘可用（↑↓ 切换、Enter 下一步），单选即生效
  //   · 第 ③ 步先给「将导入 N 条 / 跳过 M 条」汇总，再列清单，导入按钮上带条数
  //   · Esc：能返回就返回，不能返回就关闭；Enter：下一步 / 导入
  //   · 文件可直接拖到弹窗任意位置；再拖一次即替换
  // ctx: { meta, files: [{name, sheets}], cands, sheets, sheetHint }
  function qcDialog(ctx) {
    const meta = ctx.meta || { duration: 0, fps: 25 };
    return new Promise(resolve => {
      let m = document.getElementById('mpp-qc');
      if (m) m.remove();
      m = document.createElement('div');
      m.id = 'mpp-qc';
      m.className = 'mpp-mask';
      m.innerHTML =
        '<div class="mpp-modal wide qc-modal">' +
          '<div class="qc-title">导入记录</div>' +
          '<div class="qc-steps">' +
            '<span class="qc-stp" data-s="1"><b>1</b><i>选择文件</i></span>' +
            '<span class="qc-stp" data-s="2"><b>2</b><i>选择工作表</i></span>' +
            '<span class="qc-stp" data-s="3"><b>3</b><i>确认导入</i></span>' +
          '</div>' +
          '<div class="qc-notice" hidden></div>' +
          // ── ① 选择文件 ──
          '<div class="qc-stage" data-stage="1">' +
            '<div class="qc-drop" tabindex="0" role="button" aria-label="拖入或选择表格文件">' +
              '<svg class="qc-drop-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4"/><path d="M7.5 8.5L12 4l4.5 4.5"/><path d="M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15"/></svg>' +
              '<div class="qc-drop-main">把 .xlsx 拖到这里</div>' +
              '<div class="qc-drop-sub">或 <button type="button" class="qc-choose">选择文件</button></div>' +
              '<div class="qc-file" hidden></div>' +
            '</div>' +
            '<div class="qc-paste">' +
              '<button type="button" class="qc-paste-toggle">粘贴文本导入</button>' +
              '<div class="qc-paste-box" hidden>' +
                '<textarea class="qc-paste-area" spellcheck="false" placeholder="每行一条：备注 + 时间码，例如&#10;片头：000000&#10;示例备注1: 00003006"></textarea>' +
              '</div>' +
            '</div>' +
            '</div>' +
          // ── ② 选择工作表 ──
          '<div class="qc-stage" data-stage="2" hidden>' +
  
            '<div class="qc-list" role="radiogroup" aria-label="选择要导入的工作表"></div>' +
            '<div class="qc-hint">↑ ↓ 切换 · Enter 下一步</div>' +
          '</div>' +
          // ── ③ 确认清单 ──
          '<div class="qc-stage" data-stage="3" hidden>' +
            '<div class="qc-summary"></div>' +
            '<div class="qc-preview"><div class="qc-preview-list"></div></div>' +
          '</div>' +
          '<div class="qc-foot">' +
            '<a class="qc-tpl" href="javascript:void(0)" title="下载日志记录空表：只需填时间码和备注，导入到当前视频">下载空表</a>' +
            '<div class="qc-status"></div>' +
            '<button type="button" class="mpp-cancel">取消</button>' +
            '<button type="button" class="qc-prev" hidden>上一步</button>' +
            '<button type="button" class="mpp-ok">下一步</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(m);

      const noticeEl = m.querySelector('.qc-notice');
      const fileEl = m.querySelector('.qc-file');
      const dropEl = m.querySelector('.qc-drop');
      const stage1 = m.querySelector('.qc-stage[data-stage="1"]');
      const stage2 = m.querySelector('.qc-stage[data-stage="2"]');
      const stage3 = m.querySelector('.qc-stage[data-stage="3"]');
      const listEl = m.querySelector('.qc-list');
      const summaryEl = m.querySelector('.qc-summary');
      const previewList = m.querySelector('.qc-preview-list');
      const statusEl = m.querySelector('.qc-status');
      const okBtn = m.querySelector('.mpp-ok');
      const prevBtn = m.querySelector('.qc-prev');
      const picker = document.createElement('input');
      picker.type = 'file'; picker.accept = '.xlsx,.xls'; picker.multiple = true; picker.hidden = true;
      m.appendChild(picker);

      let cands = (ctx.cands || []).slice();
      let sheets = (ctx.sheets || []).slice();
      let fileNames = (ctx.files || []).map(f => f && f.name).filter(Boolean);
      let sheetHint = ctx.sheetHint || '';
      let stage = 1;
      let busy = false;

      const selectedCand = () => {
        const el = listEl.querySelector('.qc-item input:checked');
        return el ? cands[+el.closest('.qc-item').dataset.i] : null;
      };
      // 时间码统一写成 时:分:秒:帧（方便与原表核对）
      const fmtMark = t => {
        const F = meta.fps > 0 ? meta.fps : 25;
        const total = Math.max(0, Math.round((Number(t) || 0) * F));
        const p = n => String(n).padStart(2, '0');
        return p(Math.floor(total / (3600 * F))) + ':' + p(Math.floor(total / (60 * F)) % 60) + ':' +
          p(Math.floor(total / F) % 60) + ':' + p(total % F);
      };
      const showFile = () => {
        fileEl.hidden = !fileNames.length;
        const totalMarks = cands.reduce((a, c) => a + (c.marks ? c.marks.length : 0), 0);
        fileEl.textContent = fileNames.length
          ? '已选择：' + fileNames.join('、') + (cands.length ? '（' + cands.length + ' 张表 · ' + totalMarks + ' 条）' : '')
          : '';
        fileEl.title = fileNames.join('、');
        dropEl.classList.toggle('has-file', !!fileNames.length);
      };

      // ② 候选（工作表 / 分节）：单选，只有一张表时不给多余说明
      // 只显示工作表名 + 记录数（不展示表内内容；记录数固定一行、右对齐不换行）
      function renderCands() {
        if (!cands.length) { listEl.innerHTML = ''; return; }
        listEl.innerHTML = cands.map((c, i) => '<label class="qc-item" data-i="' + i + '">' +
            '<input type="radio" name="qc-sheet" class="qc-radio"' + ((cands.length === 1 || i === 0) ? ' checked' : '') + '>' +
            '<span class="qc-name" title="' + esc(c.label) + '">' + esc(c.label) + '</span>' +
            '<span class="qc-count">' + c.marks.length + ' 条</span>' +
          '</label>').join('');
      }

      // 第 ③ 步的清单可编辑：改时间码 / 改备注 / 删掉一行 / 新增一行。
      // 直接改候选里的 marks（导入时用的就是它），做到「所见即所导」。
      function bindPreviewEditing() {
        const marks = previewList.__marks || [];
        // 任何手工改动都打上标记：确认导入时不再拿「重新解析的原始表」覆盖用户改过的清单
        const touch = () => { previewList.__edited = true; };
        previewList.querySelectorAll(".qc-ptc-in").forEach(inp => {
          inp.addEventListener("change", () => {
            const i = +inp.dataset.i;
            const sec = parseTcInput(inp.value, meta.fps);
            if (sec == null) { inp.classList.add("bad"); return; }
            inp.classList.remove("bad");
            marks[i].time = sec;
            touch();
            inp.value = fmtMark(sec);
            const valid = marks.filter(x => x.time != null && isFinite(x.time)).length;
            summaryEl.textContent = "将导入 " + valid + " 条" + (valid !== marks.length ? " · " + (marks.length - valid) + " 条无效将被跳过" : "");
            if (okBtn) { okBtn.textContent = valid ? "导入 " + valid + " 条" : "导入"; okBtn.disabled = valid === 0; }
          });
        });
        previewList.querySelectorAll(".qc-pnote-in").forEach(inp => {
          inp.addEventListener("input", () => { marks[+inp.dataset.i].note = inp.value; touch(); });
        });
        previewList.querySelectorAll(".qc-pdel").forEach(btn => {
          btn.addEventListener("click", () => {
            marks.splice(+btn.dataset.i, 1);
            previewList.__edited = true;
            previewList.__editingKey = "";
            refreshPreview();
          });
        });
        const addBtn = previewList.querySelector(".qc-add-row");
        if (addBtn) addBtn.addEventListener("click", () => {
          marks.push({ time: null, note: "" });
          previewList.__edited = true;
          previewList.__editingKey = "";
          refreshPreview();
          const inputs = previewList.querySelectorAll(".qc-ptc-in");
          const last = inputs[inputs.length - 1];
          if (last) { last.focus(); last.select(); }
        });
      }

      const refreshPreview = () => {
        const c = selectedCand();
        const key = c ? (c.label || "") : "";
        if (previewList.__editingKey !== key) {
          previewList.__editingKey = key;
          previewList.__marks = c ? (c.marks || []).slice() : [];
          previewList.__edited = false;
        }
        const marks = previewList.__marks;
        if (c) c.marks = marks;
        const shown = marks.slice(0, 300);
        previewList.innerHTML = shows(shown, marks);
        bindPreviewEditing();
        const valid = marks.filter(x => x.time != null && isFinite(x.time)).length;
        const bits = [];
        bits.push(valid ? "将导入 " + valid + " 条" : "没有可导入的时间码");
        if (valid !== marks.length) bits.push((marks.length - valid) + " 条时间码无效，将被跳过");
        if (c) {
          if (c.skippedOut) bits.push("超出视频时长 " + c.skippedOut + " 条已跳过");
          if (c.unparsed) bits.push(c.unparsed + " 行没识别到时间码");
        }
        summaryEl.textContent = bits.join(" · ");
        summaryEl.classList.toggle("warn", valid === 0);
        return valid;
      };

      // 清单 HTML：每行是「时间码输入 + 备注输入 + 删除」，底部「新增一行」
      function shows(shown, marks) {
        if (!marks.length) return "<div class=\"qc-pempty\">这张表里没有可导入的时间码</div>";
        const rows = shown.map((x, i) =>
          "<div class=\"qc-pline\" data-i=\"" + i + "\">" +
            "<input class=\"qc-ptc-in\" data-i=\"" + i + "\" value=\"" + esc(fmtMark(x.time)) + "\" spellcheck=\"false\" title=\"时间码（可改）\">" +
            "<input class=\"qc-pnote-in\" data-i=\"" + i + "\" value=\"" + esc(x.note || "") + "\" placeholder=\"备注\" title=\"备注（可改）\">" +
            "<button type=\"button\" class=\"qc-pdel\" data-i=\"" + i + "\" title=\"删除这一行\">×</button>" +
          "</div>").join("");
        const more = marks.length > shown.length
          ? "<div class=\"qc-pempty\">还有 " + (marks.length - shown.length) + " 条未显示（可先导入再编辑）</div>" : "";
        return rows + "<div class=\"qc-padd\"><button type=\"button\" class=\"qc-add-row\">＋ 新增一行</button></div>" + more;
      }
      const refresh = () => {
        [...m.querySelectorAll('.qc-stp')].forEach(el => {
          el.classList.toggle('on', +el.dataset.s === stage);
          el.classList.toggle('done', +el.dataset.s < stage);
        });
        stage1.hidden = stage !== 1;
        stage2.hidden = stage !== 2;
        stage3.hidden = stage !== 3;
        prevBtn.hidden = stage === 1;
        const n = stage === 3 ? refreshPreview() : 0;
        if (busy) {
          okBtn.textContent = '导入中…';
          okBtn.disabled = true;
        } else if (stage === 3) {
          okBtn.textContent = n ? '导入 ' + n + ' 条' : '导入';
          okBtn.disabled = n === 0;
        } else {
          okBtn.textContent = '下一步';
          okBtn.disabled = false;
        }
        // 选表这一步不额外提示「已选」（选中态由单选按钮和高亮表达）
        statusEl.textContent = stage === 1 ? (cands.length ? '已读取 ' + cands.length + ' 张表' : '') : '';
      };

      // 读完文件 → 构建候选；只有一张表时直接进入清单确认（少点一次）
      const setFiles = async fileList => {
        if (!fileList || !fileList.length) return;
        dropEl.classList.add('loading');
        statusEl.textContent = '读取中…';
        let files = [];
        try { files = await readSheetFiles(fileList); } catch (e) { files = []; }
        const built = buildQcCands(files, meta);
        cands = built.cands;
        previewList.__editingKey = '';   // 重新读文件：清掉上一份表的编辑缓存
        sheets = built.sheetNames;
        sheetHint = built.hint;
        fileNames = files.map(f => f.name);
        showFile();
        renderCands();
        dropEl.classList.remove('loading');
        if (!fileNames.length) { refresh(); return; }
        if (!cands.length) {
          // 一个时间码都没识别到：留在第 ① 步，说清楚原因（不要静默）
          noticeEl.textContent = '没在表格里识别到时间码：确认时间码与说明在同一行（或同一列），再试一次';
          noticeEl.hidden = false;
          refresh();
          return;
        }
        noticeEl.hidden = true;
        stage = cands.length === 1 ? 3 : 2;
        refresh();
      };
      // 粘贴文本导入：每行「说明 + 时间码」，如 片头：00003006
      const pasteBox = m.querySelector('.qc-paste-box');
      const pasteArea = m.querySelector('.qc-paste-area');
      const pasteToggle = m.querySelector('.qc-paste-toggle');
      pasteToggle.addEventListener('click', e => {
        e.stopPropagation();
        pasteBox.hidden = !pasteBox.hidden;
        if (stage1) stage1.classList.toggle('paste-open', !pasteBox.hidden);
        pasteToggle.textContent = pasteBox.hidden ? '粘贴文本导入' : '收起文本';
        if (!pasteBox.hidden && pasteArea) { try { pasteArea.focus(); } catch (err) { } }
      });
      // 点「下一步」时才解析文本（识别并导入就是下一步）
      const parsePasteText = () => {
        const text = String(pasteArea.value || '').trim();
        if (!text) { panelToast('先粘贴文本'); return false; }
        const rows = text.split(/\r?\n/).map(l => [l.trim()]).filter(r => r[0]);
        let r2 = null;
        try { r2 = QcImport.parse([{ name: '粘贴文本', rows: rows }], { fps: meta.fps, duration: meta.duration }); } catch (err) { r2 = null; }
        if (!r2 || !r2.marks || !r2.marks.length) {
          noticeEl.textContent = '没在文本里识别到时间码：每行写成「说明 + 时间码」（如 片头：00003006）';
          noticeEl.hidden = false;
          refresh();
          return;
        }
        // 备注结尾的冒号 / 分号 / 顿号去掉（如「片尾鸣谢：01391621；」→ 片尾鸣谢）
        r2.marks.forEach(m => { if (m && m.note) m.note = String(m.note).replace(/[：:；;，,、\s]+$/, '').trim(); });
        cands = [{
          file: '粘贴文本', sheet: '粘贴文本', label: '粘贴文本（' + r2.marks.length + ' 条）', rows: rows,
          marks: r2.marks, mode: r2.mode, has6: r2.has6, skippedOut: r2.skippedOut || 0, unparsed: r2.unparsed || 0
        }];
        previewList.__editingKey = '';
        sheets = ['粘贴文本'];
        sheetHint = '';
        fileNames = ['粘贴文本'];
        showFile();
        renderCands();
        noticeEl.hidden = true;
        stage = 3;
        refresh();
        return true;
      };
      m.querySelector('.qc-choose').addEventListener('click', e => { e.stopPropagation(); picker.click(); });
      dropEl.addEventListener('click', e => {
        if (e.target && e.target.closest('.qc-choose')) return;
        picker.click();
      });
      dropEl.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); } });
      picker.addEventListener('change', () => { setFiles([...picker.files]); picker.value = ''; });
      // 下载「日志记录空表」：只填时间码即可 —— 有链接按链接归属，链接留空就导入当前视频
      m.querySelector('.qc-tpl').addEventListener('click', () => {
        if (!window.XlsxWriter) { panelToast('无法生成空表'); return; }
        const mkRows = [['时间码', '备注']];
        const ioRows = [['入点时间码', '出点时间码', '备注']];
        for (let i = 0; i < 30; i++) { mkRows.push(['', '']); ioRows.push(['', '', '']); }
        downloadBlob(new Blob([XlsxWriter.build(mkRows, ioRows, { mk: [16, 46], io: [16, 16, 46] })], { type: XLSX_MIME }), '日志记录空表.xlsx');
        panelToast('已下载空表：填好时间码后拖回来即可导入');
      });
      // 拖放：整个弹窗都能接（拖到哪儿都行），悬停高亮
      const isXlsx = f => /\.xlsx?$/i.test(f && f.name ? f.name : '');
      let dragDepth = 0;
      ['dragenter', 'dragover'].forEach(ev => m.addEventListener(ev, e => {
        if (!e.dataTransfer) return;
        e.preventDefault(); e.stopPropagation();
        if (ev === 'dragenter') dragDepth++;
        m.classList.add('dropping');
      }));
      m.addEventListener('dragleave', e => {
        e.stopPropagation();
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) m.classList.remove('dropping');
      });
      m.addEventListener('drop', e => {
        e.preventDefault(); e.stopPropagation();
        dragDepth = 0;
        m.classList.remove('dropping');
        const all = [...((e.dataTransfer && e.dataTransfer.files) || [])];
        const files = all.filter(isXlsx);
        if (!files.length) { panelToast('请拖入 .xlsx 表格文件'); return; }
        setFiles(files);
      });

        showFile();
      // 拖文件进来的（已带文件与候选）：直接落到该到的步骤，少点一次
      if (fileNames.length && cands.length === 1) stage = 3;
      else if (fileNames.length && cands.length > 1) stage = 2;
      else if (fileNames.length && !cands.length) {
        // 已带文件却一个时间码都没识别到：留在 ① 并说清原因
        noticeEl.textContent = '没在表格里识别到时间码：确认时间码与说明在同一行（或同一列），再试一次';
        noticeEl.hidden = false;
      }

      const finish = val => {
        document.removeEventListener('keydown', onKey);
        m.remove();
        resolve(val);
      };
      const goPrev = () => {
        if (stage === 3) stage = (cands.length > 1) ? 2 : 1;
        else if (stage === 2) stage = 1;
        refresh();
      };
      // 导入前：有 6 位紧凑时间码（011218 两种读法都成立）就整批问一次读法
      const confirmThenFinish = () => {
        const c = selectedCand();
        const edited = previewList && previewList.__edited;
        // 只导入有有效时间码的行（新增但没填时间码的行不导，也不导到 00:00）
        const marks = (c ? (c.marks || []) : []).filter(m => m && m.time != null && isFinite(m.time) && m.time >= 0);
        if (!marks.length) { panelToast('没有可导入的时间码'); return; }
        const dropped = (c ? (c.marks || []).length : 0) - marks.length;
        const existing = (logs.marks ? logs.marks.length : 0) + (logs.inOut ? logs.inOut.length : 0);
        const askForm = () => {
          // 清单被手工改过：以清单为准，不能再按「另一套读法」把整批时间码重新算一遍（那会把编辑覆盖掉）
          if (edited) return Promise.resolve({ needed: false, edited: true });
          if (!c || !c.has6) return Promise.resolve({ needed: false });
          const raw = firstSixDigit(c.rows);
          if (!raw) return Promise.resolve({ needed: false });
          const F = meta.fps > 0 ? meta.fps : 25;
          const a = analyzeTcInput(raw, F);
          if (!a || !a.ok || !a.ambiguous) return Promise.resolve({ needed: false });
          return chooseTcForm({
            raw: raw, options: a.options, fps: F,
            message: '表里有 6 位紧凑时间码（如「' + raw + '」），请确认读法'
          }).then(o => ({ needed: true, opt: o }));
        };
        const go = list => {
          if (!list.length) { panelToast('没有可导入的时间码'); return; }
          busy = true; refresh();
          const done = ok => {
            busy = false;
            if (ok) finish({ marks: list, mode: 'auto' });
            else { refresh(); panelToast('导入已取消'); }
          };
          if (existing > 0) {
            confirmDlg('当前视频已有 ' + existing + ' 条记录，确认把 ' + list.length + ' 条导入到当前视频？', '导入')
              .then(ok => { if (ok) finish({ marks: list, mode: 'auto' }); else done(false); });
          } else finish({ marks: list, mode: 'auto' });
        };
        askForm().then(res => {
          if (res.needed && !res.opt) return;      // 在读法弹窗里取消 → 整体不导入
          if (res.edited) { if (dropped > 0) panelToast(dropped + ' 行没有有效时间码，已跳过'); go(marks); return; }
          if (!res.opt) { if (dropped > 0) panelToast(dropped + ' 行没有有效时间码，已跳过'); go(marks); return; }
          let list = marks;
          try {
            const r = QcImport.parse([{ name: c.sheet, rows: c.rows }],
              { fps: meta.fps, duration: meta.duration, mode: res.opt.form });
            if (r && r.marks && r.marks.length) list = r.marks;
          } catch (e) { }
          go(list);
        });
      };
      const goNext = () => {
        if (busy) return;
        if (stage === 1) {
          // 粘贴文本：点「下一步」= 识别并导入（进入确认清单）
          if (pasteBox && !pasteBox.hidden) { parsePasteText(); return; }
          if (!fileNames.length) { picker.click(); return; }   // 还没选文件 → 直接开选择框
          if (!cands.length) { panelToast('表格里没识别到时间码'); return; }
          stage = cands.length === 1 ? 3 : 2;
          refresh();
          return;
        }
        if (stage === 2) {
          if (!selectedCand()) { panelToast('请先选择要导入的工作表'); return; }
          stage = 3;
          refresh();
          return;
        }
        confirmThenFinish();
      };
      const onKey = e => {
        const tcDlg = document.getElementById('mpp-tcform');
        if (tcDlg && !tcDlg.hidden) return;          // 读法弹窗开着时归它管
        if (e.key === 'Escape') {
          e.preventDefault();
          if (stage > 1) { goPrev(); return; }
          finish(null);
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          const t = e.target;
          if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return;
          e.preventDefault();
          goNext();
          return;
        }
        if (stage === 2 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
          e.preventDefault();
          const boxes = [...listEl.querySelectorAll('.qc-item input')];
          if (!boxes.length) return;
          const cur = boxes.findIndex(b => b.checked);
          const next = e.key === 'ArrowDown'
            ? Math.min(boxes.length - 1, cur + 1)
            : Math.max(0, cur - 1);
          if (boxes[next]) {
            boxes[next].checked = true;
            boxes[next].dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
      };
      m.querySelector('.mpp-cancel').addEventListener('click', () => finish(null));
      prevBtn.addEventListener('click', goPrev);
      okBtn.addEventListener('click', goNext);
      m.addEventListener('click', e => { if (e.target === m) finish(null); });
      document.addEventListener('keydown', onKey);
      renderCands();
      refresh();
    });
  }

  // 弹窗结果 → 标记点 → 导入当前视频
  // pick.marks：弹窗「确认清单」里展示的那批（所见即所导）
  async function applyQcPick(pick, meta) {
    const byTime = new Map();
    let total = 0;
    let skipped = 0;
    const pushMark = (time, note) => {
      // 无效时间码（新增行没填 / 解析失败）直接跳过，避免被当成 00:00:00:00 导进去
      if (time == null || !isFinite(time) || time < 0) { skipped++; return; }
      total++;
      const k = Math.round(time * 100) / 100;
      const prev = byTime.get(k);
      if (!prev) byTime.set(k, { time: k, note: note || '' });
      else if (note && (prev.note || '').indexOf(note) < 0) prev.note = (prev.note ? prev.note + ' / ' : '') + note;
    };
    (pick.marks || []).forEach(m => { if (m) pushMark(m.time, m.note); });
    const marks = [...byTime.values()].sort((a, b) => a.time - b.time);
    if (!marks.length) { panelToast('没有可导入的时间码'); return false; }
    let added = 0;
    try { added = (await execInPage(fnImportLogs, [marks, []])) || 0; } catch (e) { }
    if (!added) {
      panelToast('未导入：当前页面无法访问视频，或时间码与已有记录重复');
      return false;
    }
    const msg = '已导入 ' + added + ' 条记录'
      + (total > marks.length ? '（' + (total - marks.length) + ' 条同时刻已合并）' : '')
      + (skipped > 0 && !total ? '' : (skipped > 0 ? '（' + skipped + ' 行时间码无效已跳过）' : ''))
      + (added < marks.length ? '（' + (marks.length - added) + ' 条重复已跳过）' : '');
    const entry = { entries: [], pageAdded: added };
    importUndoStack.push(entry);
    panelToast(msg, { action: { label: '撤销', fn: () => { undoImportEntry(entry); } } });
    load(true);
    return true;
  }

  // File 列表 → { name, sheets, marks, inOut, plugin }：读不出来也返回（交给导入弹窗判断）
  async function readSheetFiles(fileList) {
    const out = [];
    for (const f of (fileList || [])) {
      let data = null;
      try {
        const buf = await f.arrayBuffer();
        data = window.XlsxReader ? XlsxReader.read(buf) : null;
      } catch (e) { data = null; }
      const marks = (data && data.marks) || [];
      const inOut = (data && data.inOut) || [];
      const sheetNames = ((data && data.sheets) || []).map(s => (s && s.name) || '');
      // 表名带「标记 |」/「片段 |」就是本插件导出的两张表（可能还没填记录，只有表头）
      const ourSheets = sheetNames.some(n => /标记\s*\|/.test(n) || /片段\s*\|/.test(n));
      out.push({
        name: f.name || '导入.xlsx',
        sheets: (data && data.sheets) || [],
        marks: marks,
        inOut: inOut,
        // 本插件格式 → 直接按链接归属合并，不用弹窗选表
        plugin: (marks.length >= 1 || inOut.length >= 1 || ourSheets)
      });
    }
    return out;
  }

  // 表格里第一个 6 位紧凑数字（作为读法确认弹窗的样例）
  function firstSixDigit(rows) {
    for (const r of (rows || [])) {
      for (const cell of (r || [])) {
        const m = String(cell == null ? '' : cell).match(/(?:^|[^0-9])(\d{6})(?![0-9])/);
        if (m) return m[1];
      }
    }
    return null;
  }

  // 表格文件 → 候选（每个可导入的工作表 / 分节一项）+ 工作表名与提示文案
  function buildQcCands(files, meta) {
    const cands = [];
    const sheetNames = [];
    const parsedSheets = new Set();
    (files || []).forEach(f => {
      let scanned = [];
      try { scanned = window.QcImport ? QcImport.scan(f.sheets || []) : []; } catch (e) { scanned = []; }
      (f.sheets || []).forEach(s => { if (s && s.name) sheetNames.push(s.name); });
      scanned.forEach((sh, si) => {
        const sheet = (f.sheets || [])[si] || { rows: [] };
        const secs = (sh.sections || []).filter(s => s.tokens > 0);
        const list = secs.length ? secs : [{ title: '', start: 0, end: (sheet.rows || []).length - 1 }];
        list.forEach(sec => {
          const rows = (sheet.rows || []).slice(sec.start, sec.end + 1);
          const extra = sec.title && sec.title.indexOf(sh.name) < 0 ? ' · ' + sec.title : '';
          const multi = (files.length > 1) ? f.name + ' — ' : '';
          const c = { file: f.name, sheet: sh.name, label: multi + (sh.name || 'Sheet') + extra, rows: rows };
          const r = QcImport.parse([{ name: c.sheet, rows: rows }], { fps: meta.fps, duration: meta.duration });
          c.marks = r.marks; c.mode = r.mode; c.has6 = r.has6;
          c.skippedOut = r.skippedOut || 0;   // 超出视频时长被跳过的条数（汇总条展示）
          c.unparsed = r.unparsed || 0;       // 有内容但没识别到时间码的行数
          cands.push(c);
          if (c.marks.length) parsedSheets.add(sh.name);
        });
      });
    });
    const usable = cands.filter(c => c.marks.length);
    const missed = sheetNames.filter(n => !parsedSheets.has(n)).length;
    const bits = [];
    if (sheetNames.length > 1) bits.push('表格共 ' + sheetNames.length + ' 个工作表');
    if (missed) bits.push('另有 ' + missed + ' 个工作表没识别到时间码');
    return { cands: usable, sheetNames: sheetNames, hint: bits.join('，') };
  }

  // 打开导入弹窗（历史栏「导入」按钮 / 拖入表格文件 / 非本插件导出文件都走这里）
  // opts: { files:[{name,sheets,plugin}] }
  async function openQcImport(opts) {
    if (!window.QcImport) return false;
    opts = opts || {};
    let meta = { duration: 0, fps: 25 };
    try { meta = (await execInPage(fnVideoMeta)) || meta; } catch (e) { }
    const files = opts.files || [];
    const built = buildQcCands(files, meta);
    const pick = await qcDialog({
      meta: meta,
      files: files,
      cands: built.cands,
      sheets: built.sheetNames,
      sheetHint: built.hint,
    });
    if (!pick) return false;
    return applyQcPick(pick, meta);
  }

  function timeFromUrl(url) {
    const m = String(url || '').match(/mpp=([\d.]+)/);
    return m ? parseFloat(m[1]) : null;
  }
  async function importLogsFromFiles(fileList) {
    const files = await readSheetFiles(fileList);
    const recs = [];
    const qcFiles = [];        // 记录表格（非本插件导出）：交给导入记录流程，在弹窗里选工作表
    let pluginEmpty = false;   // 本插件格式但还没填记录（如刚下载的空表）
    for (const f of files) {
      let n = 0;
      (f.marks || []).slice(1).forEach(r => {
        if (!r[1]) return;
        n++;
        recs.push({ kind: 'marks', tc: r[1], color: r[2] || null, note: r[3] || null, url: r[4] || '', title: r[5] || '' });
      });
      (f.inOut || []).slice(1).forEach(r => {
        if (!r[1] || !r[2]) return;
        n++;
        recs.push({ kind: 'inOut', inTC: r[1], outTC: r[2], dur: parseFloat(r[3]) || 0, note: r[4] || null, url: r[5] || '', title: r[6] || '' });
      });
      if (n) continue;
      // 本插件格式（含只有表头的空表）：没记录就说清楚，不要丢给记录表弹窗
      if (f.plugin) { pluginEmpty = true; continue; }
      // 其它情况按记录表处理（工作表 / 分节由用户在弹窗里选择）
      if (window.QcImport) qcFiles.push({ name: f.name, sheets: f.sheets || [] });
    }
    if (!recs.length) {
      if (qcFiles.length) {
        // 非本插件导出的表格：直接进导入弹窗选工作表
        try {
          await openQcImport({ files: qcFiles });
        } catch (e) { }
        loadHistory();
        load(true);
        return;
      }
      panelToast(pluginEmpty
        ? '空表里还没有记录：填好时间码后再导入'
        : '无法解析 Excel（支持本插件导出的 xlsx 与记录表格式）');
      return;
    }
    // 页面的校准帧率与视频 key：时间码换算与导出时保持一致；key 用于「没填链接」的记录
    let importFps = 25, pageKey = null;
    try { importFps = (await execInPage(fnGetFps)) || 25; } catch (e) { }
    try { pageKey = await execInPage(fnPageKey); } catch (e) { }
    // 表里若有 6 位紧凑时间码（011218）→ 整批问一次读法（时:分:秒 / 分:秒:帧），不逐条打断
    let sixForm = null;
    const sixVals = [];
    recs.forEach(r => {
      [r.tc, r.inTC, r.outTC].forEach(v => { if (v) sixVals.push(String(v).trim()); });
    });
    const ambVals = sixVals.filter(v => {
      const a = analyzeTcInput(v, importFps);
      return a && a.ok && a.ambiguous;
    });
    if (ambVals.length) {
      const a = analyzeTcInput(ambVals[0], importFps);
      const picked = await chooseTcForm({
        raw: ambVals[0], options: a.options, fps: importFps,
        message: '表里有 ' + ambVals.length + ' 条 6 位紧凑时间码（如「' + ambVals[0] + '」），请确认读法'
      });
      if (!picked) return;      // 取消 → 不导入
      sixForm = picked.form;
    }
    // 归属：**优先按链接**；链接为空（或读不出关键信息）→ 当作当前视频导入
    const groups = {};
    recs.forEach(r => {
      const key = keyFromUrl(r.url) || pageKey || 'unknown';
      (groups[key] = groups[key] || []).push(r);
    });
    // 时间码容错：日志表里手填的紧凑写法（00011218 / 011218 / 0112）与中文冒号也要认；
    // 认不出再退回原来的严格换算；6 位写法按用户选定的读法算
    const tcSec = (tc, fps) => {
      if (sixForm) {
        const v = parseTcAs(tc, fps, sixForm);
        if (v != null) return v;
      }
      const v = parseTcInput(tc, fps);
      return v == null ? tcToSec(tc, fps) : v;
    };
    // 与当前视频页匹配的记录 → 合并进页面日志（去重后追加，日志面板实时可见）
    const pageRecs = pageKey ? (groups[pageKey] || []) : [];
    let pageAdded = 0;
    // 导入的记录统一归一化：时间码写成标准 HH:MM:SS:FF，片段时长按入出点自动算间隔秒数
    const mkOf = r => {
      const t = timeFromUrl(r.url) != null ? timeFromUrl(r.url) : tcSec(r.tc, importFps);
      const rec = { time: t, tc: fmtTcStd(t, importFps), note: r.note };
      const cols = [];
      String((r && r.color) || '').split(/[、,&/，;；\s]+/).forEach(x => {
        const hex = normColorHex(x);
        if (hex && cols.indexOf(hex) < 0) cols.push(hex);
      });
      if (cols.length) { rec.color = cols[0]; rec.colors = cols; }
      return rec;
    };
    const ioOf = r => {
      const inT = timeFromUrl(r.url) != null ? timeFromUrl(r.url) : tcSec(r.inTC, importFps);
      const outT = tcSec(r.outTC, importFps);
      return {
        inTime: inT, inTC: fmtTcStd(inT, importFps),
        outTime: outT, outTC: fmtTcStd(outT, importFps),
        dur: Math.max(0, (outT || 0) - (inT || 0)), note: r.note
      };
    };
    if (pageRecs.length) {
      try {
        const mk = pageRecs.filter(r => r.kind === 'marks').map(mkOf);
        const io = pageRecs.filter(r => r.kind === 'inOut').map(ioOf);
        pageAdded = (await execInPage(fnImportLogs, [mk, io])) || 0;
      } catch (e) { }
    }
    // 其他视频 → 导入明细合并（按时间码去重，历史记录显示计数）
    const cur = await chrome.storage.local.get('mpp_imported').catch(() => ({}));
    const base = (cur.mpp_imported && typeof cur.mpp_imported === 'object') ? cur.mpp_imported : {};
    let impAdded = 0;
    const impSnap = [];
    Object.keys(groups).forEach(key => {
      if (key === pageKey) return;
      impSnap.push({ key: key, before: base[key] ? JSON.parse(JSON.stringify(base[key])) : null });
      const rs = groups[key];
      const first = rs[0];
      const entry = base[key] || { title: first.title || '', url: first.url || '', marks: [], inOut: [] };
      // 按「数值时间」去重：同一行在不同 fps 下生成的 tc 字符串可能不同，按 tc 会让重复导入不断叠加
      const mkKey = m => (m && m.time != null && isFinite(m.time)) ? (Math.round(m.time * 100) / 100) : String(m && m.tc || '');
      const ioKey = u => (u && isFinite(u.inTime) && isFinite(u.outTime))
        ? (Math.round(u.inTime * 100) / 100) + '|' + (Math.round(u.outTime * 100) / 100)
        : String((u && u.inTC) + '|' + (u && u.outTC));
      const mkTcs = new Set((entry.marks || []).map(mkKey));
      const ioTcs = new Set((entry.inOut || []).map(ioKey));
      rs.forEach(r => {
        if (r.kind === 'marks') {
          const m = mkOf(r);
          const k3 = mkKey(m);
          if (mkTcs.has(k3)) return;
          entry.marks.push(m);
          mkTcs.add(k3); impAdded++;
        } else {
          const u = ioOf(r);
          const k2 = ioKey(u);
          if (ioTcs.has(k2)) return;
          entry.inOut.push(u);
          ioTcs.add(k2); impAdded++;
        }
      });
      if (!entry.title && first.title) entry.title = first.title;
      if (!entry.url && first.url) entry.url = first.url;
      base[key] = entry;
    });
    if (impAdded) await chrome.storage.local.set({ mpp_imported: base }).catch(() => { });
    // 只导入其他视频时页面没有压栈：补一个标记，保证 Z / 撤销按顺序生效
    if (!pageAdded) { try { await execInPage(fnPushImportMarker); } catch (e) { } }
    const impEntry = { entries: impSnap, pageAdded: pageAdded };
    importUndoStack.push(impEntry);
    panelToast('已导入 ' + Object.keys(groups).length + ' 个视频 · ' + (pageAdded + impAdded) + ' 条记录',
      { action: { label: '撤销', fn: () => { undoImportEntry(impEntry); } } });
    if (qcFiles.length) {
      try {
        await openQcImport({ files: qcFiles });
      } catch (e) { }
    }
    loadHistory();
    load(true);
  }

  // ─── 备注自动匹配（双向，应用前弹窗确认）───
  //   片段 ← 区间内标记的备注；标记 ← 覆盖它的片段备注；合并用 & 符号
  // 备注分段：只按带空格的 ' & ' / ' / ' 拆（紧凑合并后的「备注A&B」算一个整体，二次匹配时不会拆坏）
  function splitNoteParts(str) {
    return String(str || '').split(/\s+&\s+|\s+\/\s+/).map(x => x.trim()).filter(Boolean);
  }
  function commonPrefix(a, b) {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return a.slice(0, i);
  }
  function commonSuffix(a, b) {
    let i = 0;
    while (i < a.length && i < b.length && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
    return a.slice(a.length - i);
  }
  // 合并重复内容：「备注A」「备注B」→「备注A&B」；公共后缀同理（A备注 / B备注 → A&B备注）
  function compactNoteParts(parts) {
    const list = parts.slice();
    let guard = 0;
    while (list.length > 1 && guard++ < 60) {
      let merged = false;
      for (let i = 0; i < list.length && !merged; i++) {
        for (let j = i + 1; j < list.length && !merged; j++) {
          const a = list[i], b = list[j];
          if (!a || !b) continue;
          const pre = commonPrefix(a, b);
          const suf = commonSuffix(a, b);
          const canPre = pre.length > 0 && pre.length < a.length && pre.length < b.length;
          const canSuf = suf.length > 0 && suf.length < a.length && suf.length < b.length;
          if (!canPre && !canSuf) continue;
          let comb;
          if (canPre && (!canSuf || pre.length >= suf.length)) {
            comb = pre + a.slice(pre.length) + '&' + b.slice(pre.length);
          } else {
            comb = a.slice(0, a.length - suf.length) + '&' + b.slice(0, b.length - suf.length) + suf;
          }
          list.splice(j, 1);
          list.splice(i, 1, comb);
          merged = true;
        }
      }
      if (!merged) break;
    }
    return list;
  }
  function mergeNotes(base, extras) {
    const before = String(base || '').trim();
    const parts = splitNoteParts(before);
    (extras || []).forEach(x => {
      const v = String(x || '').trim();
      if (!v) return;
      if (before.indexOf(v) >= 0) return;                    // 原文里已包含
      if (parts.some(p => p === v || p.indexOf(v) >= 0)) return;
      parts.push(v);
    });
    if (!parts.length) return before;
    return compactNoteParts(parts).join(' & ');
  }
  // 按「勾选的记录」生成匹配建议：选中标记 → 从包含它的片段里找备注；选中片段 → 从区间内的标记里找备注
  function proposeMatch() {
    const mk = (logs && logs.marks) || [];
    const io = (logs && logs.inOut) || [];
    const out = [];
    const selMk = [...sel.mk].sort((a, b) => a - b);
    const selIo = [...sel.io].sort((a, b) => a - b);
    selMk.forEach(i => {
      const m = mk[i];
      if (!m || !isFinite(m.time)) return;
      const covers = io.filter(u => u && u.note && isFinite(u.inTime) && isFinite(u.outTime) && u.outTime >= u.inTime
        && m.time >= u.inTime - 0.001 && m.time <= u.outTime + 0.001);
      if (!covers.length) return;
      const before = String(m.note || '').trim();
      const after = mergeNotes(before, covers.map(u => u.note));
      if (after === before) return;
      out.push({
        type: 'mk', i: i, tc: m.tc || '', before: before, after: after,
        sources: covers.map(u => '片段 ' + (u.inTC || '') + '–' + (u.outTC || ''))
      });
    });
    selIo.forEach(i => {
      const u = io[i];
      const a = Number(u && u.inTime), b = Number(u && u.outTime);
      if (!u || !isFinite(a) || !isFinite(b) || b < a) return;
      const inside = mk.filter(m => m && m.note && isFinite(m.time) && m.time >= a - 0.001 && m.time <= b + 0.001);
      if (!inside.length) return;
      const before = String(u.note || '').trim();
      const after = mergeNotes(before, inside.map(m => m.note));
      if (after === before) return;
      out.push({
        type: 'io', i: i, tc: (u.inTC || '') + ' – ' + (u.outTC || ''), before: before, after: after,
        sources: inside.map(m => '标记 ' + (m.tc || ''))
      });
    });
    return out;
  }
  function matchNotesDlg(list) {
    return new Promise(resolve => {
      const old = document.getElementById('mpp-match');
      if (old) old.remove();
      const m = document.createElement('div');
      m.id = 'mpp-match';
      m.className = 'mpp-mask';
      m.innerHTML =
        '<div class="mpp-modal wide match-modal">' +
          '<div class="mpp-modal-title">匹配备注</div>' +
          
          '<div class="match-list">' + list.map((x, k) =>
            '<div class="match-row" data-k="' + k + '">' +
              '<label class="match-chk"><input type="checkbox" class="mchk" checked></label>' +
              '<div class="match-main">' +
                '<div class="match-head">' +
                  '<span class="match-kind ' + (x.type === 'mk' ? 'mk' : 'io') + '">' + (x.type === 'mk' ? '标记' : '片段') + '</span>' +
                  '<span class="match-tc mono">' + esc(x.tc) + '</span>' +
                  '<span class="match-src" title="' + esc((x.sources || []).join('、')) + '">来自 ' + esc((x.sources || []).join('、')) + '</span>' +
                '</div>' +
                '<div class="match-line"><span class="match-lbl">原备注</span>' +
                  (x.before ? '<span class="match-before">' + esc(x.before) + '</span>' : '<i class="match-before dim">（无备注）</i>') + '</div>' +
                '<div class="match-line"><span class="match-lbl">匹配后</span>' +
                  '<textarea class="match-input" rows="2" spellcheck="false">' + esc(x.after) + '</textarea></div>' +
              '</div>' +
            '</div>'
          ).join('') + '</div>' +
          '<div class="mpp-modal-actions">' +
            '<button type="button" class="mpp-cancel">取消</button>' +
            '<button type="button" class="mpp-ok">应用所选</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(m);
      const done = v => { m.remove(); resolve(v); };
      // 勾选切换：未勾选的行变淡
      m.querySelectorAll('.match-row').forEach(row => {
        const box = row.querySelector('.mchk');
        if (box) box.addEventListener('change', () => row.classList.toggle('off', !box.checked));
      });
      m.querySelector('.mpp-cancel').addEventListener('click', () => done(null));
      m.querySelector('.mpp-ok').addEventListener('click', () => {
        const picked = [];
        m.querySelectorAll('.match-row').forEach(row => {
          const box = row.querySelector('.mchk');
          if (!box || !box.checked) return;
          const k = parseInt(row.dataset.k, 10);
          const x = list[k];
          if (!x) return;
          const ta = row.querySelector('.match-input');
          picked.push({ type: x.type, i: x.i, value: ta ? ta.value.trim() : x.after });
        });
        if (!picked.length) { panelToast('没有勾选要应用的记录'); return; }
        done(picked);
      });
      m.addEventListener('click', e => { if (e.target === m) done(null); });
      const onKey = e => { if (e.key === 'Escape') { document.removeEventListener('keydown', onKey); done(null); } };
      document.addEventListener('keydown', onKey);
    });
  }
  async function matchClipNotes() {
    const list = proposeMatch();
    if (!list.length) { panelToast('勾选的记录没有可匹配的备注'); return; }
    const picked = await matchNotesDlg(list);
    if (!picked) return;
    let done = 0;
    for (const x of picked) {
      const rec = x.type === 'mk' ? logs.marks[x.i] : logs.inOut[x.i];
      if (!rec) continue;
      try {
        const ok2 = await execInPage(fnSetNote, [x.type, x.i, x.value, fpOf(x.type, rec)]);
        if (ok2) done++;
      } catch (e) { }
    }
    panelToast(done ? ('已匹配 ' + done + ' 条备注') : '匹配失败');
    if (done) load(true);
  }

  function loadHistory() {
    // 历史记录全局生效：合并扩展级索引（跨网站汇总）+ 当前页面本地索引（兼容旧数据 / 未同步页面）+ 导入日志明细
    const pageP = execInPage(fnGetHistory).catch(() => null);
    const storeP = chrome.storage.local.get('mpp_history').then(({ mpp_history }) =>
      (mpp_history && typeof mpp_history === 'object') ? mpp_history : {}
    ).catch(() => ({}));
    const importedP = chrome.storage.local.get('mpp_imported').then(({ mpp_imported }) =>
      (mpp_imported && typeof mpp_imported === 'object') ? mpp_imported : {}
    ).catch(() => ({}));
    const goneP = chrome.storage.local.get('mpp_hist_gone').then(({ mpp_hist_gone }) =>
      (mpp_hist_gone && typeof mpp_hist_gone === 'object') ? mpp_hist_gone : {}
    ).catch(() => ({}));
    const gmP = chrome.storage.local.get('mpp_hist_group_map').then(({ mpp_hist_group_map }) =>
      (mpp_hist_group_map && typeof mpp_hist_group_map === 'object') ? mpp_hist_group_map : {}
    ).catch(() => ({}));
    Promise.all([pageP, storeP, importedP, goneP, gmP]).then(([pageRes, storeMap, importedMap, goneMap, groupMap]) => {
      histGroupMap = Object.assign({}, groupMap || {});
      const gone = goneMap || {};
      let goneChanged = false;
      const map = {};
      const pageTimes = {};   // key → { times:Set, ioKeys:Set }（只用于显示层的并集计数）
      Object.keys(storeMap).forEach(k => {
        const e = storeMap[k] || {};
        if ((e.marks || 0) + (e.inOut || 0) > 0) map[k] = e;
      });
      // 当前页面已无记录的 key：从全局索引清除（记录被删后历史列表不残留）
      if (pageRes && Array.isArray(pageRes.zeroKeys)) {
        pageRes.zeroKeys.forEach(k => delete map[k]);
      }
      Object.keys(gone).forEach(k => { if (map[k]) delete map[k]; });
      const pageItems = pageRes && Array.isArray(pageRes.items) ? pageRes.items : [];
      pageItems.forEach(it => {
        if ((it.marks || 0) + (it.inOut || 0) <= 0) return;
        const tGone = Number(gone[it.key] || 0);
        if (tGone) {
          // 记录时间晚于墓碑 = 删除之后又打过新记录 → 解除墓碑
          if (Number(it.savedAt || 0) > tGone) { delete gone[it.key]; goneChanged = true; }
          else return;   // 旧记录：当作已删除
        }
        map[it.key] = { title: it.title || '', group: it.group || '', url: it.url || '', marks: it.marks, inOut: it.inOut,
          savedAt: Number(it.savedAt) || 0, createdAt: Number(it.createdAt) || Number(it.savedAt) || 0 };
        pageTimes[it.key] = {
          times: new Set(Array.isArray(it.times) ? it.times : []),
          ioKeys: new Set(Array.isArray(it.ioKeys) ? it.ioKeys : [])
        };
      });
      // 写回仅限本地索引（不包含导入计数，避免重复累积）；墓碑有变化时一起写回
      const patch = { mpp_history: map };
      if (goneChanged) patch.mpp_hist_gone = gone;
      chrome.storage.local.set(patch).catch(() => { });
      // 显示层合并导入日志明细：与本地记录冲突时计数相加，标题 / 链接优先取已有
      Object.keys(importedMap).forEach(k => {
        const e = importedMap[k] || {};
        const mk = Array.isArray(e.marks) ? e.marks.length : 0;
        const io = Array.isArray(e.inOut) ? e.inOut.length : 0;
        if (mk + io === 0) return;
        if (Number(gone[k] || 0)) return;   // 已删除（墓碑未解除）→ 不再显示
        const base = pageTimes[k];
        if (base) {
          // 并集：同一时间码只算一次（重复导入同一张表不会再让计数膨胀）
          let extraMk = 0, extraIo = 0;
          (e.marks || []).forEach(m => {
            const t = (m && m.time != null && isFinite(m.time)) ? Math.round(Number(m.time) * 100) / 100 : null;
            if (t == null) { extraMk++; return; }
            if (!base.times.has(t)) { base.times.add(t); extraMk++; }
          });
          (e.inOut || []).forEach(u => {
            const key = (u && isFinite(u.inTime) && isFinite(u.outTime))
              ? (Math.round(u.inTime * 100) / 100) + '|' + (Math.round(u.outTime * 100) / 100)
              : (u && u.inTC ? (u.inTC + '|' + u.outTC) : null);
            if (key == null) { extraIo++; return; }
            if (!base.ioKeys.has(key)) { base.ioKeys.add(key); extraIo++; }
          });
          map[k] = {
            title: map[k].title || e.title || '',
            group: map[k].group || e.group || '',
            url: map[k].url || e.url || '',
            marks: (map[k].marks || 0) + extraMk,
            inOut: (map[k].inOut || 0) + extraIo,
            savedAt: map[k].savedAt || 0,
            createdAt: map[k].createdAt || 0
          };
          return;
        }
        if (map[k]) {
          map[k] = {
            title: map[k].title || e.title || '',
            group: map[k].group || e.group || '',
            url: map[k].url || e.url || '',
            marks: (map[k].marks || 0) + mk,
            inOut: (map[k].inOut || 0) + io,
            savedAt: map[k].savedAt || 0,
            createdAt: map[k].createdAt || 0
          };
        } else {
          map[k] = { title: e.title || '', group: e.group || '', url: e.url || '', marks: mk, inOut: io };
        }
      });
      histItems = Object.keys(map).map(k => ({
        key: k,
        title: map[k].title || '',
        autoGroup: String(map[k].group || '').trim() || histGroupFromTitle(map[k].title || ''),
        group: histGroupMap[k] || String(map[k].group || '').trim() || histGroupFromTitle(map[k].title || ''),
        url: map[k].url || '',
        marks: map[k].marks || 0,
        inOut: map[k].inOut || 0,
        addedAt: Number(map[k].createdAt) || Number(map[k].savedAt) || 0,
        savedAt: Number(map[k].savedAt) || 0
      }));
      // 清理已不存在记录的手动分组
      let gmChanged = false;
      Object.keys(histGroupMap).forEach(k => { if (!(k in map)) { delete histGroupMap[k]; gmChanged = true; } });
      if (gmChanged) chrome.storage.local.set({ mpp_hist_group_map: histGroupMap }).catch(() => { });
      sortHistItems();
      renderHistory();
      restoreHistSel();
    }).catch(() => { histItems = []; renderHistory(); });
  }

  // 历史排序：添加时间 / 修改时间 / 名称（选择记在本机）
  const HIST_SORT_KEY = 'mpp_hist_sort';
  const HIST_SORT_DIR_KEY = 'mpp_hist_sort_dir';
  function histSortMode() {
    try {
      const v = localStorage.getItem(HIST_SORT_KEY);
      return (v === 'modified' || v === 'name') ? v : 'added';
    } catch (e) { return 'added'; }
  }
  // 升序 / 降序：默认「时间类 → 新在前（desc）」「名称 → A→Z（asc）」
  function histSortDir() {
    try {
      const v = localStorage.getItem(HIST_SORT_DIR_KEY);
      if (v === 'asc' || v === 'desc') return v;
    } catch (e) { }
    return histSortMode() === 'name' ? 'asc' : 'desc';
  }
  function histSortDirSet(dir) {
    try { localStorage.setItem(HIST_SORT_DIR_KEY, dir); } catch (e) { }
    if (els.histSortDir) {
      if (!els.histSortDir.querySelector('svg')) {
        els.histSortDir.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10"/><path d="M4.5 9.5L8 13l3.5-3.5"/></svg>';
      }
      els.histSortDir.classList.toggle('asc', dir === 'asc');
      els.histSortDir.title = dir === 'asc' ? '当前升序（点击改降序）' : '当前降序（点击改升序）';
    }
  }
  function sortHistItems() {
    const mode = histSortMode();
    const desc = histSortDir() === 'desc';
    if (mode === 'name') {
      histItems.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN') * (desc ? -1 : 1));
    } else if (mode === 'modified') {
      histItems.sort((a, b) => ((b.savedAt || 0) - (a.savedAt || 0) || (b.addedAt || 0) - (a.addedAt || 0)) * (desc ? 1 : -1));
    } else {
      histItems.sort((a, b) => ((b.addedAt || 0) - (a.addedAt || 0) || (b.savedAt || 0) - (a.savedAt || 0)) * (desc ? 1 : -1));
    }
  }

  // 从标题推测所属节目（旧记录没有 group 时用）：去掉期数、分集衍生词与冒号后的看点描述
  const HIST_DERIV_RE = '(?:超前企划|加更版|加更|正片加码|纯享版|舞台纯享版|训练室全纪录|训练室|先导片|花絮|会员版|精彩看点|预告|抢先看|彩蛋|番外|特别篇|直拍|未播|精编版|复盘|备战篇)';
  function histGroupFromTitle(title) {
    let s = String(title || '').replace(/\s+/g, ' ').trim();
    const orig = s;
    if (!s) return '';
    s = s.replace(/\s*[-_|–—]?\s*(?:芒果TV|芒果tv|MangoTV|mgtv|百度网盘)[^]*$/i, '').trim();
    const ci = s.search(/[:：]/);
    if (ci > 0) s = s.slice(0, ci).trim();
    for (let guard = 0; guard < 10; guard++) {
      const before = s;
      s = s.replace(new RegExp('\\s*' + HIST_DERIV_RE + '\\s*$'), '').trim();
      s = s.replace(/\s*第\s*(?:\d+|[零一二两三四五六七八九十百]+)\s*[期集话回]\s*(?:[（(]?\s*(?:上|下|中|加更|PLUS|plus)\s*[）)]?)?\s*$/gi, '').trim();
      s = s.replace(/\s*[（(]\s*(?:上|下|中)\s*[）)]\s*$/g, '').trim();
      s = s.replace(/\s*EP\.?\s*\d+\s*$/i, '').trim();
      s = s.replace(/[\s\-–—|·:：]+$/g, '').trim();
      if (s === before) break;
    }
    return s || orig;
  }

  // 历史底部条：已选数量 + 删除 / 批量导出的可用性 + 全选文字
  function updateHistFoot() {
    const n2 = histSel.size;
    if (els.histSelInfo) els.histSelInfo.textContent = '已选 ' + n2 + ' 条记录';
    if (els.histClear) els.histClear.disabled = n2 === 0;
    if (els.histExport) els.histExport.disabled = n2 === 0;
    if (els.histGroup) {
      els.histGroup.disabled = n2 === 0;
      els.histGroup.title = n2 ? ('批量分组（已选 ' + n2 + ' 条记录）') : '批量分组（把选中的记录移动到分组）';
    }
    if (els.histAll) {
      const all = histItems.length > 0 && n2 === histItems.length;
      els.histAll.classList.toggle('on', all);
      els.histAll.setAttribute('aria-pressed', all ? 'true' : 'false');
      els.histAll.title = all ? '取消全选' : '全选';
    }
  }

  function histGroupOfItem(it) {
    if (!it) return '';
    return histGroupMap[it.key] || it.autoGroup || it.group || histGroupFromTitle(it.title || '') || it.title || it.key;
  }
  function applyHistGroups() {
    histItems.forEach(it => { it.group = histGroupMap[it.key] || it.autoGroup || histGroupFromTitle(it.title || '') || it.title || it.key; });
  }
  function saveHistGroupMap() { chrome.storage.local.set({ mpp_hist_group_map: histGroupMap }).catch(() => { }); }
  // 手动分组撤销：与删除记录一致（Ctrl+Z / Z 快捷键 + Toast 撤销按钮）
  let histGroupUndoStack = [];
  function saveHistGroupUndo() {
    try { chrome.storage.session.set({ mpp_hist_group_undo: histGroupUndoStack.slice(-30) }).catch(() => { }); } catch (e) { }
  }
  function pushHistGroupUndo() {
    histGroupUndoStack.push({ map: JSON.parse(JSON.stringify(histGroupMap)), sel: [...histSel] });
    if (histGroupUndoStack.length > 30) histGroupUndoStack.shift();
    saveHistGroupUndo();
  }
  function undoHistGroup() {
    const prev = histGroupUndoStack.pop();
    if (!prev) return false;
    saveHistGroupUndo();
    const valid = new Set(histItems.map(it => it.key));
    const nm = {};
    Object.keys(prev.map || {}).forEach(k => { if (valid.has(k)) nm[k] = prev.map[k]; });
    histGroupMap = nm;
    applyHistGroups();
    chrome.storage.local.set({ mpp_hist_group_map: histGroupMap }).catch(() => { });
    histSel = new Set((prev.sel || []).filter(k => valid.has(k)));
    saveHistSel();
    renderHistory();
    panelToast('已撤销分组');
    return true;
  }
  // 分组名输入弹窗（移动 / 重命名共用）；resolve(分组名) / resolve('') = 恢复自动 / resolve(null) = 取消
  function histGroupPrompt(title, initial, autoLabel) {
    return new Promise(resolve => {
      const old = document.getElementById('hist-gprompt');
      if (old) old.remove();
      const names = [];
      histItems.forEach(it => { const g = histGroupOfItem(it); if (g && names.indexOf(g) < 0) names.push(g); });
      const chips = names.map(nm => '<button type="button" class="hg-chip" data-g="' + esc(nm) + '">' + esc(nm) + '</button>').join('');
      const m = document.createElement('div');
      m.id = 'hist-gprompt'; m.className = 'mpp-mask';
      m.innerHTML = '<div class="mpp-modal hg-modal" role="dialog" aria-modal="true">' +
        '<div class="mpp-modal-title">' + title + '</div>' +
        '<input class="hg-input" type="text" maxlength="60" placeholder="分组名" value="' + esc(initial || '') + '">' +
        '<div class="hg-chips"><span>现有分组</span>' + (chips || '<em>暂无</em>') + '</div>' +
        '<div class="hg-err" hidden></div>' +
        '<div class="mpp-modal-actions hg-actions">' +
        (autoLabel ? '<button type="button" class="hg-auto">' + autoLabel + '</button>' : '') +
        '<span class="grow"></span><button type="button" class="hg-cancel">取消</button><button type="button" class="mpp-ok hg-save">保存</button></div></div>';
      document.body.appendChild(m);
      const input = m.querySelector('.hg-input');
      const err = m.querySelector('.hg-err');
      let done = false;
      const finish = v => {
        if (done) return; done = true;
        try { document.removeEventListener('keydown', onKey, true); } catch (e) { }
        try { m.remove(); } catch (e) { }
        resolve(v);
      };
      const submit = () => {
        let v = input.value.trim();
        if (!v) { err.hidden = false; err.textContent = '请输入分组名'; try { input.focus(); } catch (e) { } return; }
        if (v.length > 60) v = v.slice(0, 60);
        finish(v);
      };
      const onKey = e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); }
      };
      document.addEventListener('keydown', onKey, true);
      m.addEventListener('click', e => {
        if (e.target === m) { finish(null); return; }
        if (e.target.closest('.hg-cancel')) { finish(null); return; }
        if (e.target.closest('.hg-save')) { submit(); return; }
        if (e.target.closest('.hg-auto')) { finish(''); return; }
        const chip = e.target.closest('.hg-chip');
        if (chip) { input.value = chip.dataset.g || ''; err.hidden = true; try { input.focus(); } catch (e2) { } }
      });
      setTimeout(() => { try { input.focus(); input.select(); } catch (e) { } }, 30);
    });
  }
  async function histMoveDialog(key) {
    const it = histItems.find(x => x.key === key);
    if (!it) return;
    const cur = histGroupOfItem(it);
    const name = await histGroupPrompt('移动到分组', cur, '恢复自动分组');
    if (name == null || name === cur) return;
    pushHistGroupUndo();
    if (name === '') delete histGroupMap[key];
    else histGroupMap[key] = name;
    applyHistGroups();
    saveHistGroupMap();
    renderHistory();
    saveHistSel();
    panelToast(name === '' ? '已恢复自动分组' : '已移动到「' + name + '」', { action: { label: '撤销', fn: () => undoHistGroup() } });
  }
  async function histRenameGroup(oldName) {
    if (!oldName) return;
    const name = await histGroupPrompt('重命名本组', oldName, null);
    if (name == null || name === oldName) return;
    pushHistGroupUndo();
    let cnt = 0;
    histItems.forEach(it => {
      if (histGroupOfItem(it) === oldName) { histGroupMap[it.key] = name; cnt++; }
    });
    if (!cnt) { histGroupUndoStack.pop(); return; }
    applyHistGroups();
    saveHistGroupMap();
    renderHistory();
    saveHistSel();
    panelToast('已重命名分组', { action: { label: '撤销', fn: () => undoHistGroup() } });
  }

  // 历史：按节目分组（组可全选 / 折叠 / 展开，折叠状态记在本机）
  let histCollapsed = new Set();
  try {
    const _hc = JSON.parse(localStorage.getItem('mpp_hist_collapsed') || '[]');
    if (Array.isArray(_hc)) histCollapsed = new Set(_hc.map(String));
  } catch (e) { }
  function saveHistCollapsed() {
    try { localStorage.setItem('mpp_hist_collapsed', JSON.stringify([...histCollapsed])); } catch (e) { }
  }
  function syncHistGroupChecks() {
    const list = els.histList;
    if (!list) return;
    list.querySelectorAll('.hist-group').forEach(g => {
      const items = [...g.querySelectorAll('.hist-item')];
      const cnt = items.filter(r => histSel.has(r.dataset.key)).length;
      const cb = g.querySelector('.hist-gchk');
      if (!cb) return;
      cb.checked = items.length > 0 && cnt === items.length;
      cb.indeterminate = cnt > 0 && cnt < items.length;
    });
  }
  function renderHistory() {
    const list = els.histList;
    if (!list) return;
    list.innerHTML = '';
    updateHistFoot();
    if (!histItems.length) {
      list.innerHTML = '<div class="hist-empty">暂无历史记录</div>';
      return;
    }
    // 按节目分组（沿用当前排序里的首次出现顺序）
    const groups = [];
    const gmap = new Map();
    histItems.forEach(it => {
      const g = histGroupOfItem(it);
      let arr = gmap.get(g);
      if (!arr) { arr = { name: g, items: [] }; gmap.set(g, arr); groups.push(arr); }
      arr.items.push(it);
    });
    groups.forEach(gr => {
      const wrap = document.createElement('div');
      wrap.className = 'hist-group' + (histCollapsed.has(gr.name) ? ' collapsed' : '');
      wrap.dataset.group = gr.name;
      const head = document.createElement('div');
      head.className = 'hist-ghead';
      head.innerHTML = '<span class="hist-gchev" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"/></svg></span>' +
        '<input type="checkbox" class="chk hist-gchk" title="全选 / 取消本组">' +
        '<span class="hist-gname" title="' + esc(gr.name) + '">' + esc(gr.name) + '</span>' +
        '<span class="hist-gcount">' + gr.items.length + '</span>' +
        '<button type="button" class="hist-gedit" title="重命名本组" aria-label="重命名本组"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.6 2.8l3.6 3.6"/><path d="M3 13l1-4 7.2-7.2 3.6 3.6L7.6 12z"/></svg></button>';
      wrap.appendChild(head);
      const body = document.createElement('div');
      body.className = 'hist-gbody';
      gr.items.forEach(it => {
        const row = document.createElement('div');
        row.className = 'hist-item' + (histSel.has(it.key) ? ' sel' : '');
        row.dataset.key = it.key;
        row.dataset.url = it.url || '';
        const titleTxt = it.title || it.key;
        // 组内行：标题以组名开头时只显示分集部分，避免每行重复节目名
        let disp = titleTxt;
        if (titleTxt.indexOf(gr.name) === 0) {
          const sub = titleTxt.slice(gr.name.length).replace(/^[\s\-–—|·:：]+/, '').trim();
          if (sub) disp = sub;
        }
        row.innerHTML =
          '<input type="checkbox" class="chk"' + (histSel.has(it.key) ? ' checked' : '') + '>' +
          '<span class="hist-t" title="' + esc(titleTxt) + '">' + esc(disp) + '</span>' +
          '<button type="button" class="hist-mv" title="移动到分组" aria-label="移动到分组"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5a1 1 0 0 1 1-1h3l1.3 1.5h5.2a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1z"/></svg></button>' +
          '<span class="hist-meta">' + it.marks + '标记·' + it.inOut + '片段</span>';
        body.appendChild(row);
      });
      wrap.appendChild(body);
      list.appendChild(wrap);
    });
    syncHistGroupChecks();
  }

  // ─── 标题编辑：点击面板下方标题就地改名，同步历史记录（仅有效打点页面可编辑）──
  let pageValid = false;
  function bindTitleEdit() {
    const el = els.pageTitle;
    if (!el) return;
    el.addEventListener('click', e => {
      if (!pageValid) return;   // 未开启「应用于当前网页」的普通网页仅展示，不可改名

      // 已在编辑态（如连点）时直接复用现有输入框，避免出现两个标题
      const wrap = el.parentElement;
      const existing = wrap && wrap.querySelector('.pg-title-edit');
      if (existing) { existing.focus(); return; }
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'pg-title-edit';
      const editingPage = lastBaseURL;
      input.value = el.textContent;
      input.maxLength = 80;
      input.title = '修改标题，Enter 保存，Esc 取消';
      // 输入框与标题同高：切换编辑态时布局不跳动
      input.style.height = el.getBoundingClientRect().height + 'px';
      el.hidden = true;
      wrap.appendChild(input);
      input.focus();
      // 光标与可视文本都从最左侧开始（不全选；等焦点定位稳定后再设一次）
      const caretAtStart = () => {
        try { input.setSelectionRange(0, 0); } catch (e) { }
        input.scrollLeft = 0;
      };
      caretAtStart();
      requestAnimationFrame(caretAtStart);
      let done = false;
      const finish = save => {
        if (done) return;
        done = true;
        if (input.parentElement) input.parentElement.removeChild(input);
        el.hidden = false;
        const val = save ? input.value.trim() : '';
        if (val) {
          el.textContent = val;
          execInPage(fnSetTitle, [val, editingPage]).catch(() => false).then(ok => {
            if (!ok) { panelToast('标题未保存，请确认当前视频'); load(true); }
          });
        }
      };
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      input.addEventListener('blur', () => finish(true));
    });
  }

  // ─── 设置菜单 ───────────────────────────────
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
    try { syncThemeDot(theme === 'light' ? 'light' : 'dark'); } catch (e) { }
  }

  // ─── 修改快捷键弹窗 ───────────────────────────
  const SC_PAIR_DEFS = [
    ['', '不设置'],
    ['lr', '← / →'], ['ud', '↑ / ↓'], ['pg', 'PageUp / PageDown'],
    ['comma', ', / .'], ['bracket', '【 / 】'], ['sign', '+ / -'], ['jl', 'J / L']
  ];
  const SC_ACTION_DEFS = [
    ['annotateShot', '标注截图', '打开标注窗口'], ['screenshot', '截图', '保存当前画面 PNG'], ['record', '录制', '开始 / 停止录制'],
    ['webFs', '网页全屏', '铺满当前窗口'], ['lut', '应用 LUT', '循环切换颜色查找表'], ['openLog', '打开日志记录', '以独立窗口打开日志面板']
  ];
  const SC_DEFAULTS = {
    stepFrame: 'comma', stepSecond: 'pg', speed: 'jl',
    annotateShot: ['Shift+S'], screenshot: ['S'], record: ['R'], webFs: ['P'], lut: ['Q'], openLog: []
  };
  const SC_RESERVED = ['Z', 'Ctrl+Z', 'K', 'Space', 'I', 'O', 'M', 'C', 'Escape', 'Shift+I', 'Shift+O', 'Shift+M'];
  function scNormalize(raw) {
    raw = (raw && typeof raw === 'object') ? raw : {};
    const cfg = {};
    Object.keys(SC_DEFAULTS).forEach(k => { cfg[k] = Array.isArray(SC_DEFAULTS[k]) ? SC_DEFAULTS[k].slice() : SC_DEFAULTS[k]; });
    ['stepFrame', 'stepSecond', 'speed'].forEach(k => { if (typeof raw[k] === 'string' && (raw[k] === '' || SC_PAIR_DEFS.some(([id]) => id === raw[k]))) cfg[k] = raw[k]; });
    SC_ACTION_DEFS.forEach(([k]) => { if (Array.isArray(raw[k])) cfg[k] = raw[k].filter(x => typeof x === 'string' && x && x.split('+').length <= 2).slice(0, 1); });
    return cfg;
  }
  // 按键 → 规范化的组合键文本（与页面端同一套规则）
  function scComboFromEvent(e) {
    const code = e.code || '';
    let key = '';
    if (code === 'Equal') key = e.shiftKey ? '+' : '=';
    else if (code === 'Comma') key = ',';
    else if (code === 'Period') key = '.';
    else if (code === 'BracketLeft') key = '【';
    else if (code === 'BracketRight') key = '】';
    else if (code === 'Minus') key = '-';
    else if (code === 'NumpadAdd') key = '+';
    else if (code === 'NumpadSubtract') key = '-';
    else if (code === 'Space') key = 'Space';
    else if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
    else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
    else if (/^Numpad[0-9]$/.test(code)) key = code.slice(6);
    else {
      key = e.key;
      if (key === ' ') key = 'Space';
      else if (key && key.length === 1) key = key.toUpperCase();
    }
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.metaKey) mods.push('Meta');
    if (e.shiftKey && key !== '+') mods.push('Shift');
    return (mods.length ? mods.join('+') + '+' : '') + key;
  }
  function scPretty(combo) {
    return String(combo || '').split('+').map(x => x === 'Space' ? '空格' : x).join(' + ');
  }
  function openShortcutsDlg() {
    const old = document.querySelector('.sc-mask');
    if (old) old.remove();
    getSettings().then(settings => {
      const clone = o => { const r = {}; Object.keys(o).forEach(k => { r[k] = Array.isArray(o[k]) ? o[k].slice() : o[k]; }); return r; };
      const dd = clone(scNormalize(settings && settings.shortcuts));
      let listening = null;
      const mask = document.createElement('div');
      mask.className = 'mpp-mask sc-mask';
      const pairRows = [['stepFrame', '逐帧', '后退 / 前进一帧'], ['stepSecond', '逐秒', '后退 / 前进一秒'], ['speed', '减速 / 加速', '逐级调整播放速度']];
      const pairsHtml = pairRows.map(([id, label, desc]) =>
        '<div class="sc-pair"><span class="sc-label">' + label + '<small>' + desc + '</small></span>' +
        '<span class="sc-sel"><select data-k="' + id + '">' + SC_PAIR_DEFS.map(([v, t]) => '<option value="' + v + '">' + t + '</option>').join('') + '</select></span></div>').join('');
      const actsHtml = SC_ACTION_DEFS.map(([id, label, desc]) =>
        '<div class="sc-row"><span class="sc-label">' + label + (desc ? '<small>' + desc + '</small>' : '') + '</span><span class="sc-keys">' +
        '<button type="button" class="sc-key" data-act="' + id + '" data-slot="0"></button>' +
        '</span></div>').join('');
      mask.innerHTML =
        '<div class="mpp-modal sc-modal" role="dialog" aria-modal="true" aria-label="快捷键">' +
        '<div class="sc-head"><div class="sc-heading">快捷键</div><button type="button" class="sc-close" aria-label="关闭">×</button></div>' +
        '<div class="sc-body">' +
          '<div class="sc-card"><div class="sc-card-title">步进与速度</div>' + pairsHtml + '</div>' +
          '<div class="sc-card"><div class="sc-card-title">功能快捷键</div>' + actsHtml + '</div>' +
        '</div>' +
        '<div class="sc-err" hidden></div>' +
        '<div class="sc-foot">' +
        '<button type="button" class="sk-reset">恢复默认</button><span class="grow"></span>' +
        '<button type="button" class="sc-cancel">取消</button>' +
        '<button type="button" class="sc-save">保存</button></div></div>';
      document.body.appendChild(mask);
      const errEl = mask.querySelector('.sc-err');
      const showErr = msg => { errEl.hidden = !msg; errEl.textContent = msg || ''; };
      const paint = () => {
        mask.querySelectorAll('select[data-k]').forEach(sel => { sel.value = dd[sel.dataset.k] || ''; });
        mask.querySelectorAll('.sc-key').forEach(b => {
          const act = b.dataset.act, slot = Number(b.dataset.slot);
          const val = (Array.isArray(dd[act]) ? dd[act][0] : '') || '';
          const isListen = !!(listening && listening.act === act && listening.slot === slot);
          b.textContent = isListen ? '请按键…' : (val ? scPretty(val) : '未设置');
          b.classList.toggle('on', !!val && !isListen);
          b.classList.toggle('empty', !val && !isListen);
          b.classList.toggle('listening', isListen);
        });
      };
      const close = () => { try { document.removeEventListener('keydown', onKey, true); } catch (e) { } try { mask.remove(); } catch (e) { } };
      const collect = () => {
        const out = { stepFrame: dd.stepFrame || '', stepSecond: dd.stepSecond || '', speed: dd.speed || '' };
        SC_ACTION_DEFS.forEach(([id]) => { out[id] = (Array.isArray(dd[id]) ? dd[id] : []).filter(Boolean).slice(0, 1); });
        return out;
      };
      const onKey = e => {
        if (listening) {
          e.preventDefault(); e.stopPropagation();
          try { e.stopImmediatePropagation(); } catch (er) { }
          if (e.key === 'Escape') { listening = null; paint(); return; }
          if (e.key === 'Backspace' || e.key === 'Delete') {
            dd[listening.act] = [];
            listening = null; paint(); return;
          }
          if (['Shift', 'Control', 'Alt', 'Meta'].indexOf(e.key) >= 0) return;
          const combo = scComboFromEvent(e);
          if (!combo || combo.length > 32) return;
          // 每项只能设一个组合键，且最多两个键同时按（如 Shift+S、Ctrl+1）
          if (combo.split('+').length > 2) { showErr('最多两个键同时按（例如 Shift+S、Ctrl+1）'); return; }
          dd[listening.act] = [combo];
          listening = null; showErr(''); paint(); return;
        }
        if (e.key === 'Escape') { e.preventDefault(); close(); }
      };
      document.addEventListener('keydown', onKey, true);
      paint();
      mask.addEventListener('click', e => {
        if (e.target === mask) { close(); return; }
        const kb = e.target.closest('.sc-key');
        if (kb) { listening = { act: kb.dataset.act, slot: Number(kb.dataset.slot) }; showErr(''); paint(); return; }
        if (e.target.closest('.sc-close') || e.target.closest('.sc-cancel')) { close(); return; }
        if (e.target.closest('.sk-reset')) {
          const def = clone(SC_DEFAULTS);
          Object.keys(def).forEach(k => { dd[k] = def[k]; });
          listening = null; showErr(''); paint(); return;
        }
        if (e.target.closest('.sc-save')) {
          const out = collect();
          const errs = [];
          const dupPair = (a, b) => !!(a && a === b);
          if (dupPair(out.stepFrame, out.stepSecond) || dupPair(out.stepFrame, out.speed) || dupPair(out.stepSecond, out.speed)) errs.push('成对的按键选项不能重复');
          const who = {};
          const pairKeys = { lr: ['ArrowLeft', 'ArrowRight'], ud: ['ArrowUp', 'ArrowDown'], pg: ['PageUp', 'PageDown'], comma: [',', '.'], bracket: ['【', '】'], sign: ['+', '-'], jl: ['J', 'L'] };
          const addKey = (key, label) => { if (!key) return; if (who[key]) errs.push('快捷键冲突：「' + scPretty(key) + '」同时用于「' + who[key] + '」和「' + label + '」'); else who[key] = label; };
          [['stepFrame', '逐帧'], ['stepSecond', '逐秒'], ['speed', '速度']].forEach(([k, label]) => {
            const pk = pairKeys[out[k]];
            if (pk) pk.forEach(x => addKey(x, label));
          });
          SC_ACTION_DEFS.forEach(([id, label]) => { (out[id] || []).forEach(k => addKey(k, label)); });
          SC_RESERVED.forEach(k => { if (who[k]) errs.push('「' + scPretty(k) + '」是固定的快捷键，不能用于「' + who[k] + '」'); });
          if (errs.length) { showErr([...new Set(errs)].join('；')); return; }
          chrome.runtime.sendMessage({ type: 'saveSettings', patch: { shortcuts: out } }).then(() => chrome.runtime.sendMessage({ type: 'pushSettings' })).catch(() => { });
          close();
          panelToast('快捷键已保存');
          return;
        }
      });
      mask.addEventListener('change', e => {
        const sel = e.target.closest('select[data-k]');
        if (!sel) return;
        const k = sel.dataset.k, v = sel.value;
        const prev = dd[k];
        dd[k] = v;
        if (v) ['stepFrame', 'stepSecond', 'speed'].forEach(o => { if (o !== k && dd[o] === v) dd[o] = prev || ''; });
        showErr(''); paint();
      });
      try { const first = mask.querySelector('.sc-key.on, .sc-key'); if (first) first.focus({ preventScroll: true }); } catch (e) { }
    }).catch(() => { panelToast('读取设置失败'); });
  }

  function bindSettings() {
    if (!els.btnSettings || !els.settingsMenu) return;
    els.btnSettings.addEventListener('click', e => {
      e.stopPropagation();
      if (els.modeMenu) els.modeMenu.hidden = true;
      if (els.historyMenu) els.historyMenu.hidden = true;
      els.settingsMenu.hidden = !els.settingsMenu.hidden;
    });
    document.addEventListener('click', e => {
      if (els.settingsMenu.hidden) return;
      if (!e.target.closest('#settings-menu') && !e.target.closest('#btn-settings')) {
        els.settingsMenu.hidden = true;
      }
    });
    // 录制编码已固定为 MP4 / H.264 + AAC（下拉已移除）：容器与音频编码最通用。
    // 旧的 recCodec 设置留着不影响，代码不再消费
    getSettings().then(s => {
      if (els.togBar) els.togBar.checked = s.barEnabled !== false;
      if (els.togDanmu) els.togDanmu.checked = s.danmuBlock !== false;
      if (els.togPip) els.togPip.checked = s.pipRecord === true;
      if (els.togAds) els.togAds.checked = s.adOverlay !== false;
      if (els.togRecHigh) els.togRecHigh.checked = s.recHigh === true;
      applyTheme(s.theme);
    });
    // 直播模式：状态在页面端（不落盘、直播页默认开），所以从页面读当前值来回显开关；
    // 每次打开设置菜单都同步一次，避免与页面实际状态不一致
    const syncRtSwitch = () => {
      if (!els.togRt) return;
      execInPage(fnGetRealtime).then(v => { if (els.togRt) els.togRt.checked = v === true; }).catch(() => { });
    };
    syncRtSwitch();
    if (els.btnSettings) els.btnSettings.addEventListener('click', syncRtSwitch);
    // 设置保存统一经 background 中转：面板（popup/侧边栏）关闭会中断未完成的
    // storage 异步链，切换后立即关闭面板会导致保存丢失；service worker 不随面板关闭
    const savePatch = patch => chrome.runtime.sendMessage({ type: 'saveSettings', patch }).catch(() => { });
    if (els.togAvoid) els.togAvoid.addEventListener('change', e => savePatch({ avoidTimecode: e.target.checked }));
    if (els.togPip) els.togPip.addEventListener('change', e => savePatch({ pipRecord: e.target.checked }));
    if (els.togAds) els.togAds.addEventListener('change', e => savePatch({ adOverlay: e.target.checked }));
    if (els.togBar) els.togBar.addEventListener('change', e => savePatch({ barEnabled: e.target.checked }));
    // 直播模式：只改页面状态，不写设置（默认关闭 / 每次手动开；直播页默认开）
    if (els.togRt) els.togRt.addEventListener('change', e => {
      const want = e.target.checked;
      execInPage(fnSetRealtime, [want]).then(v => {
        if (els.togRt && v !== want) { els.togRt.checked = v === true; panelToast('当前页面不支持该开关'); }
      }).catch(() => {
        if (els.togRt) els.togRt.checked = !want;
        panelToast('当前页面不支持该开关');
      });
    });
    if (els.togDanmu) els.togDanmu.addEventListener('change', e => savePatch({ danmuBlock: e.target.checked }));
    // 网页全屏按钮：视频铺满当前窗口（非浏览器全屏），ESC 退出；反馈提示统一显示在网页
    if (els.btnWebFs) els.btnWebFs.addEventListener('click', () => {
      execInPage(fnToggleWebFs).then(() => {
        if (els.settingsMenu) els.settingsMenu.hidden = true;
      }).catch(() => execInPage(fnToast, ['当前页面无视频']).catch(() => { }));
    });
    // v2.0：教程帮助按钮 → 新标签页打开 help.html
    if (els.btnHelp) els.btnHelp.addEventListener('click', () => {
      if (els.settingsMenu) els.settingsMenu.hidden = true;
      chrome.tabs.create({ url: chrome.runtime.getURL('help.html') }).catch(() => { });
    });
    if (els.togAll) els.togAll.addEventListener('change', async e => {
      const enable = e.target.checked;
      if (enable) {
        // 无页面数据时回退到当前活动标签页地址（activeTab 授权范围内可读）
        if (!curHost) {
          try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab && tab.url) {
              const u = new URL(tab.url);
              if (u.protocol === 'http:' || u.protocol === 'https:') { curOrigin = u.origin; curHost = u.hostname; }
            }
          } catch (err) { }
        }
        if (!curHost) {
          e.target.checked = false;
          execInPage(fnToast, ['无法获取当前网页地址，请刷新页面后重试']).catch(() => { });
          return;
        }
        const granted = await chrome.permissions.request({ origins: [curOrigin + '/*'] }).catch(() => false);
        if (!granted) {
          e.target.checked = false;
          execInPage(fnToast, ['未获得网页授权，请在浏览器弹窗中点击允许']).catch(() => { });
          return;
        }
      } else if (curHost) {
        chrome.permissions.remove({ origins: [curOrigin + '/*'] }).catch(() => { });
      }
      const s = await getSettings();
      const hosts = Array.isArray(s.activeHosts) ? s.activeHosts.slice() : [];
      if (enable && curHost) {
        if (hosts.indexOf(curHost) === -1) hosts.push(curHost);
      } else if (curHost) {
        const i = hosts.indexOf(curHost);
        if (i !== -1) hosts.splice(i, 1);
      }
      s.activeHosts = hosts;
      await chrome.storage.local.set({ mpp_settings: s });
      load(true);
    });
    if (els.togRecHigh) els.togRecHigh.addEventListener('change', e => {
      savePatch({ recHigh: e.target.checked });
      panelToast(e.target.checked ? '录制改用 H.264 High（失败会自动改用 WebM）' : '录制使用 H.264 Baseline');
    });
    chrome.runtime.sendMessage({ type: 'pushSettings' }).catch(() => { });
  }

  // _test：仅供开发自检脚本调用（Material/qc-dev/test-panel-ui.js），扩展运行时不使用
  return { init, load, setTab, _test: { qcDialog, openQcImport, buildQcCands, chooseTcForm, analyzeTcInput, firstSixDigit, exportHistory, mergeNotes, markColors, markColorNames, openShortcutsDlg, scNormalize, scComboFromEvent, histGroupFromTitle } };
})();
