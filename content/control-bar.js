/**
 * MG Player+ v2.0 — Video control bar
 */
(function () {
  let video;
  let FPS = 25;
  window.__mgpFps = FPS;
  // 录制 remux（fMP4 → 经典 MP4）：IIFE 启动时捕获引用，防止页面脚本事后篡改 window.MPGRemux
  const MPGRemuxRef = (typeof window !== 'undefined' && window.MPGRemux) ? window.MPGRemux : null;
  // 录制色彩：不再做「压缩到 16-235 + 改写容器标签」那套（会把饱和度吃掉、画面发灰），
  // 改为**只补偿编码器的色度收缩**：
  // Chromium 的 H.264 编码器把色度按 limited 范围缩放（×224/255 ≈ 0.878）却把文件标成
  // full-range，于是录出来的饱和色整体发灰（纯红 255,0,0 解回 230,0,0、绿带上红边）。
  // 绘制时预先把饱和度放大 1/0.878 ≈ 113.9% 正好抵消：端到端实测最大偏差 21 → 3 级
  // （8 色块图，见 Material/qc-dev/probe-color-variants.js 的 D 变体）。
  // saturate 只动色度，黑白与灰阶不受影响 —— 比之前那套范围压缩安全得多。
  // 若某些机型的编码器本就正确（不收缩色度），这里最多过饱和约 14%，且色度会被编码器上限截住，
  // 不会失控；实测把系数加到 1.20 结果与 1.139 完全一致（已被截断）。
  const REC_SAT_FIX = 'saturate(113.9%)';
  const BTN = '36px';
  const MARK_COLORS = { red: '#e74c3c', orange: '#ff7a1a', blue: '#3498db', green: '#2ecc71', gray: '#9aa0a6' };
  const MARK_COLOR_NAMES = { red: '红', orange: '橙', blue: '蓝', green: '绿', gray: '灰' };
  // 标记点颜色支持多个：colors 存全部，color 保留第一个（兼容旧版本 / 旧记录）
  function markColorsOf(m) {
    if (!m) return [];
    const raw = Array.isArray(m.colors) && m.colors.length ? m.colors : (m.color ? [m.color] : []);
    const out = [];
    raw.forEach(c => {
      if (typeof c !== 'string' || !c) return;
      // 导入的表格可能给中文颜色名（红 / 红、蓝），统一转成 hex
      String(c).split(/[、,&/，;；\s]+/).forEach(x => {
        const t = String(x || '').trim();
        if (!t) return;
        const hex = /^#[0-9a-fA-F]{3,8}$/.test(t) ? t.toLowerCase()
          : (Object.keys(MARK_COLORS).find(k => MARK_COLOR_NAMES[k] === t.replace(/色$/, '')) ? MARK_COLORS[Object.keys(MARK_COLORS).find(k => MARK_COLOR_NAMES[k] === t.replace(/色$/, ''))] : '');
        if (hex && out.indexOf(hex) < 0) out.push(hex);
      });
    });
    return out;
  }
  function setMarkColorsOn(rec, list) {
    if (!rec) return;
    const arr = [];
    (Array.isArray(list) ? list : (list ? [list] : [])).forEach(c => { if (typeof c === 'string' && c && arr.indexOf(c) < 0) arr.push(c); });
    if (!arr.length) { delete rec.color; delete rec.colors; }
    else { rec.color = arr[0]; rec.colors = arr; }
  }
  // ─── 快捷键配置（设置 → 修改快捷键；页面刷新后新代码自动生效）────────────
  // 逐帧/逐秒/加减速：成对选择（默认方向键不绑定，可在设置里改成左右/上下等）
  const STEP_PAIRS = {
    lr: { label: '← / →', prev: 'ArrowLeft', next: 'ArrowRight' },
    ud: { label: '↑ / ↓', prev: 'ArrowUp', next: 'ArrowDown' },
    pg: { label: 'PageUp / PageDown', prev: 'PageUp', next: 'PageDown' },
    comma: { label: ', / .', prev: ',', next: '.' },
    bracket: { label: '【 / 】', prev: '【', next: '】' },
    sign: { label: '+ / -', prev: '+', next: '-' },
    jl: { label: 'J / L', prev: 'J', next: 'L' }
  };
  const DEFAULT_SHORTCUTS = {
    stepFrame: 'comma', stepSecond: 'pg', speed: 'jl',
    annotateShot: ['Shift+S'], screenshot: ['S'], record: ['R'], webFs: ['P'], lut: ['Q'], openLog: []
  };
  const SHORTCUT_ACTIONS = ['annotateShot', 'screenshot', 'record', 'webFs', 'lut', 'openLog'];
  function shortcutsCfg() {
    let raw = {};
    try { raw = (window.__mgpSettings && window.__mgpSettings.shortcuts && typeof window.__mgpSettings.shortcuts === 'object') ? window.__mgpSettings.shortcuts : {}; } catch (e) { }
    const cfg = {};
    Object.keys(DEFAULT_SHORTCUTS).forEach(k => {
      cfg[k] = Array.isArray(DEFAULT_SHORTCUTS[k]) ? DEFAULT_SHORTCUTS[k].slice() : DEFAULT_SHORTCUTS[k];
    });
    ['stepFrame', 'stepSecond', 'speed'].forEach(k => {
      if (typeof raw[k] === 'string' && (raw[k] === '' || STEP_PAIRS[raw[k]])) cfg[k] = raw[k];
    });
    SHORTCUT_ACTIONS.forEach(k => {
      if (Array.isArray(raw[k])) cfg[k] = raw[k].filter(x => typeof x === 'string' && x && x.split('+').length <= 2).slice(0, 1);
    });
    return cfg;
  }
  // 按键 → 规范化的组合键文本（与设置弹窗同一套规则）
  function eventCombo(e) {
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
  function isTypingEvt(e) {
    // 自身 closed shadow 内的输入框：composedPath 可能拿不到内部节点，直接看 activeElement
    try {
      if (shadow && shadow.activeElement) {
        const a = shadow.activeElement;
        if (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable) return true;
      }
    } catch (e2) { }
    let path = [];
    try { path = (e.composedPath && e.composedPath()) || []; } catch (e2) { path = []; }
    if (!path.length) path = [e.target];
    for (const n of path) {
      if (!n) continue;
      if (n.tagName === 'INPUT' || n.tagName === 'TEXTAREA' || n.isContentEditable) return true;
    }
    return false;
  }
  function runShortcutAction(act) {
    switch (act) {
      case 'annotateShot': openAnnotate(); return;
      case 'screenshot': captureScreenshot(false); return;
      case 'record': toggleRecording().catch(() => { }); return;
      case 'webFs': toggleWebFsKey(); return;
      case 'lut': toggleLut(); return;
      case 'openLog': requestLogWindow(); return;
    }
  }
  // 网页标题：直接读取 <title> 字段完整文本
  // ─── 自动标题：芒果TV = 系列名 + 分集名 + 期数；百度网盘 = 视频文件名（去扩展名）───
  const DERIV_RE_SRC = '(?:超前企划|加更版|加更|正片加码|纯享版|舞台纯享版|训练室全纪录|训练室|先导片|花絮|会员版|精彩看点|预告|抢先看|彩蛋|番外|特别篇|直拍|未播|精编版|复盘|备战篇)';
  function stripTitleSiteSuffix(t) {
    let s = String(t || '').replace(/\s+/g, ' ').trim();
    // 站点后缀：芒果TV / 百度网盘（标题末尾通常带 " - 站点名..." 或 "_站点名"）
    s = s.replace(new RegExp('\\s*[-_|–—]?\\s*(?:芒果TV|芒果tv|MangoTV|mgtv)\\s*[-_|–—]?[^]*$', 'i'), '').trim();
    s = s.replace(/\s*[-_|–—]?\s*百度网盘[^]*$/i, '').trim();
    // 标题里如果还带站点名前缀（如 "我在@芒果TV 看..."）也清掉
    s = s.replace(/^(?:我在\s*@?\s*芒果TV\s*看|芒果TV\s*[-_|:：]?\s*)/i, '').trim();
    return s;
  }
  function fileTitleFromName(name) {
    const s = String(name || '').replace(/\.(mp4|mkv|mov|avi|flv|wmv|webm|m4v|ts|m2ts|mts|rmvb|rm|3gp|mpg|mpeg|vob|f4v|asf|divx|dat)$/i, '');
    return s.replace(/\s+/g, ' ').trim();
  }
  function baseNameOfPath(p) {
    let s = String(p || '');
    try { s = decodeURIComponent(s); } catch (e) { }
    s = s.replace(/\\/g, '/').replace(/[?#].*$/, '').replace(/\/+$/, '');
    const seg = s.split('/').filter(Boolean).pop() || '';
    try { s = decodeURIComponent(seg); } catch (e) { s = seg; }
    return fileTitleFromName(s);
  }
  function baiduFpathRaw() {
    try {
      const urls = [String(location.href || ''), String(location.hash || '')];
      for (const u of urls) {
        const m = /[?&](?:amp;)?fpath=([^&#]+)/i.exec(u);
        if (m && m[1]) { try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } }
      }
    } catch (e) { }
    return '';
  }
  // 从自动标题里还原「节目 / 系列」：去掉期数、分集衍生词、季数上下标等尾部
  function groupFromAutoTitle(title) {
    let s = String(title || '').replace(/\s+/g, ' ').trim();
    const orig = s;
    if (!s) return '';
    for (let guard = 0; guard < 10; guard++) {
      const before = s;
      s = s.replace(new RegExp('\\s*' + DERIV_RE_SRC + '\\s*$'), '').trim();
      s = s.replace(/\s*第\s*(?:\d+|[零一二两三四五六七八九十百]+)\s*[期集话回]\s*(?:[（(]?\s*(?:上|下|中|加更|PLUS|plus)\s*[）)]?)?\s*$/gi, '').trim();
      s = s.replace(/\s*[（(]\s*(?:上|下|中)\s*[）)]\s*$/g, '').trim();
      s = s.replace(/\s*EP\.?\s*\d+\s*$/i, '').trim();
      s = s.replace(/[\s\-–—|·:：]+$/g, '').trim();
      if (s === before) break;
    }
    return s || orig;
  }
  function mgtvVideoInfo() {
    try {
      const N = window.__NUXT__;
      if (!N) return null;
      const direct = N && N.state && N.state.todos && N.state.todos.VIDEOINFO;
      if (direct && direct.video && Promise && typeof direct.video.partName === 'string') return direct;
      if (direct && direct.video) return direct;
      const seen = new Set();
      const stack = [[N, 0]];
      let scanned = 0;
      while (stack.length && scanned < 5000) {
        const item = stack.pop();
        const o = item[0], d = item[1];
        scanned++;
        if (!o || typeof o !== 'object' || d > 9 || seen.has(o)) continue;
        seen.add(o);
        if (o.video && typeof o.video.partName === 'string' && o.clip && typeof o.clip.clipName === 'string') return o;
        if (o.VIDEOINFO && o.VIDEOINFO.video) return o.VIDEOINFO;
        let ks = [];
        try { ks = Object.keys(o); } catch (e) { }
        for (const k of ks) {
          if (ks.length > 400 && k !== 'state' && k !== 'todos') continue;
          let v;
          try { v = o[k]; } catch (e) { continue; }
          if (v && typeof v === 'object') stack.push([v, d + 1]);
        }
      }
      return null;
    } catch (e) { return null; }
  }
  function mgtvAutoInfo() {
    if (!/(^|\.)mgtv\.com$/i.test(location.hostname)) return null;
    const id = (location.pathname.match(/(\d+)\.html$/) || [])[1];
    let vi = mgtvVideoInfo();
    const dataId = vi?.video?.videoId ?? vi?.video?.vid ?? vi?.video?.id;
    if (id && dataId != null && String(dataId) !== id) vi = null;
    const part = String(vi?.video?.partName || '').trim();
    const doc = stripTitleSiteSuffix(document.title);
    let full = id && String(dataId) === id ? part : '';
    // SPA 常保留首集的结构化数据。换集后只接受能匹配当前视频的条目。
    if (!full) for (const sc of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const json = JSON.parse(sc.textContent);
        for (const x of [].concat(json)) {
          if (!x || !/VideoObject|TVEpisode|Movie|Episode/.test(x['@type']) || !x.name) continue;
          const linked = String(x.url || x['@id'] || '').match(/(\d+)\.html/);
          if (linked && id ? linked[1] !== id : titleRouteChanged) continue;
          full = String(x.name);
          break;
        }
      } catch (e) { }
      if (full) break;
    }
    if (!full && titleRouteChanged) {
      full = (doc !== previousDocTitle && doc) || (part !== previousPart && part) || '';
      if (!full) return null;
    }
    if (!full) full = part || doc;
    full = stripTitleSiteSuffix(full);
    if (!full) return null;
    let series = (vi && vi.clip && typeof vi.clip.clipName === 'string') ? String(vi.clip.clipName).trim() : '';
    if (series) series = stripTitleSiteSuffix(series);
    if (!series) {
      try {
        const h = document.querySelector('.mgtv-player-aside-info__title');
        if (h) series = stripTitleSiteSuffix(String(h.textContent || '').replace(/详情.*$/, '').trim());
      } catch (e) { }
    }
    let rest = '';
    if (series && full === part && !full.startsWith(series) && /^第.*[期集话回]/.test(full)) full = series + ' ' + full;
    if (series && full.indexOf(series) === 0) {
      // 系列名可能不带年份/季数（如「示例节目」）而标题是「示例节目2026」→ 跟上紧跟的数字
      const ym = /^[0-9０-９]{1,4}/.exec(full.slice(series.length));
      if (ym) series += ym[0];
      rest = full.slice(series.length);
    } else {
      // 标题里切-series：第一个「第N期/集」、常见分集词或冒号之前
      const cutRe = new RegExp('第\\s*(?:\\d+|[零一二两三四五六七八九十百]+)\\s*[期集话回]|' + DERIV_RE_SRC);
      const mm = cutRe.exec(full);
      let cutAt = mm ? mm.index : full.search(/[:：]/);
      if (cutAt > 0) { series = full.slice(0, cutAt).trim(); rest = full.slice(cutAt); }
      else { series = ''; rest = full; }
    }
    rest = rest.replace(/^[\s\-–—|:：·]+/, '');
    let head = rest;
    const ci = rest.search(/[:：]/);
    if (ci >= 0) head = rest.slice(0, ci);
    let ep = '', label = '';
    const m = /第\s*([0-9０-９]+|[零一二两三四五六七八九十百]+)\s*([期集话回])\s*(?:[（(]?\s*(上|下|中|加更|PLUS|plus)\s*[）)]?)?/.exec(head);
    if (m) {
      ep = '第' + m[1] + m[2] + (m[3] || '');
      label = (head.slice(0, m.index) + ' ' + head.slice(m.index + m[0].length)).trim();
    } else {
      const me = /\bEP\.?\s*(\d+)\b/i.exec(head);
      if (me) { ep = 'EP' + me[1]; label = (head.slice(0, me.index) + ' ' + head.slice(me.index + me[0].length)).trim(); }
      else label = head.trim();
    }
    label = label.replace(/[\s\-–—|·:：]+/g, ' ').replace(/^[\s\-–—|·:：]+|[\s\-–—|·:：]+$/g, '').trim();
    if (label.length > 24) label = label.slice(0, 24).trim();
    if (label && (label === series || label === ep)) label = '';
    if (!series) return { title: full, group: full };
    const parts = [series];
    if (label) parts.push(label);
    if (ep) parts.push(ep);
    return { title: parts.join(' ').replace(/\s+/g, ' ').trim(), group: series };
  }
  function baiduAutoInfo() {
    if (!/^(pan|yun)\.baidu\.com$/i.test(location.hostname)) return null;
    const cand = [];
    const fp = baiduFpathRaw();
    if (fp) { const b = baseNameOfPath(fp); if (b) cand.push(b); }
    // DOM 上的文件名 / 播放标题（只取短文本）
    const sels = ['[class*="video-title"]', '[class*="videoTitle"]', '[class*="player-title"]', '[class*="playerTitle"]',
      '[class*="file-name"]', '[class*="fileName"]', '[class*="file_title"]', '[class*="fileTitle"]',
      '[class*="video-name"]', '[class*="videoName"]', '.video-title', '.file-name'];
    for (const sel of sels) {
      try {
        const els = document.querySelectorAll(sel);
        for (let i = 0; i < els.length && i < 6; i++) {
          const tx = String(els[i].textContent || '').trim();
          if (tx && tx.length <= 160) { cand.push(fileTitleFromName(tx)); break; }
        }
      } catch (e) { }
    }
    const v = window.__mgp_video || video;
    try { if (v && v.title) { const t = String(v.title).trim(); if (t && t.length <= 160) cand.push(fileTitleFromName(t)); } } catch (e) { }
    const dt = fileTitleFromName(stripTitleSiteSuffix(document.title));
    if (dt) cand.push(dt);
    try {
      const src = (v && (v.currentSrc || v.src)) || '';
      if (src) { try { const u = new URL(src, location.href); const b = baseNameOfPath(u.pathname); if (b) cand.push(b); } catch (e) { } }
    } catch (e) { }
    let title = '';
    for (const c of cand) { if (c) { title = c; break; } }
    if (!title) return null;
    return { title: title, group: groupFromAutoTitle(title) };
  }
  let titleRouteChanged = false, previousDocTitle = '', previousPart = '';
  let titleRoute = videoKey(), observedDoc = stripTitleSiteSuffix(document.title);
  let observedPart = window.__NUXT__?.state?.todos?.VIDEOINFO?.video?.partName || '';
  let autoTitleCache = {}, titleTimer;
  function trackTitleRoute() {
    const key = videoKey();
    if (key !== titleRoute) {
      previousDocTitle = observedDoc;
      previousPart = observedPart;
      titleRoute = key;
      titleRouteChanged = true;
      autoTitleCache = {};
    }
    observedDoc = stripTitleSiteSuffix(document.title);
    observedPart = window.__NUXT__?.state?.todos?.VIDEOINFO?.video?.partName || '';
  }
  function refreshEpisodeTitle() {
    trackTitleRoute();
    clearTimeout(titleTimer);
    const key = titleRoute;
    let attempt = 0;
    function refresh() {
      if (key !== videoKey() || logsKey !== key) return;
      autoTitleCache = {};
      const name = autoTitle();
      if (name && name !== key && !pendingLogs.has(key) && (logs.marks.length || logs.inOut.length)) {
        try {
          const old = JSON.parse(localStorage.getItem('mpp_titles') || '{}')[key];
          if (!old?.custom && old?.title !== name) {
            for (const row of [...logs.marks, ...logs.inOut]) {
              if (!row.title || row.title === old?.title || row.title === key) row.title = name;
            }
            saveLogs();
          }
        } catch (e) { }
      }
      if (++attempt < 5) titleTimer = setTimeout(refresh, 300 * attempt);
    }
    titleTimer = setTimeout(refresh, 120);
  }
  function autoTitleInfo() {
    trackTitleRoute();
    let key = '';
    try {
      const v = window.__mgp_video || video;
      key = location.href + '|' + document.title + '|' + (v ? (v.currentSrc || v.src || '') : '');
    } catch (e) { }
    if (autoTitleCache.key === key && autoTitleCache.part === observedPart &&
        Date.now() < autoTitleCache.until) return autoTitleCache.info;
    let info = null;
    try {
      const h = location.hostname;
      if (/(^|\.)mgtv\.com$/i.test(h)) info = mgtvAutoInfo();
      else if (/^(pan|yun)\.baidu\.com$/i.test(h)) info = baiduAutoInfo();
    } catch (e) { info = null; }
    if (!info && titleRouteChanged && /(^|\.)mgtv\.com$/i.test(location.hostname)) {
      let stored;
      try { stored = JSON.parse(localStorage.getItem('mpp_titles') || '{}')[titleRoute]; } catch (e) { }
      info = { title: stored?.custom ? titleRoute : stored?.title || titleRoute, group: stored?.group || '' };
    }
    autoTitleCache = { key, part: observedPart, info, until: Date.now() + 2500 };
    return info;
  }
  function autoTitle() { const i = autoTitleInfo(); return (i && i.title) ? i.title : ''; }
  function autoGroup() { const i = autoTitleInfo(); return (i && i.group) ? i.group : ''; }
  function pageTitle() {
    return (document.title || '').trim();
  }
  const STORAGE_KEY = 'mpp_state';
  let state = {
    inPoint: null, outPoint: null, markTime: null,
    tcMode: 'live',
    recordingStart: null
  };
  // 百度网盘：播放器不换页就换视频，URL 永远是同一个路径 —— 用「媒体地址（去掉签名参数）
  // + 页面标题」区分具体视频，否则不同视频的日志会混在同一个 key 下
  function baiduMediaKey() {
    // 百度网盘的播放地址形如 …?s/<媒体标识>&fpath=<文件路径>&…：
    // 取「s/ 之后、&fpath 之前」这一段作为视频标识。
    // 不再用页面标题参与：标题可以被用户随便改名，同一个视频改个名就会变成另一份记录。
    const urls = [String(location.href || ''), String(location.hash || '')];
    const decode = x => { try { return decodeURIComponent(x); } catch (e) { return x; } };
    for (const u of urls) {
      // 首选：明确夹在 s/ 与 &fpath 之间的那一段
      const m1 = /s\/([^&#]*?)&(?:amp;)?fpath/i.exec(u);
      if (m1 && decode(m1[1]).trim()) return 'bd:' + decode(m1[1]).trim().slice(0, 200);
      // 次选：s/ 之后到下一个参数分隔符
      const m2 = /[?&#/]s\/([^&#]+)/.exec(u);
      if (m2 && decode(m2[1]).trim()) return 'bd:' + decode(m2[1]).trim().slice(0, 200);
    }
    // 兜底 1：fpath（文件路径）本身就是稳定的媒体标识
    try {
      const f = /[?&](?:amp;)?fpath=([^&#]+)/i.exec(String(location.href || ''));
      if (f) {
        const v2 = decode(f[1]).trim();
        if (v2) return 'bd:' + v2.slice(0, 200);
      }
    } catch (e) { }
    // 兜底 2：媒体地址（去掉签名参数）
    const v = window.__mgp_video || video;
    let src = '';
    try {
      src = (v && (v.currentSrc || v.src)) || '';
      if (!src && v) { const sc = v.querySelector('source'); if (sc) src = sc.src || ''; }
    } catch (e) { }
    if (src) {
      try {
        const u2 = new URL(src, location.href);
        const base = u2.pathname.split('/').filter(Boolean).pop() || u2.pathname;
        if (base) return 'bd:' + base.slice(0, 200);
      } catch (e) { }
    }
    return '';
  }
  // ─── Persistence（状态与记录均按视频独立）──────
  function videoKey() {
    // 百度网盘：优先按媒体地址 + 标题区分（播放器不换页，路径无法区分）
    if (/^(pan|yun)\.baidu\.com$/.test(location.hostname)) {
      const bk = baiduMediaKey();
      if (bk) return bk;
    }
    // 芒果TV 播放页 /项目ID/分期ID.html → id:项目ID_分期ID（两个 ID 都取）
    const m = location.pathname.match(/(\d+)\/(\d+)\.html$/);
    if (m) return 'id:' + m[1] + '_' + m[2];
    const m1 = location.pathname.match(/(\d+)\.html$/);
    if (m1) return 'id:' + m1[1];
    // 其他站点：video 元素上的 id/vid 等
    const v = window.__mgp_video && window.__mgp_video.dataset;
    if (v) { const d = v.id || v.vid || v.mgpid; if (d) return 'id:' + d; }
    return location.origin + location.pathname;
  }
  // 暴露统一 key 解析：面板注入脚本优先使用，避免 URL 结构正则在各处重复维护
  window.__mgpVkey = videoKey;
  function readStateMap() {
    let raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { }
    let map = {};
    try { map = JSON.parse(raw || '{}') || {}; } catch (e) { }
    // 迁移旧版全局状态到当前视频
    if (map && ('inPoint' in map)) map = { [videoKey()]: map };
    return map;
  }
  function saveState() {
    try {
      const map = readStateMap();
      map[videoKey()] = {
        inPoint: state.inPoint, outPoint: state.outPoint,
        markTime: state.markTime, tcMode: state.tcMode
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    } catch (e) { /* quota exceeded, ignore */ }
  }
  function loadState() {
    try {
      const saved = readStateMap()[videoKey()] || {};
      if (saved.inPoint != null) state.inPoint = saved.inPoint;
      if (saved.outPoint != null) state.outPoint = saved.outPoint;
      if (saved.markTime != null) state.markTime = saved.markTime;
      if (saved.tcMode && saved.tcMode !== 'rec') state.tcMode = saved.tcMode;
    } catch (e) { /* ignore corrupt data */ }
  }
  // ─── Logs (in/out units & marks) · 按视频独立 ──
  const LOGS_KEY = 'mpp_logs';
  let logs = { inOut: [], marks: [] };
  let lastLogOutTime = null;
  function readLogsMap(strict = false) {
    let map;
    try {
      const raw = localStorage.getItem(LOGS_KEY);
      map = raw === null ? {} : JSON.parse(raw);
      if (!map || typeof map !== 'object' || Array.isArray(map)) throw new Error('Invalid log data');
    } catch (err) {
      if (strict) throw err;
      return {};
    }
    // 迁移旧版全局记录到当前视频
    if (map && Array.isArray(map.inOut) && Array.isArray(map.marks)) {
      map = { [videoKey()]: { inOut: map.inOut, marks: map.marks } };
    }
    return map;
  }
  let logsKey = '';   // 当前 logs 属于哪个视频 key（切换视频/换集时更新）
  // savedAt：这份记录「内容最后一次变化」的时间。面板删除历史会记墓碑时间，
  // 只有 savedAt 晚于墓碑的记录才会被重新接受 —— 否则被关不掉的旧标签页
  // 在下次存档时会把已删除的记录再写回来（表现为「删了、重启又回来」）。
  // 只在记录内容真的变化时推进，纯读档 / 切换视频不会动它
  let logsSavedAt = 0;
  let logsSig = '';
  let logRevision = 0;
  const logSession = Math.random().toString(36).slice(2);
  const pendingLogs = new Map();
  let retrySaveTimer;
  const draftKey = key => 'mpp_draft:' + key;
  function preserveDraft(key) {
    const draft = { logs, base: logsSavedAt };
    pendingLogs.set(key, draft);
    try { sessionStorage.setItem(draftKey(key), JSON.stringify(draft)); } catch (e) { }
    clearTimeout(retrySaveTimer);
    retrySaveTimer = setTimeout(() => {
      retrySaveTimer = null;
      if (logsKey === key && pendingLogs.has(key) && saveLogs(false)) mgpToast('日志已重新保存', true);
    }, 2500);
  }
  function discardDrafts(keys) {
    if (keys) { keys.forEach(forgetDraft); return; }
    for (const key of pendingLogs.keys()) forgetDraft(key);
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k?.startsWith('mpp_draft:')) sessionStorage.removeItem(k);
      }
    } catch (e) { }
  }
  function forgetDraft(key) {
    pendingLogs.delete(key);
    try { sessionStorage.removeItem(draftKey(key)); } catch (e) { }
  }
  function logsSignature() {
    try {
      return JSON.stringify({
        i: (logs.inOut || []).map(u => [u.inTC, u.outTC, u.note || '', u.title || '']),
        m: (logs.marks || []).map(m => [m.tc, markColorsOf(m), m.note || '', m.title || ''])
      });
    } catch (e) { return ''; }
  }
  function loadLogs() {
    const next = videoKey();
    if (logsKey && logsKey !== next) undoStack = [];
    logsKey = next;
    logRevision++;
    let draft = pendingLogs.get(next);
    if (!draft) {
      try { draft = JSON.parse(sessionStorage.getItem(draftKey(next))); } catch (e) { }
    }
    const e = readLogsMap()[logsKey];
    logs = (e && Array.isArray(e.inOut) && Array.isArray(e.marks))
      ? { inOut: e.inOut, marks: e.marks } : { inOut: [], marks: [] };
    // 标记 / 片段按时间码先后排列（兼容历史乱序数据）
    logs.marks.sort((a, b) => (a.time != null ? a.time : 0) - (b.time != null ? b.time : 0));
    logs.inOut.sort((a, b) => (a.inTime != null ? a.inTime : 0) - (b.inTime != null ? b.inTime : 0));
    logsSavedAt = Number(e && e.savedAt) || 0;
    logsSig = logsSignature();
    if (draft && Array.isArray(draft.logs?.marks) && Array.isArray(draft.logs?.inOut) &&
        (draft.base === logsSavedAt || pendingLogs.has(next))) {
      logsSavedAt = draft.base;
      logs = draft.logs;
      pendingLogs.set(next, draft);
      if (!retrySaveTimer) retrySaveTimer = setTimeout(() => {
        retrySaveTimer = null;
        if (logsKey === next && pendingLogs.has(next)) saveLogs(false);
      }, 1000);
    }
    window.__mgp_logs = logs;
  }
  // 按时间码有序插入（标记按 time，片段按 inTime），保持列表始终按时间先后排列
  function insertSorted(arr, item, keyFn) {
    let i = 0;
    while (i < arr.length && keyFn(arr[i]) <= keyFn(item)) i++;
    arr.splice(i, 0, item);
  }
  // ─── 撤销栈（Ctrl+Z / z）：快照当前视频的记录，覆盖打点 / 备注 / 颜色 / 时间码 / 导入 / 删除 / 清空 ───
  const UNDO_MAX = 80;
  let undoStack = [];
  function undoSnapshot() {
    let title;
    try { title = JSON.parse(localStorage.getItem('mpp_titles') || '{}')[logsKey]; } catch (e) { }
    return JSON.stringify({ marks: logs.marks, inOut: logs.inOut, title: title || null });
  }
  function pushUndo(reason, force) {
    try {
      const snap = undoSnapshot();
      const top = undoStack[undoStack.length - 1];
      if (!force && top && top.snap === snap) return;
      undoStack.push({ snap: snap, reason: reason || '' });
      if (undoStack.length > UNDO_MAX) undoStack.shift();
    } catch (e) { }
  }
  // 插件触发的跳转也进撤销栈：记下跳转前的位置（按下的 z 会跳回去）
  function pushPosUndo(reason) {
    try {
      if (!video) return;
      const t = video.currentTime;
      const top = undoStack[undoStack.length - 1];
      if (top && top.type === 'pos' && Math.abs(top.t - t) < 0.05) return;
      undoStack.push({ type: 'pos', t: t, paused: !!video.paused, reason: reason || '跳转' });
      if (undoStack.length > UNDO_MAX) undoStack.shift();
    } catch (e) { }
  }
  function undoOnce() {
    if (!undoStack.length) return { ok: false, reason: '', depth: 0 };
    const it = undoStack.pop();
    if (it.type === 'pos') {
      try {
        const t = Number(it.t);
        if (video && isFinite(t)) {
          // noUndo：撤销跳转本身不再进栈，避免来回打转
          jumpAligned(t, { noUndo: true, keepPlaying: !it.paused });
          return { ok: true, reason: '跳转（回到 ' + fmtTC(t) + '）', depth: undoStack.length };
        }
      } catch (e) { }
      return { ok: false, reason: '', depth: undoStack.length };
    }
    try {
      const d = JSON.parse(it.snap);
      logs.marks = Array.isArray(d.marks) ? d.marks : [];
      logs.inOut = Array.isArray(d.inOut) ? d.inOut : [];
      if (it.reason === '重命名') {
        const titles = JSON.parse(localStorage.getItem('mpp_titles') || '{}');
        if (d.title) titles[logsKey] = d.title;
        else delete titles[logsKey];
        localStorage.setItem('mpp_titles', JSON.stringify(titles));
      }
      lastLogOutTime = null;
      if (!saveLogs()) return { ok: false, reason: '保存失败', depth: undoStack.length };
      return { ok: true, reason: it.reason || '', depth: undoStack.length };
    } catch (e) { return { ok: false, reason: '', depth: undoStack.length }; }
  }
  function doUndo() {
    const r = undoOnce();
    try {
      mgpToast(r.ok ? ('已撤销' + (r.reason ? '：' + r.reason : '')) : '没有可撤销的操作');
    } catch (e) { }
    return r;
  }

  function saveLogs(retry = true) {
    window.__mgp_logs = logs;
    logRevision++;
    const key = logsKey || videoKey();
    const sig = logsSignature();
    let stamp, createdAt;
    try {
      const map = readLogsMap(true);
      const prev = map[key];
      if (prev && (!Array.isArray(prev.inOut) || !Array.isArray(prev.marks))) throw new Error('Invalid log entry');
      if ((Number(prev?.savedAt) || 0) !== logsSavedAt) {
        if (sig !== logsSig) {
          if (retry) preserveDraft(key);
          mgpToast('其他页面已修改日志，本次修改未覆盖，请先导出', true);
          return false;
        }
        loadLogs();
        return true;
      }
      stamp = sig !== logsSig ? Math.max(Date.now(), logsSavedAt + 1) : logsSavedAt || Date.now();
      createdAt = Number(prev?.createdAt) || stamp;
      if (!prev || sig !== logsSig || !prev.savedAt) {
        map[key] = { inOut: logs.inOut, marks: logs.marks, savedAt: stamp, createdAt };
        localStorage.setItem(LOGS_KEY, JSON.stringify(map));
      }
      logsSig = sig;
      logsSavedAt = stamp;
      if (pendingLogs.has(key)) forgetDraft(key);
    } catch (err) {
      if (retry) preserveDraft(key);
      setTimeout(() => mgpToast('日志未保存，请先导出并检查网站存储空间', true), 0);
      return false;
    }
    if (key !== videoKey()) return true;
    // 标题索引：供面板「历史」列出所有有标记记录的视频（标题 + 链接）
    // 面板重命名过的标题（custom 标记）在保存记录时保留，不被网页 <title> 覆盖
    let titleTxt = '';
    try {
      const titles = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {};
      const cur = titles[key];
      const info = autoTitleInfo();
      const userT = info?.title || '';
      const autoGrp = info?.group || '';
      if (cur && cur.custom === true) {
        titleTxt = cur.title || userT || pageTitle();
        titles[key] = { title: titleTxt, url: location.href, custom: true,
          group: cur.group || autoGrp || '' };
      } else {
        titleTxt = userT || pageTitle();
        titles[key] = { title: titleTxt, url: location.href, group: autoGrp || (cur && cur.group) || '' };
      }
      if (cur?.title !== titles[key].title || cur?.group !== titles[key].group || cur?.url !== location.href)
        localStorage.setItem('mpp_titles', JSON.stringify(titles));
    } catch (e) {
      setTimeout(() => mgpToast('日志已保存，标题索引写入失败', true), 0);
      titleTxt = autoTitle() || pageTitle();
    }
    // 全局历史索引：跨网站汇总（经 content 脚本桥接写入扩展存储）
    try {
      window.postMessage({
        __mgp: 'history',
        key: key,
        title: titleTxt,
        group: autoGroup() || groupFromAutoTitle(titleTxt),
        url: location.href,
        marks: logs.marks.length,
        inOut: logs.inOut.length,
        savedAt: stamp,
        createdAt
      }, '*');
    } catch (e) { }
    return true;
  }
  loadLogs();
  // fps 可选：直播模式按固定 25fps 折算帧号（与视频自身帧率无关）
  function fmtTC(sec, frames, fps) {
    if (frames === undefined) frames = true;
    const F = fps > 0 ? fps : FPS;
    if (isNaN(sec) || sec < 0) sec = 0;
    // +1e-6：修正浮点边界（如 0.04*25=1.0000000000000002 会误进下一帧）
    const tf = Math.floor(sec * F + 1e-6);
    const fph = F * 3600, fpm = F * 60;
    const h = Math.floor(tf / fph), m = Math.floor((tf % fph) / fpm);
    const s = Math.floor((tf % fpm) / F), f = tf % F;
    const hms = String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');
    return frames ? hms+':'+String(f).padStart(2,'0') : hms;
  }
  function fmtTCPlain(sec) { return fmtTC(sec, false).replace(/:/g, '-'); }
  // 带帧号文件名时间码 HH-MM-SS-FF：截图文件名与打点记录时间码精确对应，便于截图管理匹配
  function fmtTCPlainF(sec) { return fmtTC(sec, true).replace(/:/g, '-'); }
  // ─── 直播模式（时间码取系统时间）─────────────
  // 开启后：顶部时间码显示系统时间 HHMMSSFF（固定按 25fps 折算帧号），状态标签由 PLAY 变为 LIVE；
  // 打点记录 / 截图 / 录制的**文件名时间码**也用它；同时禁用所有「按时间码跳转」的功能。
  // 直播页默认开启；普通视频默认关闭，且**不写存储、每次手动开**（刷新页面即回到默认）。
  const RT_FPS = 25;
  let rtTime = null;   // null = 还没判定过（用直播判定作为默认值）
  function rtOn() {
    if (rtTime === null) rtTime = isLivePage();
    return rtTime === true;
  }
  function setRtTime(on) {
    const v = !!on;
    if (rtOn() === v) return rtOn();
    rtTime = v;
    try { mgpToast(v ? '已开启直播模式：时间码取系统时间，按时间码跳转已停用' : '已关闭直播模式，恢复按视频时间码', true); } catch (e) { }
    updateTC();
    return rtOn();
  }
  // 系统时间（当天秒数，带毫秒小数）
  function rtSeconds() {
    const d = new Date();
    return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
  }
  // 录制/截图取时刻：直播模式用系统时间，否则用画面时间
  function nowT() { return rtOn() ? rtSeconds() : dispTime(); }
  // 记录时间码文本：直播模式取「此刻」的系统时间（固定 25fps 折算帧号），
  // 否则用给定时刻（画面时间）的时间码。注意记录的 time/inTime/outTime 仍存画面时间，
  // 这样时长、排序、去重、#mpp= 链接都不受影响，只是**展示/导出/文件名**的时间码变成系统时间
  function recTC(sec) {
    if (rtOn()) return fmtTC(rtSeconds(), true, RT_FPS);
    return fmtTC(sec, true);
  }
  // 文件名时间码：直播模式必须用「动作发生那一刻」的系统时间（录制/截图保存有延迟），
  // 所以动作发生时先记一份快照，保存时按时刻取回
  let rtStamp = { sec: null, tc: '' };
  function rtMarkTC(sec) { if (rtOn()) rtStamp = { sec: sec, tc: fmtTC(rtSeconds(), true, RT_FPS) }; return sec; }
  function fileTC(sec) {
    if (!rtOn()) return fmtTCPlainF(sec);
    const tc = (rtStamp.sec != null && Math.abs(rtStamp.sec - sec) < 0.05)
      ? rtStamp.tc
      : fmtTC(rtSeconds(), true, RT_FPS);
    return tc.replace(/:/g, '-');
  }
  const CSS = `
:host{all:initial;display:block;width:100%!important;contain:layout style}
/* v2.0：顶部只留居中时间码；截屏 / 录制分别置于画面垂直中间左、右侧 */
#mgp-bar{
  position:absolute;top:0;left:0;right:0;z-index:2147483647;pointer-events:none;
  display:flex;align-items:flex-start;justify-content:center;
  height:46px;padding:8px 8px 0;
  color:#ccc;font-size:12px;user-select:none;
}
/* 侧边按钮列：左列 = 截图 / 网页全屏，右列 = 录制 / 侧边栏；整列垂直居中 */
.mgp-side-col{
  position:absolute;top:50%;transform:translateY(-50%);z-index:2147483647;
  display:flex;flex-direction:column;gap:8px;pointer-events:none;
}
.mgp-side-col.left{left:1%}
.mgp-side-col.right{right:1%}
.mgp-side-btn{
  position:relative;   /* 供 hover 气泡定位 */
  background:rgba(17,17,20,.66);
  -webkit-backdrop-filter:blur(10px) saturate(140%);backdrop-filter:blur(10px) saturate(140%);
  border:1px solid rgba(255,255,255,.12);color:#e8e8ec;cursor:pointer;
  box-shadow:0 4px 14px rgba(0,0,0,.3);
  width:40px;height:40px;border-radius:50%;font-size:12px;font-family:inherit;
  transition:opacity .25s ease,transform .3s cubic-bezier(.2,.7,.2,1),background .15s,color .15s,border-color .15s;
  display:inline-flex;align-items:center;justify-content:center;
  flex-shrink:0;padding:0;opacity:0;pointer-events:none;
}
.mgp-side-col.left .mgp-side-btn{transform:translateX(-6px)}
.mgp-side-col.right .mgp-side-btn{transform:translateX(6px)}
.mgp-side-col .mgp-side-btn:nth-child(2){transition-delay:0s,.03s,0s,0s,0s}
.mgp-side-btn:active{transform:scale(.92)!important}
/* hover 显隐：靠近按钮区域时显示，其余时间隐藏；录制中常显 */
#mgp-bar.show-btns ~ .mgp-side-col .mgp-side-btn,
#mgp-bar.recording ~ .mgp-side-col .mgp-side-btn{opacity:1;pointer-events:auto;transform:none}
/* 网页全屏：侧栏按钮常显直接可点（否则要先把指针停在热区里才「亮」，中途经过控制栏就会被打断），
   闲置时随控制条一起淡出；任意鼠标移动会唤醒 */
:host(.fs-on) .mgp-side-btn{opacity:1;pointer-events:auto;transform:none}
:host(.fs-on.fs-idle) .mgp-side-btn{opacity:0;pointer-events:none}
.mgp-side-btn:hover{background:#ff5f00;color:#fff;border-color:#ff5f00}
.mgp-side-btn.active{background:#e5484d;color:#fff;border-color:#e5484d;box-shadow:0 0 0 4px rgba(229,72,77,.25);animation:mgpRecRing 1.6s ease-in-out infinite}
@keyframes mgpRecRing{50%{box-shadow:0 0 0 7px rgba(229,72,77,.12)}}
/* hover 提示：视觉样式与时间码气泡一致；截图在左向右弹、录制在右向左弹 */
.mgp-side-btn::after{
  content:attr(data-tip);position:absolute;top:50%;transform:translateY(-50%);
  background:rgba(17,17,20,.92);color:#fff;padding:7px 10px;border-radius:999px;
  font-size:11.5px;font-weight:500;line-height:1;font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;
  white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .18s,margin .18s;
  border:1px solid rgba(255,255,255,.1);letter-spacing:0;margin:0 -4px;
}
.mgp-side-btn:hover::after{opacity:1;margin:0}
.mgp-side-col.left .mgp-side-btn::after{left:calc(100% + 8px)}
.mgp-side-col.right .mgp-side-btn::after{right:calc(100% + 8px)}
.mgp-side-btn .mgp-icon{display:block;margin:0}
.mgp-icon{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
#mgp-tc{
  display:flex;align-items:center;gap:5px;
  background:rgba(17,17,20,.6);
  -webkit-backdrop-filter:blur(10px) saturate(140%);backdrop-filter:blur(10px) saturate(140%);
  border:1px solid rgba(255,255,255,.1);
  padding:6px 10px 6px 8px;border-radius:10px;cursor:pointer;
  font-family:"JetBrains Mono","Cascadia Code","Consolas",monospace;
  font-size:18px;color:#fff;letter-spacing:1px;line-height:1;
  flex-shrink:0;pointer-events:auto;white-space:nowrap;
  /* 悬浮画面时右移动画：位移由 JS 计算写入 transform；全屏无操作 5s 淡出 */
  transition:transform .25s cubic-bezier(.2,.7,.2,1),opacity .3s ease,background .15s,border-color .15s;
}
  #mgp-tc .mgp-tc-edit{position:absolute;left:0;top:0;z-index:3;width:100%;height:100%;box-sizing:border-box;
    margin:0;padding:0 6px;border:1px solid rgba(255,95,0,.85);border-radius:8px;background:rgba(17,17,20,.94);
    color:#ffb07a;font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei","Segoe UI",system-ui,sans-serif;
    font-weight:400;font-size:12px;letter-spacing:normal;text-align:center;outline:none}
  #mgp-tc .mgp-tc-edit::placeholder{color:rgba(255,176,122,.55);text-align:center}
  #mgp-tc .mgp-tc-edit::selection{background:rgba(255,95,0,.4)}
#mgp-tc.tc-hidden{opacity:0;pointer-events:none}
#mgp-tc:hover{background:rgba(17,17,20,.78);color:#fff;border-color:rgba(255,95,0,.65)}
#mgp-tc-frames{color:#ff5f00;font-size:14px;opacity:.85}
/* ─── 网页全屏控制条：底部居中的浮动胶囊（播放 / 时间 / 进度 / LUT / 退出）──
   闲置 2.5 秒自动淡出并隐藏鼠标；移动鼠标、暂停、悬停或拖动时保持显示 */
#mgp-fs-wrap{
  position:absolute;bottom:22px;left:50%;transform:translateX(-50%);
  width:min(88vw,940px);height:48px;box-sizing:border-box;z-index:2147483647;
  display:none;pointer-events:auto;align-items:center;gap:10px;padding:0 8px 0 6px;
  background:rgba(20,20,24,.8);
  -webkit-backdrop-filter:blur(16px) saturate(150%);backdrop-filter:blur(16px) saturate(150%);
  border:1px solid rgba(255,255,255,.1);border-radius:999px;
  box-shadow:0 12px 36px rgba(0,0,0,.4);
  font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;
  transition:opacity .3s ease,transform .35s cubic-bezier(.2,.7,.2,1);
}
:host(.fs-on) #mgp-fs-wrap{display:flex;animation:mgpFsIn .32s cubic-bezier(.2,.7,.2,1)}
:host(.fs-on.fs-idle) #mgp-fs-wrap{opacity:0;transform:translateX(-50%) translateY(14px);pointer-events:none}
@keyframes mgpFsIn{from{opacity:0;transform:translateX(-50%) translateY(14px)}to{opacity:1;transform:translateX(-50%)}}
.mgp-fs-btn{
  width:36px;height:36px;flex-shrink:0;padding:0;border:none;border-radius:50%;cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center;color:#f2f2f3;
  background:rgba(255,255,255,.08);
  transition:background .15s,color .15s,transform .1s;
}
.mgp-fs-btn .mgp-icon{display:block;width:16px;height:16px}
.mgp-fs-btn:hover{background:rgba(255,255,255,.16)}
.mgp-fs-btn:active{transform:scale(.92)}
#mgp-fs-play{width:38px;height:38px;color:#fff;background:#ff5f00}
#mgp-fs-play:hover{background:#ff7424}
.mgp-fs-chip{
  height:28px;padding:0 12px;flex-shrink:0;border:none;border-radius:999px;cursor:pointer;
  font:700 11px/1 "JetBrains Mono","Cascadia Code","Consolas",monospace;letter-spacing:.4px;color:#d8d8de;
  background:rgba(255,255,255,.08);
  transition:color .15s,background .15s,transform .1s;
}
.mgp-fs-chip:hover{color:#fff;background:rgba(255,255,255,.16)}
.mgp-fs-chip:active{transform:scale(.95)}
.mgp-fs-chip.on{color:#ffb070;background:rgba(255,95,0,.18)}
.mgp-fs-div{width:1px;height:20px;background:rgba(255,255,255,.12);flex-shrink:0}
.mgp-fs-btn:focus-visible,.mgp-fs-chip:focus-visible{outline:2px solid #ff5f00;outline-offset:2px}
#mgp-fs-cur,#mgp-fs-dur{
  position:relative;z-index:1;flex-shrink:0;
  font-size:12px;line-height:1;color:#f2f2f3;letter-spacing:.3px;
  font-family:"JetBrains Mono","Cascadia Code","Consolas",monospace;
  font-variant-numeric:tabular-nums;
}
#mgp-fs-dur{color:#9a9aa2}
#mgp-fs-bar{position:relative;flex:1;min-width:0;height:28px;cursor:pointer}
#mgp-fs-track{
  position:absolute;top:50%;left:8px;right:8px;height:4px;transform:translateY(-50%);
  border-radius:999px;z-index:0;pointer-events:none;
  background:linear-gradient(to right, #ff5f00 var(--fill), rgba(255,255,255,.2) var(--fill));
  transition:height .18s cubic-bezier(.2,.7,.2,1);
}
#mgp-fs-bar:hover #mgp-fs-track,#mgp-fs-bar.dragging #mgp-fs-track{height:7px}
#mgp-fs-hover{position:absolute;top:50%;left:8px;width:2px;height:14px;margin-left:-1px;transform:translateY(-50%);border-radius:1px;background:rgba(255,255,255,.75);pointer-events:none;opacity:0;transition:opacity .12s;z-index:1}
#mgp-fs-bar.hovering:not(.dragging) #mgp-fs-hover{opacity:1}
#mgp-fs-progress{
  position:relative;z-index:2;display:block;width:calc(100% - 16px);height:28px;pointer-events:auto;
  -webkit-appearance:none;appearance:none;cursor:pointer;
  background:transparent;outline:none;margin:0 auto;padding:0;--fill:0%;
}
#mgp-fs-tip{
  position:absolute;bottom:calc(100% + 10px);left:0;transform:translateX(-50%);
  background:rgba(17,17,20,.94);color:#fff;padding:5px 9px;border-radius:8px;
  font-size:12px;font-weight:600;font-family:"JetBrains Mono","Cascadia Code","Consolas",monospace;
  letter-spacing:.3px;border:1px solid rgba(255,255,255,.12);white-space:nowrap;
  box-shadow:0 6px 18px rgba(0,0,0,.4);
  display:none;pointer-events:none;z-index:2147483647;
}
#mgp-fs-tip::after{content:"";position:absolute;left:50%;top:100%;margin-left:-5px;border:5px solid transparent;border-top-color:rgba(17,17,20,.94)}
#mgp-fs-progress::-webkit-slider-runnable-track{height:28px;background:transparent}
#mgp-fs-progress::-webkit-slider-thumb{
  -webkit-appearance:none;appearance:none;width:14px;height:14px;border-radius:50%;
  background:#fff;
  border:none;box-shadow:0 0 0 3px #ff5f00,0 1px 4px rgba(0,0,0,.4);
  margin-top:7px;transform:scale(0);transition:transform .18s cubic-bezier(.2,.7,.2,1);
}
#mgp-fs-bar:hover #mgp-fs-progress::-webkit-slider-thumb,#mgp-fs-bar.dragging #mgp-fs-progress::-webkit-slider-thumb{transform:scale(1)}
#mgp-fs-progress::-moz-range-track{height:4px;background:transparent}
#mgp-fs-progress::-moz-range-progress{height:4px;background:transparent}
#mgp-fs-progress::-moz-range-thumb{
  width:14px;height:14px;border-radius:50%;background:#fff;border:none;box-shadow:0 0 0 3px #ff5f00;cursor:pointer;
}
#mgp-tc-badge{
  font-size:10.5px;font-weight:700;padding:3px 7px;border-radius:5px;
  letter-spacing:.6px;font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;
  transition:background .2s,color .2s;
}
.b-pl{background:#ff5f00;color:#fff}
/* 直播模式：播放中显示 LIVE（与 PLAY 同色，仅文案不同） */
.b-lv{background:#ff5f00;color:#fff}
.b-st{background:#555;color:#ddd}
.b-rec{background:#e74c3c;color:#fff}
.b-in{background:#3498db;color:#fff}
.b-ot{background:#2ecc71;color:#fff}
.b-mk{background:#f39c12;color:#000}
#mgp-tc{position:relative}
	#mgp-seek{
	  position:absolute;top:calc(100% + 8px);left:50%;transform:translateX(-50%);
	  z-index:2147483647;display:flex;flex-direction:column;align-items:stretch;gap:6px;
	  background:rgba(22,22,26,.96);
	  -webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);
	  border:1px solid rgba(255,255,255,.12);border-radius:14px;
	  padding:8px;box-shadow:0 12px 32px rgba(0,0,0,.5);
	  animation:mgpPop .16s cubic-bezier(.2,.7,.2,1);
	  pointer-events:auto;white-space:nowrap;
	}
	#mgp-seek{font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;font-size:12px;letter-spacing:0;line-height:1;cursor:default}
	#mgp-seek .mgp-seek-row{display:flex;align-items:center;gap:6px}
	#mgp-seek-in{
	  width:176px;height:30px;padding:0 12px;
	  background:#0e0e11;border:1.5px solid rgba(255,255,255,.16);border-radius:999px;
	  color:#fff;font-size:13px;font-weight:500;letter-spacing:.5px;font-family:"JetBrains Mono","Cascadia Code","Consolas",monospace;
	  outline:none;
	}
	#mgp-seek-in:focus{border-color:#ff5f00;box-shadow:0 0 0 3px rgba(255,95,0,.2)}
	#mgp-seek-in::placeholder{color:#76767e;font-size:12px;font-weight:400;letter-spacing:0;font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif}
	#mgp-seek-go{
	  height:30px;padding:0 14px;
	  background:#ff5f00;border:none;border-radius:999px;color:#fff;
	  font-size:12.5px;font-weight:700;letter-spacing:1px;font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;cursor:pointer;
	  transition:background .15s,transform .1s;
	}
	#mgp-seek-go:active{transform:scale(.95)}
	#mgp-seek-go:hover{background:#ff7424}
	/* 6 位数字两种读法：居中弹窗，只有两个选项（默认分:秒:帧，点一下即跳转） */
	#mgp-tc-modal{letter-spacing:0;position:absolute;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);pointer-events:auto}
	#mgp-tc-modal .mgp-tc-card{
	  min-width:200px;max-width:min(320px,90%);box-sizing:border-box;
	  background:rgba(22,22,26,.98);border:1px solid rgba(255,255,255,.12);border-radius:16px;
	  padding:12px;box-shadow:0 12px 32px rgba(0,0,0,.6);
	  animation:mgpPop .2s cubic-bezier(.2,.7,.2,1);
	  font-family:"PingFang SC","Microsoft YaHei",sans-serif;color:#fff;
	}
	#mgp-tc-modal .mgp-tc-opts{display:flex;flex-direction:column;gap:6px}
	#mgp-tc-modal .mgp-tc-opt{
	  display:flex;align-items:center;justify-content:space-between;gap:12px;
	  padding:9px 12px;cursor:pointer;
	  background:#0e0e11;border:1.5px solid rgba(255,255,255,.14);border-radius:10px;
	  transition:border-color .15s,background .15s;
	}
	#mgp-tc-modal .mgp-tc-opt:hover{border-color:#ff5f00}
	#mgp-tc-modal .mgp-tc-opt.on{border-color:#ff5f00;background:rgba(255,95,0,.14)}
	#mgp-tc-modal .mgp-tc-opt em{font-style:normal;font-size:11px;color:#cfcfd6}
	#mgp-tc-modal .mgp-tc-opt b{font-weight:600;font-size:11px;color:#ff9d5c;font-family:"JetBrains Mono","Cascadia Code","Consolas",monospace}
@keyframes pulse{50%{opacity:.25;transform:scale(.85)}}
@keyframes mgpPop{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}
#mgp-seek{animation-name:mgpPopX}
@keyframes mgpPopX{from{opacity:0;transform:translateX(-50%) translateY(-4px)}to{opacity:1;transform:translateX(-50%)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;
  // 屏蔽弹幕：只隐藏「弹幕层」本身。
  // 之前是裸的 [class*="danmu"] / [id*="danmu"]，会把控制栏里带 danmu 字样的容器
  // （弹幕发送框、弹幕开关、甚至整条控制栏：如 player-control-danmu-wrap）一起 display:none，
  // 表现为「芒果TV 自带的进度条和控制栏消失」（默认开启，所以首次安装就会遇到）。
  // 现在：只匹配 canvas 弹幕层，以及类名里明确是 layer / wrap / container / box / list 的容器，
  // 并且显式排除控制栏、按钮、菜单、开关等交互元素。
  const DANMU_NOT_CTRL = ':not([class*="control"]):not([class*="ctrl"]):not([class*="btn"]):not([class*="button"])' +
    ':not([class*="bar"]):not([class*="menu"]):not([class*="switch"]):not([class*="toggle"])' +
    ':not([class*="progress"]):not([class*="seek"])';
  const DANMU_CSS = [
    'canvas[class*="danmu"],canvas[class*="danmaku"],[id*="danmu-canvas"],[id*="danmaku-canvas"]{display:none!important}',
    '[class*="danmu-layer"]' + DANMU_NOT_CTRL + ',[class*="danmaku-layer"]' + DANMU_NOT_CTRL + '{display:none!important}',
    '[class*="danmu-wrap"]' + DANMU_NOT_CTRL + ',[class*="danmaku-wrap"]' + DANMU_NOT_CTRL + '{display:none!important}',
    '[class*="danmu-container"]' + DANMU_NOT_CTRL + ',[class*="danmu-box"]' + DANMU_NOT_CTRL + ',[class*="danmu-list"]' + DANMU_NOT_CTRL + '{display:none!important}',
    '[id*="danmu-layer"]' + DANMU_NOT_CTRL + ',[id*="danmaku-layer"]' + DANMU_NOT_CTRL + '{display:none!important}'
  ].join('');
  const HTML = `
<div id="mgp-bar">
  <span id="mgp-tc">
    <span id="mgp-tc-badge" class="b-pl">PLAY</span>
    <span id="mgp-tc-text">00:00:00<span id="mgp-tc-frames">:00</span></span>
  </span>
</div>
<div id="mgp-fs-wrap">
  <button id="mgp-fs-play" class="mgp-fs-btn" type="button" title="播放 / 暂停">
    <svg class="mgp-icon" viewBox="0 0 16 16"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor" stroke="none"/></svg>
  </button>
  <span id="mgp-fs-cur">00:00:00</span>
  <div id="mgp-fs-bar">
    <div id="mgp-fs-track"></div>
    <div id="mgp-fs-hover"></div>
    <input id="mgp-fs-progress" type="range" min="0" max="0" value="0" step="0.01">
    <span id="mgp-fs-tip"></span>
  </div>
  <span id="mgp-fs-dur">00:00:00</span>
  <span class="mgp-fs-div"></span>
  <button id="mgp-fs-lut" class="mgp-fs-chip" type="button" title="切换颜色查找表（Q）">REC.709</button>
  <button id="mgp-fs-exit" class="mgp-fs-btn" type="button" title="退出网页全屏（Esc）">
    <svg class="mgp-icon" viewBox="0 0 16 16"><path d="M2.5 6H6V2.5"/><path d="M13.5 6H10V2.5"/><path d="M2.5 10H6v3.5"/><path d="M13.5 10H10v3.5"/></svg>
  </button>
</div>
<div class="mgp-side-col left">
  <button id="mgp-btn-ss" class="mgp-side-btn" data-tip="截图 (S)">
    <svg class="mgp-icon" viewBox="0 0 16 16"><path d="M1.5 5.5a1.5 1.5 0 0 1 1.5-1.5h1.8l1.2-1.5h4l1.2 1.5H13a1.5 1.5 0 0 1 1.5 1.5v6.5A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12z"/><circle cx="8" cy="8.6" r="2.6"/></svg>
  </button>
  <button id="mgp-btn-fs" class="mgp-side-btn" data-tip="网页全屏 (P)">
    <svg class="mgp-icon" viewBox="0 0 16 16"><path d="M6 2.5H2.5V6"/><path d="M10 2.5h3.5V6"/><path d="M6 13.5H2.5V10"/><path d="M10 13.5h3.5V10"/></svg>
  </button>
</div>
<div class="mgp-side-col right">
  <button id="mgp-btn-rec" class="mgp-side-btn" data-tip="录制 (R)">
    <svg class="mgp-icon" id="mgp-rec-icon" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="currentColor" stroke="none"/></svg>
  </button>
  <button id="mgp-btn-side" class="mgp-side-btn" data-tip="打开日志记录">
    <svg class="mgp-icon" viewBox="0 0 16 16"><rect x="2.5" y="1.8" width="11" height="12.4" rx="2"/><path d="M5.3 5.5h5.4M5.3 8h5.4M5.3 10.5h3.2"/></svg>
  </button>
</div>
`;
  let shadow, wrapper, videoContainer,
      recMediaRecorder, recChunks, recCanvas, recCtx, recStream, recRaf,
      toastTimer, stateTimer;
  let recPaintRaf = 0;           // 退回 rAF 绘制循环的 id（不支持 rVFC 的浏览器）
  let recDrawOk = 0, recDrawFail = 0;   // 绘制成功 / 连续失败计数（自愈判定 + 诊断）
  let recDrawFailAt = 0;        // 连续绘制失败起始时间（时间戳止损，rAF 帧率随显示器变化）
  let recLastDrawAt = 0;        // 最近一次成功绘制的时刻（保活补帧判据）
  let recKeepAliveTimer = null; // 源停帧（暂停 / 卡住）时补帧的保活定时器
  let recVideoAdopted = false;   // 录制中 video 引用是否被重新定位过
  let recAdoptPending = 0;      // 上次尝试重定位 video 的时间戳（0 = 未在重试；失败后每 2s 重试一次）
  let recDiag = null, recDiagTimer = null;  // 录制诊断数据（停止 / 结束时 console 输出）
  let recFreezeTimer = null;   // 画面活性检测定时器（视频在播但画布内容不变 → 冻结止损）
  let recLastHash = null;      // 上次画布采样哈希
  let recFreezeCount = 0;      // 连续无变化计数
  let recLastCT = -1;          // 上次采样时 video.currentTime
  let recChunkBytes = 0;        // MediaRecorder 已产出的编码数据字节数（编码进度）
  let recLastChunkAt = 0;       // 最近一次产出数据块的时刻（编码停滞判据）
  let recStartAt = 0;           // 本次录制开始时刻
  let recordingInternal = false;
  let recAutoStop = false;   // 是否正好从入点开始录制 → 到出点自动停止
  let recStopTarget = null;  // 自动停止目标时间（日志片段记录匹配出点，独立于预设出点）
  let recStopTime = null;    // 本次录制的停止时间（独立于预设出点）
  let recPaused = false;     // 页面切后台：MediaRecorder 已暂停（画中画保持录制未开启时）
  let pipActive = false;     // 画中画保持录制：录制期间 PiP 窗口激活（页面后台时视频仍渲染）
  let hashSeekDone = false;
  // ── 录制崩溃自愈 ─────────────────────────────
  // 起录前写一条「面包屑」，start() 成功后立刻清掉。若下次注入页面时面包屑还在，
  // 说明上一次录制在「开始录制」这一步把渲染进程搞崩了（例如 STATUS_BREAKPOINT），
  // 于是自动切到「保守模式」再录一次：只录画面、默认容器、码率与画布尺寸都收紧、不进画中画。
  const REC_MARK_KEY = 'mpp_rec_start';
  const REC_SAFE_KEY = 'mpp_rec_safe';
  let recSafeMode = false;
  // ── 编码档位（默认 Baseline）与「零字节静默失败」处理 ─────────
  // 默认 Baseline：兼容性最广（Windows MF 实时路径、部分 AMD 驱动、无硬编环境都只保证它）。
  // 起录成功但编码器一帧不出时按顺序降级重录这一段：
  //   High（高级录制编码/HiP）→ 自动关闭 HiP（写入设置，记住）并用 Baseline 重录 → 仍无输出再用 WebM 重录。
  // WebM 只用于当前这一段，不做记忆：下次录制仍先用 H.264。
  const REC_SILENT_MS = 1500;        // 看门狗第一段：1.5s 无数据 → 先 requestData 逼一次 flush
  const REC_SILENT_GRACE = 1200;     // 再等 1.2s 仍无数据 → 判静默失败
  let recWatchdog = null;
  let recSilentDiscard = false;      // 本段作废：不下载、不占文件名、不通知批量失败
  let recWebmForced = false;         // 仅本段：Baseline 也无输出 → 这一段用 WebM 重录（不持久化）
  let recRetrying = false;           // 正在为静默失败重录（toggleRecording 据此保留重录状态）
  let recRetryStage = 0;             // 本段已做过的降级：0 无 / 1 已改 Baseline / 2 已改 WebM
  let recChosenMime = '';            // 本段实际 mime（诊断用）
  let recTakeStartT = null;          // 本段起点（WebM 重录时回到这里）
  function recSafeRead() {
    try { return localStorage.getItem(REC_SAFE_KEY) === '1'; } catch (e) { return false; }
  }
  function recSafeSet(on) {
    recSafeMode = !!on;
    try { if (on) localStorage.setItem(REC_SAFE_KEY, '1'); else localStorage.removeItem(REC_SAFE_KEY); } catch (e) { }
  }
  function recMarkCrash(info) {
    try { localStorage.setItem(REC_MARK_KEY, JSON.stringify(Object.assign({ at: Date.now() }, info || {}))); } catch (e) { }
  }
  function recClearMark() {
    try { localStorage.removeItem(REC_MARK_KEY); } catch (e) { }
  }
  // 注入时检查：有面包屑 = 上次起录崩溃过
  function checkRecCrashMark() {
    let raw = '';
    try { raw = localStorage.getItem(REC_MARK_KEY) || ''; } catch (e) { return; }
    if (!raw) { recSafeMode = recSafeRead(); return; }
    recClearMark();
    recSafeSet(true);
    // 上次就是崩在「开始录制」这一步：把 H.264 判为不可用并持久化，之后直接用 WebM，
    // 不再拿用户的页面去撞一次崩溃（想恢复 MP4：把 Edge 图形首选项设成高性能，或清掉这个标记）
    try { localStorage.setItem(REC_H264_KEY, '0@1080'); } catch (e) { }
    recH264Ok = false;
    let info = null;
    try { info = JSON.parse(raw); } catch (e) { }
    try {
      console.info('[MGP-REC] 上次开始录制时浏览器崩溃（面包屑：' + raw + '），已切到保守录制模式');
      mgpToast('上次在开始录制时崩溃了：已改用更保守的录制参数（只录画面）', true);
    } catch (e) { }
    void info;
  }
  function qs(s) { return shadow ? shadow.querySelector(s) : null; }
  // v2.0：总开关拆分为「日志记录」与「视频控制栏」两个独立开关，互不影响
  function hostOk() {
    const s = window.__mgpSettings || {};
    if (s.enabled === false) return false; // 兼容旧版总开关
    // 默认白名单站点：芒果TV 与 百度网盘（无需「应用于当前网页」授权）
    if (/mgtv\.com$/.test(location.hostname) || location.hostname === 'pan.baidu.com') return true;
    return Array.isArray(s.activeHosts) && s.activeHosts.includes(location.hostname);
  }
  // 控制栏 UI（画面内控制栏与按钮）是否显示
  function barActive() {
    const s = window.__mgpSettings || {};
    if (s.barEnabled === false) return false;
    return hostOk();
  }
  // 打点是否写入日志记录
  function loggingActive() {
    const s = window.__mgpSettings || {};
    if (s.logEnabled === false) return false;
    return hostOk();
  }
  // ─── 直播回退：本地缓存 600s + 禁用「落后直播边缘自动拉回」（方案 C 已验证）──
  const LIVE_BACKBUFFER = 600;
  let liveHlsSeen = null;   // 已注入配置的 hls 实例（切清晰度 / 播放器重建会被替换）
  function isLivePage() { return !!(window.hhls) && /mgtv\.com$/.test(location.hostname); }
  function applyLiveConfig() {
    const h = window.hhls;
    if (!h || !h.config || !isLivePage()) return;
    if (h !== liveHlsSeen) {
      // 实例重建（首次出现不提示）：旧缓存已清空，提示用户可重新回退
      if (liveHlsSeen !== null) mgpToast('回退缓存已重建，可重新回退', true);
      liveHlsSeen = h;
    }
    if (h.config.backBufferLength !== LIVE_BACKBUFFER) h.config.backBufferLength = LIVE_BACKBUFFER;
    if (h.config.liveMaxLatencyDuration !== Infinity) h.config.liveMaxLatencyDuration = Infinity;
  }
  // 轮询：覆盖 hls 实例延迟出现与清晰度切换重建（window.hhls 被替换）
  if (/(^|\.)mgtv\.com$/i.test(location.hostname)) {
    applyLiveConfig();
    setInterval(applyLiveConfig, 2000);
  }
  function seekableRange() {
    if (!video || !video.seekable || video.seekable.length === 0) return null;
    return { start: video.seekable.start(0), end: video.seekable.end(video.seekable.length - 1) };
  }
  // 回退 / 前进（直播）：clamp 到可回退范围
  function seekRel(delta) {
    if (!video) return;
    const r = seekableRange();
    if (!r) { mgpToast('暂无回退缓存'); return; }
    const target = Math.min(r.end, Math.max(r.start, video.currentTime + delta));
    if (Math.abs(target - video.currentTime) < 0.001) { mgpToast('已到最新画面'); return; }
    video.currentTime = target;
    mgpToast((delta < 0 ? '回退 ' : '前进 ') + Math.abs(delta) + 's ( ' + fmtTC(dispTime()) + ' )');
  }
  function getSeekableStart() {
    if (!video || !video.seekable || video.seekable.length === 0) return 0;
    return video.seekable.start(0);
  }
  // 实际渲染帧的最新媒体时间（rVFC meta.mediaTime 与该帧一一对应）：
  // 掉帧/丢帧时 currentTime 仍按媒体时间轴前进，而画面实际显示的是跳变后的帧，
  // 因此时间码必须以 mediaTime 为准才能与画面内嵌时间码一致
  let lastFrameMediaTime = null;
  // 最近一次「画面真正上屏」的信息：{ mediaTime, presentedAt, presentedFrames }
  let lastFrameInfo = null;
  // 实测的「一次上屏间隔」（≈ 1/刷新率，通常 16.7ms）：仅用于诊断输出（frameDebug）
  let displayQuantum = 16.7;
  const dqSamples = [];
  // 回调「滞后帧数」：rVFC 回调可能被主线程拖后（站点越忙、倍速越高落后越多），回调里报的
  // 那一帧会比屏幕上真正在放的那一帧旧 lag 帧。lag 不靠猜，靠**画面指纹**实测
  // （见 calibrateToFrozen）：冻结画面 → 把画面 seek 到候选帧 → 比对像素找到屏幕上那一帧，
  // 同时得到 lag = 该帧 − 回调上报帧；之后不用 seek 也能给出正确时间码。
  let frameLag = 0;
  let frameBasisExact = false;   // true = 有精确落点（刚校验过），此时不再叠加 lag
  // 片源「首帧 PTS 偏移」（mediaTime − 视频时间），按整帧计：部分片源（芒果TV 等）首帧
  // PTS 不从 0 开始，偏 2~3 帧，不修正的话整条时间码都会整体偏大（画面停在第一帧却显示第 3 帧）。
  // 优先用「seek 落点已核对」时的实测值（最可信），其次用视频开头第一帧的读数
  let ptsOffset = 0;
  let ptsOffsetVerified = false;
  // 持续校准帧率：掉帧会让单帧间隔翻倍，取滑动窗口中位数抗噪；
  // 非整数帧率（23.976 / 29.97 / 59.94）四舍五入到整数（24 / 30 / 60），
  // 不再归整到 5 的倍数（否则 24fps 会被误判为 25fps 导致时间码逐帧漂移）
  let frameGeneration = 0, videoEvents;
  function resetFrameTracking() {
    bumpJumpToken();
    frameGeneration++;
    lastFrameMediaTime = lastFrameInfo = null;
    frameLag = 0;
    frameBasisExact = false;
    ptsOffset = 0;
    ptsOffsetVerified = false;
    ptsHist.length = dqSamples.length = lagHist.length = 0;
    FPS = window.__mgpFps = 25;
    lastTCFrame = -1;
    if (video) detectFrameRate(video);
  }
  function detectFrameRate(v) {
    const generation = frameGeneration;
    if (!v.requestVideoFrameCallback) return;
    let lastMedia = 0;
    const intervals = [];
    function cb(now, meta) {
      if (v !== video || generation !== frameGeneration) return;
      const mt = meta.mediaTime;
      // 暂停跳转期间，上一落点的延迟回调也不能污染时间码显示。
      if (mt != null && v.paused && Math.abs(mt - ptsOffset - v.currentTime) > 8 / FPS) {
        v.requestVideoFrameCallback(cb);
        return;
      }
      if (mt != null) {
        lastFrameMediaTime = mt;
        // expectedDisplayTime：该帧预计上屏时刻（与 performance.now() 同时基）；
        // 个别浏览器没给就退回回调自身的 now
        const shown = (meta.expectedDisplayTime != null && meta.expectedDisplayTime > 0) ? meta.expectedDisplayTime : now;
        // 排序判据用「上屏时刻」而不是 presentedFrames：循环播放 / seek 后 presentedFrames
        // 会回退，用它判断会漏掉后续所有回调，导致读数停摆后一直外推
        if (!lastFrameInfo || shown >= lastFrameInfo.presentedAt) {
          // 相邻两次上屏时刻之差 ≈ 一个显示机会（用于倍速下的外推量化）
          if (lastFrameInfo && shown > lastFrameInfo.presentedAt) {
            const gap = shown - lastFrameInfo.presentedAt;
            if (gap > 2 && gap < 60) {
              dqSamples.push(gap);
              if (dqSamples.length > 30) dqSamples.shift();
              const sortedQ = dqSamples.slice().sort((a, b) => a - b);
              const med = sortedQ[Math.floor(sortedQ.length / 2)];
              if (med > 4 && med < 40) displayQuantum = med;
            }
          }
          lastFrameInfo = { mediaTime: mt, presentedAt: shown, submittedAt: meta.presentationTime ?? now, presentedFrames: meta.presentedFrames ?? null };
        }
        notePtsOffset();
        noteFrameLagFromMeta(meta, shown, (typeof performance !== 'undefined' ? performance.now() : now));
      }
      if (!v.seeking && !v.paused && mt != null && lastMedia > 0) {
        const iv = mt - lastMedia;
        if (iv > 0.001 && iv < 0.2) {
          intervals.push(iv);
          if (intervals.length > 60) intervals.shift();
          const sorted = intervals.slice().sort((a, b) => a - b);
          const m = sorted[Math.floor(sorted.length / 2)];
          const detected = Math.round(1 / m);
          if (intervals.length >= 3 && detected >= 20 && detected <= 120 && detected !== FPS) {
            FPS = detected; lastTCFrame = -1;
            // 暴露校准帧率：日志导入按同一帧率换算时间码（避免导出/导入帧率不一致导致定位错位）
            window.__mgpFps = FPS;
          }
        }
      }
      lastMedia = v.seeking || v.paused ? 0 : mt;
      v.requestVideoFrameCallback(cb);
    }
    v.requestVideoFrameCallback(cb);
  }
  // 「此刻画面在放哪一帧」= 回调上报的那一帧 + 实测滞后 lag（按整帧）。
  // 不再按墙上时钟连续外推：那会算出「不存在的中间值」，站点卡顿 / 高倍速下反而更偏；
  // 这里给出的永远是某一帧的真实时间，lag 没测准时退化为「回调上报帧」，偏保守不往前冲。
  function frameTimeNow() {
    const f = lastFrameInfo;
    if (!f || f.mediaTime == null) return lastFrameMediaTime;
    const F = FPS > 0 ? FPS : 25;
    const lag = frameBasisExact ? 0 : Math.max(0, Math.min(12, frameLag));
    return f.mediaTime + lag / F;
  }
  // 回调滞后（按帧）的**无侵入**采样：expectedDisplayTime 是该帧预计上屏的时刻（与
  // performance.now() 同时基），回调到达时与它的差 = 「这一帧上屏后过了多久」→ 换算成帧数。
  // 播放中持续采样取中位数：1x 下通常 < 半帧（=0，保守不往前冲），高倍速 / 页面卡顿时会明显变大。
  // 这样不用暂停、不用 seek 也能持续跟踪滞后（截图/标注不再停帧后仍能保持读数准确）。
  const lagHist = [];
  function noteFrameLagFromMeta(meta, shownAt, nowMs) {
    if (!video || video.paused || video.seeking) return;
    if (shownAt == null || !isFinite(shownAt) || shownAt <= 0) return;
    const delay = nowMs - shownAt;
    if (!isFinite(delay) || delay < 0 || delay > 250) return;
    const F = FPS > 0 ? FPS : 25;
    lagHist.push(delay * F / 1000);
    if (lagHist.length > 30) lagHist.shift();
    if (lagHist.length < 3) return;
    const sorted = lagHist.slice().sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    frameLag = Math.max(0, Math.min(12, Math.round(med)));
  }
  // 测「首帧 PTS 偏移」：本质是 mediaTime 与「视频时间」的**常量差**（部分片源首帧 PTS 不从 0
  // 开始，整条时间码都会偏大 —— 表现为视频开头停在第 0 帧、时间码却显示第 3 帧）。
  // 做法：在 1x（或暂停）时采样 (mediaTime − currentTime)，按整帧取**中位数**：两个时间轴同步
  // 前进，所以差值恒定，在任意位置采样都成立 —— 不依赖「正好抓到第一帧」，也不会被时钟与画面
  // 之间的 ±1 帧抖动带偏（这是之前只在 currentTime ≤ 1/fps 采样、常常测不到的根因）。
  const ptsHist = [];
  function notePtsOffset() {
    if (ptsVerified()) return;
    if (!video || video.paused || video.seeking || lastFrameMediaTime == null) return;
    const F = FPS > 0 ? FPS : 25;
    const rate = video.playbackRate || 1;
    // 高倍速下播放头时钟明显滞后于画面，差值不可信
    if (!video.paused && rate > 1.5) return;
    const fr = Math.round((lastFrameMediaTime - video.currentTime) * F);
    if (fr < -3 || fr > 8) return;
    ptsHist.push(fr);
    if (ptsHist.length > 24) ptsHist.shift();
    if (ptsHist.length < 3) return;
    const sorted = ptsHist.slice().sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    // 至少 3 个样本落在中位数 ±1 帧内才认（换集 / 广告插入时偏移会变，不认混合样本）
    if (ptsHist.filter(x => Math.abs(x - med) <= 1).length >= 3) ptsOffset = med / F;
  }
  function ptsVerified() { return ptsOffsetVerified; }
  // 在跳转前冻结参考偏移。用目标帧反推偏移会把误差本身视为校准量。
  function seekReferenceOffset(F) {
    if (ptsOffsetVerified) return ptsOffset;
    if (ptsHist.length < 3) return 0;
    const matching = ptsHist.filter(fr => Math.abs(fr - ptsOffset * F) < 0.5);
    return matching.length >= 3 ? ptsOffset : 0;
  }
  // 暂停并落到指定帧（非直播模式）：截图 / 录制结束时用，
  // 保证「暂停帧 = 你看到的那一帧」。不改倍速、不做帧校正 seek（避免动到用户的播放状态）。
  function pauseAtFrame(tSec) {
    if (!video || rtOn()) return;
    try { video.pause(); } catch (e) { }
    if (tSec == null || !isFinite(tSec)) return;
    const F = FPS > 0 ? FPS : 25;
    const fr = Math.floor(Math.max(0, tSec) * F + 1e-6) / F;
    // 落在帧中点：站点播放器即使吃掉几毫秒也仍在目标帧内
    try { video.currentTime = fr + 0.45 / F; } catch (e) { }
  }
  // 冻结画面：截图 / 标注取图前暂停，保证取到的是「你按下时看到的那一帧」。
  // pause 事件是异步的，所以这里直接同步调用 pause()，随后立刻 drawImage
  function freezeFrame() {
    if (!video) return;
    if (!video.paused) { try { video.pause(); } catch (e) { } }
  }
  // ── 画面指纹：用来在**不改变画面**的前提下确认「屏幕上到底是哪一帧」 ──
  // 为什么需要：暂停后 rVFC 不再触发（没有新帧上屏），拿不到当前帧的元数据；而站点播放器
  // 还会把 seek 吸附到别处，所以只能靠「比画面」来确认落点。32×32 灰度指纹读一次约 5ms，
  // 只在截图/校准时做一次，不影响播放。
  let sigCanvas = null, sigCtx = null;
  const SIG_N = 32, SIG_MATCH = 3.5;   // 平均亮度差 ≤3.5 视为同一帧（压缩噪声经验值）
  function frameSignature(src) {
    try {
      if (!src) return null;
      const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
      if (!sw || !sh) return null;
      if (!sigCanvas) {
        sigCanvas = document.createElement('canvas');
        sigCanvas.width = SIG_N; sigCanvas.height = SIG_N;
        sigCtx = sigCanvas.getContext('2d', { willReadFrequently: true });
      }
      sigCtx.drawImage(src, 0, 0, sw, sh, 0, 0, SIG_N, SIG_N);
      const d = sigCtx.getImageData(0, 0, SIG_N, SIG_N).data;
      const gray = new Uint8Array(SIG_N * SIG_N);
      let h = 2166136261;
      for (let i = 0, j = 0; i < d.length; i += 4, j++) {
        const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
        gray[j] = g;
        h = ((h ^ g) * 16777619) >>> 0;
      }
      return { hash: h, gray: gray };
    } catch (e) { return null; }
  }
  function sigDiff(a, b) {
    if (!a || !b || !a.gray || !b.gray || a.gray.length !== b.gray.length) return Infinity;
    if (a.hash === b.hash) return 0;
    let s = 0;
    for (let i = 0; i < a.gray.length; i++) s += Math.abs(a.gray[i] - b.gray[i]);
    return s / a.gray.length;
  }
  // 把画面 seek 到第 idx 帧并读回「实际渲染的是哪一帧」（mediaTime）。
  // 注意：不需要保证落在请求的那一帧——签名比对会告诉我们落到了哪一帧，
  // 站点把 seek 吸到别处也不影响（继续往下试就行）。所以这里用最轻的 seek，
  // 不做 jumpAligned 那套「核对 + 补偿」（页面卡时那套一次要 ~1 秒，校准连试几帧会超时）
  function probeFrameAt(idx, cb) {
    if (!video || idx < 0) { cb(null); return; }
    const F = FPS > 0 ? FPS : 25;
    const target = idx / F + 1e-4;
    let settled = false, fallback = 0;
    const finish = mt => {
      if (settled) return;
      settled = true;
      clearTimeout(fallback);
      try { video.removeEventListener('seeked', onSeeked); } catch (e) { }
      cb(mt == null ? null : mt);
    };
    const onSeeked = () => {
      // 等这一帧真正上屏：rVFC 是最可靠的信号，拿不到就退回一个小延时
      if (typeof video.requestVideoFrameCallback === 'function') {
        try { video.requestVideoFrameCallback(() => setTimeout(() => finish(lastFrameMediaTime), 30)); return; } catch (e) { }
      }
      setTimeout(() => finish(lastFrameMediaTime), 80);
    };
    video.addEventListener('seeked', onSeeked);
    try { video.currentTime = target; } catch (e) { finish(null); return; }
    fallback = setTimeout(() => finish(lastFrameMediaTime), 400);
  }
  // 冻结画面的「定帧校准」：把画面 seek 到候选帧并比对指纹，直到找到屏幕上那一帧。
  // 只用它来**确定时间码**：图片早已按冻结画面取好，所以校准怎么跳都不会改变图片内容。
  function calibrateToFrozen(frozenSig, cb) {
    const F = FPS > 0 ? FPS : 25;
    let done = false;
    const finish = found => {
      if (done) return;
      done = true;
      try { cb(found ? found.mediaTime : null); } catch (e) { }
    };
    if (!frozenSig || !video) { finish(null); return; }
    const base = lastFrameInfo ? lastFrameInfo.mediaTime : null;
    const start = Math.floor(dispTime() * F + 1e-6) + Math.round(frameLag);
    // 候选顺序：先按估计值，再**向前**逐帧找（屏幕上的帧一定不早于回调刚上报的那一帧，
    // 回调被拖后越多就越靠后），最后补几个向后的兜底与大跨度粗查
    const order = [0, 1, 2, 3, 4, -1, 5, 6, 7, 8, -2, -3, 12, 20, 32];
    let i = 0;
    const next = () => {
      if (done) return;
      // 都没匹配上：不猜（宁可退回「当前读数」这个已知真实帧，也不要报一个错的帧号）
      if (i >= order.length) { finish(null); return; }
      const targetFrame = start + order[i++];
      if (targetFrame < 0) { next(); return; }
      probeFrameAt(targetFrame, mt => {
        if (done) return;
        if (mt == null) { next(); return; }
        const dist = sigDiff(frozenSig, frameSignature(video));
        if (dist <= SIG_MATCH) {
          frameBasisExact = true;   // 画面就停在这一帧，之后读数不必再加滞后
          if (base != null) frameLag = Math.max(0, Math.min(24, Math.round((mt - base) * F)));
          finish({ mediaTime: mt, dist: dist });
          return;
        }
        next();
      });
    };
    next();
  }
  // 时间码基准 = 「当前正在渲染的那一帧的视频时间」= 上屏帧 mediaTime + 实测滞后 − 首帧 PTS 偏移。
  // 早先版本按墙上时钟连续外推，会算出不存在的中间值（站点卡顿/高倍速下更偏）；
  // 现在只用「真实上屏帧 + 实测滞后」，并由截图时的指纹校准持续修正。
  function dispTime() {
    const est = frameTimeNow();
    if (est == null) return video ? video.currentTime : 0;
    const F = FPS > 0 ? FPS : 25;
    let t = est - ptsOffset;
    if (video && !video.seeking) {
      const ct = video.currentTime;
      // 暂停时画面与播放头都停在原地，currentTime 就是那一帧的位置，可以作为上界；
      // 播放中 currentTime 是播放头时钟，高倍速/页面卡时会明显滞后于画面，不能拿来夹取
      if (video.paused && !ptsOffsetVerified && ct > 0 && ct < t) t = ct;
      // 停在视频最开头：第 0 帧必须显示 0（片源首帧 PTS 偏移还没测出来时同样成立），
      // 否则会看到「画面第 0 帧、时间码第 3 帧」
      if (ct < 1 / F) t = 0;
      // 首帧 PTS 偏移还没测出来时（页面刚打开、刚开始播），视频开头 0.3s 内以播放头时钟为
      // 上界：这一段里时钟与画面必定同步（差不过几帧），足以挡住「开头整体偏 2~3 帧」
      else if (!ptsOffsetVerified && ptsHist.length < 2 && ct < 0.3 && ct < t) t = ct;
    }
    const dur = (video && video.duration && isFinite(video.duration)) ? video.duration : Infinity;
    // 上限压到「最后一帧」：位置走到 dur 时画面仍是最后一帧（否则时间码会多出一帧，
    // 与画面/记录对不上）
    const maxT = (dur < Infinity && FPS > 0) ? Math.max(0, dur - 1 / FPS) : dur;
    return Math.max(0, Math.min(t, maxT));
  }
  // 跳转 + 自动校正：站点自己的播放器（芒果TV 等）会把 seek 吸附到更早的位置，
  // 表现为「点日志时间码跳过去，画面比记录的时间码早几帧」。做法是 seek 之后核对
  // **实际渲染帧**（rVFC 的 mediaTime）与目标帧的差，偏早就按实测误差补偿后再 seek 一次
  // 目标取帧内 45% 处，包含延迟复核在内最多尝试五次。
  // 用户操作优先：每次跳转分配新 token；点击 / 按键 / 滚轮都会作废进行中的跳转校正
  let jumpToken = 0;
  const bumpJumpToken = () => { jumpToken++; };
  document.addEventListener('pointerdown', bumpJumpToken, true);
  document.addEventListener('keydown', bumpJumpToken, true);
  document.addEventListener('wheel', bumpJumpToken, { capture: true, passive: true });
  function jumpAligned(t, opts) {
    const myJump = ++jumpToken;
    const stale = () => myJump !== jumpToken;
    // 跳转前记下当前位置：z / Ctrl+Z 可以跳回去（批量任务与撤销自身不记）
    if (!(opts && opts.noUndo)) { try { pushPosUndo('跳转'); } catch (e) { } }
    // opts.video：页面首次加载时控制栏的 video 可能还没挂上，允许调用方直接传元素
    // opts.keepPlaying：不暂停（用于链接定位，保持原来的「跳过去继续播」行为）
    // opts.onDone：校正结束（落点已定）后回调，用于提示里显示真实落点
    // opts.cancelled：返回 true 时立即放弃（批量任务被 Esc 取消）
    const v = (opts && opts.video) || video;
    if (!v || t == null || !isFinite(t) || t < 0) return false;
    if (v.readyState < 2 && !opts?.metadataWaited) {
      let timer;
      const resume = () => {
        clearTimeout(timer);
        v.removeEventListener('loadeddata', resume);
        if (!stale() && v.readyState > 0 && !opts?.cancelled?.()) jumpAligned(t, { ...opts, noUndo: true, metadataWaited: true });
        else if (opts?.onDone) opts.onDone(false);
      };
      v.addEventListener('loadeddata', resume, { once: true });
      timer = setTimeout(resume, v.readyState === 1 ? 600 : 4000);
      return true;
    }
    const F = FPS > 0 ? FPS : 25;
    const referenceOffset = seekReferenceOffset(F);
    const dur = (v.duration && isFinite(v.duration)) ? v.duration : 0;
    // 目标帧 = 时间码所指的那一帧：fmtTC 用 floor 判定帧号，跳转也必须落到同一帧
    let frameStart = Math.floor(t * F + 1e-6) / F;
    if (dur > 0) frameStart = Math.min(frameStart, Math.max(0, dur - 1 / F));
    const targetFrame = Math.round(frameStart * F);
    const pauseAfter = !(opts && opts.keepPlaying);
    const done = opts && opts.onDone;
    const cancelled = opts && opts.cancelled;
    const isCancelled = () => { try { return !!(cancelled && cancelled()); } catch (e) { return false; } };
    let tries = 0, ended = false, finished = false, lateUsed = 0, lateSame = 0, shift = 0, seq = 0;
    const finish = () => { if (finished) return; finished = true; ended = true; if (done) { try { done(); } catch (e) { } } };
    // currentTime 已经是播放时间轴，PTS 偏移只用于比较回传帧。
    const toMedia = videoTime => {
      let tt = videoTime;
      if (dur > 0) tt = Math.min(tt, Math.max(0, dur - 0.5 / F));
      const lo = getSeekableStart();
      return Math.max(lo, tt);
    };

    const seek = shiftSec => {
      if (ended) return;
      if (isCancelled() || stale()) { finish(); return; }
      seq++;
      const mySeq = seq;
      tries++;
      // 首跳取「帧中点」：比帧起点更抗播放器的小幅吸附（差 1~10ms 也仍在目标帧内）
      const target = toMedia(frameStart + 0.45 / F + (shiftSec || 0));
      const seekAt = Date.now();
      const wall = (typeof performance !== 'undefined' ? performance.now() : Date.now());

      let settled = false, fallback = 0, lateTimer = 0, notSeekingAt = 0, seekedSeen = false;
      if (pauseAfter) { try { v.pause(); resetSpeed(); } catch (e) { } }
      const cleanup = () => {
        try { v.removeEventListener('seeked', onSeeked); } catch (e) { }
        clearTimeout(fallback); clearTimeout(lateTimer);
      };
      const freshMedia = () => {
        const fi = lastFrameInfo;
        if (!fi || fi.submittedAt < wall || !Number.isFinite(fi.mediaTime)) return null;
        // 解码器可能先交回上次播放的帧，不能用它反向修正本次跳转。
        return Math.abs(fi.mediaTime - referenceOffset - target) <= 8 / F ? fi.mediaTime : null;
      };
      const lateCheck = () => {
        if (ended) return;
        if (isCancelled() || stale()) { finish(); return; }
        if (mySeq !== seq) return;
        if (v.seeking) {
          if (Date.now() - seekAt > 5000) { finish(); return; }
          lateTimer = setTimeout(lateCheck, 60); return;
        }
        const fm = freshMedia();
        if (fm == null) { finish(); return; }
        lastFrameMediaTime = fm;
        const lf = Math.round((fm - referenceOffset) * F);
        if (lf === targetFrame) { finish(); return; }
        // 站点播放器常在我们核对完后异步校正一次 seek（把画面挪早一帧）：
        // 先用同一目标再落一次（一次性校正），仍偏再按实测帧差补偿（持续吸附）
        if (tries < 5) {
          if (lateSame < 1) { lateSame++; cleanup(); seek(shift); return; }
          shift += (targetFrame - lf) / F;
          cleanup();
          seek(shift);
          return;
        }
        finish();
      };
      const verify = () => {
        if (ended || settled) return;
        if (isCancelled() || stale()) { cleanup(); finish(); return; }
        if (mySeq !== seq) return;
        if (Date.now() - seekAt > 15000) { cleanup(); finish(); return; }   // 整体兜底，避免卡死调用方
        if (v.seeking) { fallback = setTimeout(verify, 40); return; }       // 还在 seek：继续等
        const fm = freshMedia();
        if (fm == null) {
          if (!notSeekingAt) notSeekingAt = Date.now();
          if (Date.now() - notSeekingAt < 700) { fallback = setTimeout(verify, 30); return; }
          cleanup();
          if (pauseAfter && tries === 1 && v.requestVideoFrameCallback) {
            // 首次解码可能只显示起始帧。在同一帧内微调，触发一次新的解码。
            seek(0.1 / F);
            return;
          }
          finish(); return;
        }
        settled = true;
        cleanup();
        // 边播边跳：只为定位，不追求停帧精度，也不再校正（否则会跟播放抢）
        if (!pauseAfter) {
          lastFrameMediaTime = fm;
          try { frameBasisExact = false; } catch (e) { }
          finish();
          return;
        }
        lastFrameMediaTime = fm;
        const landedFrame = Math.round((fm - referenceOffset) * F);
        if (landedFrame !== targetFrame) {
          if (tries < 5) {
            // 直接用「目标帧 − 落点帧」修正，不再混用媒体时间与视频时间的吸附量
            shift += (targetFrame - landedFrame) / F;
            seek(shift);
            return;
          }
          finish();
          return;
        }
        // 只有真的落在目标帧上，才用这次落点校准「首帧 PTS 偏移」
        frameBasisExact = true;
        ptsOffset = fm - targetFrame / F;
        ptsOffsetVerified = true;
        // 落点正确后再短等一拍复核（站点可能随后异步校正，把画面挪早一帧）
        if (lateUsed < 4 && tries < 5) {
          lateUsed++;
          lateTimer = setTimeout(lateCheck, 220);
        } else {
          finish();
        }
      };
      const onSeeked = () => {
        seekedSeen = true;
        clearTimeout(fallback);
        fallback = setTimeout(verify, 20);
      };
      try {
        v.addEventListener('seeked', onSeeked);
        lastFrameInfo = lastFrameMediaTime = null;
        frameBasisExact = false;
        v.currentTime = target;
      } catch (e) {
        cleanup();
        finish();
        return;
      }
      // 兜底：seeked 没派发 / 派发过慢时轮询（大跨度跳转本身可能需要 >1s，不能提前核对旧帧）
      const fallbackPoll = () => {
        if (ended || settled || mySeq !== seq) return;
        if (isCancelled() || stale()) { cleanup(); finish(); return; }
        if (Date.now() - seekAt > 15000) { cleanup(); finish(); return; }
        if (!seekedSeen && Date.now() - seekAt < ((opts && opts.verifyMs) || 1500)) {
          fallback = setTimeout(fallbackPoll, 80);
          return;
        }
        verify();
      };
      fallback = setTimeout(fallbackPoll, 80);
    };
    seek(0);
    return true;
  }
  function inject(v) {
    if (wrapper) remove();
    video = v;
    if (!video || !video.parentElement) return;
    videoContainer = video.parentElement;
    if (getComputedStyle(videoContainer).position === 'static') videoContainer.style.position = 'relative';
    wrapper = document.createElement('div');
    // bottom:0 使 wrapper 铺满视频容器，侧边按钮才能以 top:50% 定位到画面垂直中间
    wrapper.style.cssText = 'position:absolute;top:0;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;';
    videoContainer.insertBefore(wrapper, videoContainer.firstChild);
    shadow = wrapper.attachShadow({ mode: 'closed' });
    const style = document.createElement('style'); style.textContent = CSS;
    shadow.appendChild(style);
    shadow.innerHTML += HTML;
    // Reset transient state for the new video, then restore its persisted state
    if (!recordingInternal) {
      state.inPoint = null; state.outPoint = null; state.markTime = null; state.tcMode = 'live';
    }
    resetFrameTracking();
    videoEvents = new AbortController();
    const listenerOpts = { signal: videoEvents.signal };
    loadState();
    // 上次起录若有崩溃面包屑：切保守模式并提示（见 checkRecCrashMark）
    try { checkRecCrashMark(); } catch (e) { }
    // 不在注入时预探测：1080p 试编开销不小（要在隐藏 iframe 里真编 1 秒），
    // 改为第一次按录制时懒探测（结果按尺寸档缓存，之后不再探）
    if (state.markTime !== null || state.inPoint !== null) {
      updateTC();
    }
    // Inject document-level recording border style (must be in document, not shadow DOM)
    if (!document.getElementById('mpp-doc-style')) {
      const ds = document.createElement('style');
      ds.id = 'mpp-doc-style';
      ds.textContent = '.mgp-rec-border{outline:12px solid #e74c3c!important;outline-offset:-6px;animation:mpp-rec-pulse .8s ease-in-out infinite}@keyframes mpp-rec-pulse{0%,100%{outline-color:#e74c3c}50%{outline-color:#ff2222}}';
      document.head.appendChild(ds);
    }

    // 倍速变了，回调滞后帧数也变（滞后按帧计），重新测
    video.addEventListener('ratechange', () => { frameLag = 0; frameBasisExact = false; }, listenerOpts);
    // 任何 seek（含站点自己的进度条）之后：画面就是刚刚呈现的那一帧，回调随后上报的就是它，
    // 所以「回调滞后」归零、按精确值读数 —— 否则会把高倍速时测到的滞后带到 1x 的新位置上，
    // 时间码凭空多出几帧（视频开头显示第 3 帧的另一种成因）
    video.addEventListener('seeked', () => { frameLag = 0; frameBasisExact = true; }, listenerOpts);
    // 同一个页面里换了视频（百度网盘切换文件、站点换集）：key 变了立刻重载记录，
    // 否则新视频会沿用上一个视频的记录（表现为「日志混在一起」）
    let lastVkey = '';
    const syncVideoKey = () => {
      const k = videoKey();
      if (!k || k === lastVkey) return false;
      lastVkey = k;
      try { loadLogs(); } catch (e) { }
      try { updateTC(); } catch (e) { }
      return true;
    };
    lastVkey = videoKey();
    ['loadstart', 'emptied', 'loadedmetadata'].forEach(ev => {
      video.addEventListener(ev, () => {
        if (ev === 'loadstart') { resetFrameTracking(); applyLiveConfig(); }
        if (syncVideoKey() || ev === 'loadedmetadata') refreshEpisodeTitle();
        if (ev === 'loadedmetadata') applyHashSeek(video);
      }, listenerOpts);
    });
    window.__mgpSyncVideoKey = syncVideoKey;
    // 标注窗口打开期间：任何来源的 play()（站点控件 / 键盘 / 自动播放）都立刻暂停
    // 暂停（任何来源：站点控件 / 快捷键 / 自动暂停 / 恢复播放前的准备）→ 立刻回到 1 倍速，
    // 避免「暂停在 2X 上、再播放发现还是 2X」这种意外
    video.addEventListener('pause', () => {
      try { resetSpeed(); } catch (e) { }   // 任何方式暂停都回到 1 倍速
      try { updateTC(); } catch (e) { }      // 顺手刷新顶部倍速标签（暂停时没有新帧回调）
    }, listenerOpts);
    ['play', 'playing'].forEach(ev => {
      video.addEventListener(ev, () => {
        if (annHost && video && !video.paused) { try { video.pause(); } catch (e) { } }
      }, listenerOpts);
    });
    video.addEventListener('ended', onVideoEnded);
    bindEvents();
    startLoop();
  }
  function onVideoEnded() { if (recordingInternal) stopRecording(); }
  function onBarMouseLeave() {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
    const bar = qs('#mgp-bar');
    const tc = qs('#mgp-tc');
    // 网页全屏：时间码保持当前位置，鼠标离开画面不回落
    if (webFsActive) { if (tc) moveTCDown(); }
    else if (tc) tc.style.transform = '';
    if (bar && !recordingInternal) bar.classList.remove('show-btns');
  }
  function bindEvents() {
    // 单击延迟执行复制（250ms），双击时间码则取消复制并切换网页全屏——两者不冲突
    // 时间码：**双击**复制紧凑时间码（单击不再写入剪贴板，避免误触覆盖剪辑板）；
    // 右键打开跳转输入框。全屏用 P / Q / Esc（原来双击切换全屏的入口已让给复制）
    // 时间码交互：
    //   左键单击 = 输入时间码跳转；右键单击 = 复制紧凑时间码；
    //   双击（左键或右键）= 就地编辑当前时间码（输入框预填原时间码，样式同日志记录的时间码编辑）
    let tcClickTimer = null, tcRcTimer = null, tcRcAt = 0;
    const tcn = qs('#mgp-tc');
    tcn.addEventListener('click', e => {
      if (e.target.closest('input')) return;
      if (e.button !== 0) return;
      e.preventDefault();
      clearTimeout(tcClickTimer);
      // 单击 = 输入时间码（内联输入框，不带时间码）；双击 = 编辑（预填当前时间码）
      tcClickTimer = setTimeout(() => { tcClickTimer = null; openTcInlineEdit(true); }, 230);
    });
    tcn.addEventListener('dblclick', e => {
      if (e.target.closest('input')) return;   // 输入框内的双击是选词
      e.preventDefault();
      e.stopPropagation();
      clearTimeout(tcClickTimer);
      tcClickTimer = null;
      openTcInlineEdit();
    });
    tcn.addEventListener('contextmenu', e => {
      if (e.target.closest('input')) return;
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      if (now - tcRcAt < 420) {           // 右键双击 → 就地编辑
        tcRcAt = 0;
        clearTimeout(tcRcTimer); tcRcTimer = null;
        openTcInlineEdit();
        return;
      }
      tcRcAt = now;
      clearTimeout(tcRcTimer);
      tcRcTimer = setTimeout(() => { tcRcTimer = null; onTC(); }, 240);   // 右键单击 → 复制
    });
    // 包一层：直接绑 captureScreenshot 会把 click 事件当成 copyOnly 传进去，
    // 变成「点按钮只复制、不下载」（与 S 键行为不一致）
    qs('#mgp-btn-ss').addEventListener('click', () => captureScreenshot(false));
    qs('#mgp-btn-rec').addEventListener('click', toggleRecording);
    // 侧边按钮：网页全屏（等同 P）/ 打开侧边栏
    const fsBtn = qs('#mgp-btn-fs');
    if (fsBtn) fsBtn.addEventListener('click', () => toggleWebFsKey());
    const sideBtn = qs('#mgp-btn-side');
    if (sideBtn) sideBtn.addEventListener('click', () => requestLogWindow());
    // 网页全屏进度条：普通进度条 —— 按下定位、拖动跟随、松开回落到实际播放位置。
    // （已取消原来「按住不动 1 秒拉长进度条、进入 ±30s 精细调整」的功能）
    // 鼠标拖动为手动实现（Chromium 自定义 appearance 的 range 鼠标原生拖动失效，触屏正常）
    const fp = qs('#mgp-fs-progress');
    if (fp) {
      const fpWrap = qs('#mgp-fs-wrap');
      const tip = qs('#mgp-fs-tip');
      const showTip = () => {
        if (!tip) return;
        const v = parseFloat(fp.value);
        if (isNaN(v)) return;
        const ratio = (parseFloat(fp.max) > parseFloat(fp.min)) ? (v - parseFloat(fp.min)) / (parseFloat(fp.max) - parseFloat(fp.min)) : 0;
        tip.style.left = (ratio * 100) + '%';
        // 气泡时间码只精确到时分秒（不显示帧号），避免与顶部帧级时间码的渲染帧差异
        tip.textContent = fmtTC(v, false);
        tip.style.display = 'block';
      };
      const fpToTime = e => {
        if (!video || !webFsActive) return;
        // 用「轨道」而不是整个 wrap 做坐标换算：wrap 里现在有左右两个时长标签，
        // 按 wrap 宽度映射会让拖动位置整体偏移（点 25% 实际落在 31%）
        const rectEl = (qs('#mgp-fs-track') || fp);
        const rect = rectEl.getBoundingClientRect();
        if (rect.width <= 0) return;
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const v = parseFloat(fp.min) + ratio * (parseFloat(fp.max) - parseFloat(fp.min));
        if (isNaN(v) || !isFinite(v)) return;
        if (Math.abs(parseFloat(fp.value) - v) > 0.001) fp.value = v;
        video.currentTime = v;
        showTip();
      };
      fp.addEventListener('input', () => {
        if (!video || !webFsActive) return;
        const v = parseFloat(fp.value);
        if (!isNaN(v) && isFinite(v)) video.currentTime = v;
      });
      fp.addEventListener('pointerdown', e => {
        if (!video || !webFsActive) return;
        const r = seekableRange();
        if (!r || r.end <= r.start) return;
        fsDragState = { dragging: true };
        // 按住即定位到指针处并进入拖动
        fpToTime(e);
        try { if (fp.setPointerCapture) fp.setPointerCapture(e.pointerId); } catch (err) { }
      });
      // 松开退出：window 级多重监听（pointerup / pointercancel / mouseup），
      // 覆盖指针捕获、拖出窗口、系统中断等 document 级监听可能漏收的场景；handler 幂等
      const endDrag = () => {
        if (!fsDragState) return;
        // 立即清空拖动状态：残留的 pointermove 不再触发定位（气泡松开即消失）
        fsDragState = null;
        if (tip) tip.style.display = 'none';
        // 退出动画期间阻止 syncFsProgress 回写 value，播放头总是动画回到实际播放位置
        fsExitAnim = true;
        const r = seekableRange();
        if (r && r.end > r.start) { fp.min = r.start; fp.max = r.end; }
        const from = parseFloat(fp.value);
        const to = video ? video.currentTime : from;
        if (Math.abs(from - to) > 0.005) {
          const t0 = performance.now();
          (function anim(now) {
            const p = Math.min(1, (now - t0) / 250);
            const eased = 1 - Math.pow(1 - p, 3);
            const v = from + (to - from) * eased;
            if (!isNaN(v) && isFinite(v)) fp.value = v;
            if (p < 1) { requestAnimationFrame(anim); } else { fsExitAnim = false; syncFsProgress(); }
          })(performance.now());
        } else {
          fsExitAnim = false;
          syncFsProgress();
        }
      };
      fp.addEventListener('pointermove', e => {
        if (!fsDragState) return;
        // 松手兜底：鼠标已松开（残余 move 的 buttons=0，窗口外松手等场景无 pointerup）立即退出
        if (e.buttons === 0) { endDrag(); return; }
        fpToTime(e);   // 普通拖动：播放点跟随指针，画面同步跳转
      });
      // 先注销旧监听再注册：换集 / 开关控制栏多次注入不累积（窗口级监听器泄漏防护）
      if (activeEndDrag) {
        window.removeEventListener('pointerup', activeEndDrag);
        window.removeEventListener('pointercancel', activeEndDrag);
        window.removeEventListener('mouseup', activeEndDrag);
        window.removeEventListener('blur', activeEndDrag);
      }
      activeEndDrag = endDrag;
      window.addEventListener('pointerup', endDrag);
      window.addEventListener('pointercancel', endDrag);
      window.addEventListener('mouseup', endDrag);
      window.addEventListener('blur', endDrag);
    }
    bindFsControls();
    // 侧边按钮 hover 显隐：靠近左右两侧按钮区域时显示，离开后隐藏
    videoContainer.addEventListener('mousemove', onBarHover);
    bindSideCols();
    videoContainer.addEventListener('mouseleave', onBarMouseLeave);
  }
  // ─── 侧边按钮 hover 显隐（按钮位于画面垂直中间左、右两侧）──
  let hoverTimer = null;
  // 全屏无操作 5s 自动隐藏时间码；任一鼠标移动即恢复显示并重置计时
  let fsIdleTimer = null;
  function showTC() {
    const tc = qs('#mgp-tc');
    if (tc) tc.classList.remove('tc-hidden');
  }
  function scheduleFsHide() {
    if (!document.fullscreenElement) return;
    clearTimeout(fsIdleTimer);
    fsIdleTimer = setTimeout(() => {
      const tc = qs('#mgp-tc');
      if (tc) tc.classList.add('tc-hidden');
    }, 5000);
  }
  // 百度网盘：站点自身没有会挡住时间码的悬浮 UI，回避（悬停时下移）只会让时间码乱动，
  // 因此这里**强制关闭**，与设置里的「时间码显示回避」无关（其他站点仍按设置）
  function isBaiduHost() {
    return /^(pan|yun)\.baidu\.com$/.test(location.hostname);
  }
  // 时间码下移：常规下移量为视频宽度的 2.5%（平滑动画）；全屏固定下移 0.5%、不做移动动画
  // 「时间码显示回避」关闭时不再向下移动；未手动设置过时按站点默认（芒果TV开、其他站点关）
  // **直播模式下一律关闭回避**：时间码恒为系统时间，位置不应再随鼠标上下移动
  function avoidTimecodeOn() {
    if (rtOn()) return false;
    if (isBaiduHost()) return false;   // 百度网盘强制不回避
    const s = window.__mgpSettings || {};
    if (s.avoidTimecode === true) return true;
    if (s.avoidTimecode === false) return false;
    return /mgtv\.com$/.test(location.hostname);
  }
  function moveTCDown() {
    const tc = qs('#mgp-tc');
    if (!tc || !videoContainer) return;
    // 百度网盘：清掉可能残留的下移位移（换集 / 改设置后仍保持原位）
    if (isBaiduHost() && !webFsActive) { tc.style.transition = ''; tc.style.transform = ''; return; }
    // 网页全屏：时间码位置参考浏览器全屏（从默认 8px 下移窗口宽 0.5%），不受回避开关影响
    if (webFsActive) {
      const r = rectForUI();
      tc.style.transform = 'translateY(' + (r.width * 0.005) + 'px)';
      return;
    }
    if (!avoidTimecodeOn()) { tc.style.transform = ''; return; }
    const r = rectForUI();
    if (r.width <= 0 || r.height <= 0) return;
    const fs = !!document.fullscreenElement;
    tc.style.transition = fs ? 'none' : '';
    tc.style.transform = 'translateY(' + (r.width * (fs ? 0.005 : 0.025)) + 'px)';
  }
  // 网页全屏时 video 脱离容器，热区/下移计算改用窗口尺寸
  function rectForUI() {
    if (webFsActive) return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    return videoContainer.getBoundingClientRect();
  }
  // ─── 网页全屏控制条：播放 / LUT / 退出按钮、悬停预览、滚轮快进、闲置自动隐藏 ──
  function bindFsControls() {
    const play = qs('#mgp-fs-play'), lut = qs('#mgp-fs-lut'), exit = qs('#mgp-fs-exit');
    const bar = qs('#mgp-fs-bar'), wrap = qs('#mgp-fs-wrap');
    const tip = qs('#mgp-fs-tip'), hover = qs('#mgp-fs-hover'), fp = qs('#mgp-fs-progress');
    [play, lut, exit].forEach(b => { if (b) b.addEventListener('mousedown', e => e.preventDefault()); });
    if (play) play.addEventListener('click', () => {
      if (!video) return;
      if (video.paused) video.play().catch(() => { }); else video.pause();
      fsWake();
    });
    if (lut) lut.addEventListener('click', () => { toggleLut(); fsWake(); });
    if (exit) exit.addEventListener('click', () => exitWebFs());
    if (bar && fp) {
      const timeAt = clientX => {
        const rect = (qs('#mgp-fs-track') || fp).getBoundingClientRect();
        if (rect.width <= 0) return null;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const mn = parseFloat(fp.min), mx = parseFloat(fp.max);
        if (!(mx > mn)) return null;
        return { ratio: ratio, t: mn + ratio * (mx - mn) };
      };
      bar.addEventListener('pointermove', e => {
        bar.classList.add('hovering');
        bar.classList.toggle('dragging', !!fsDragState);
        if (fsDragState || !tip) return;
        const h = timeAt(e.clientX);
        if (!h) return;
        tip.style.left = (h.ratio * 100) + '%';
        tip.textContent = fmtTC(h.t, false);
        tip.style.display = 'block';
        if (hover) hover.style.left = 'calc(8px + (100% - 16px) * ' + h.ratio + ')';
      });
      bar.addEventListener('pointerleave', () => {
        bar.classList.remove('hovering');
        if (!fsDragState && tip) tip.style.display = 'none';
      });
      bar.addEventListener('pointerdown', () => bar.classList.add('dragging'));
      window.addEventListener('pointerup', () => { if (bar) bar.classList.remove('dragging'); });
    }
    // 滚轮：在控制条上滚动 = 后退 / 前进 5 秒
    if (wrap) wrap.addEventListener('wheel', e => {
      if (!video || !webFsActive) return;
      e.preventDefault();
      const d = (e.deltaY || e.deltaX) > 0 ? 5 : -5;
      const r = seekableRange();
      let t = video.currentTime + d;
      if (r) t = Math.max(r.start, Math.min(r.end, t));
      video.currentTime = t;
      fsWake();
    }, { passive: false });
    if (wrap) {
      wrap.addEventListener('pointerenter', () => { fsHover = true; fsWake(); });
      wrap.addEventListener('pointerleave', () => { fsHover = false; fsWake(); });
    }
  }
  // 闲置隐藏：2.5 秒无鼠标移动时淡出控制条并隐藏鼠标（暂停 / 悬停 / 拖动时保持显示）
  let fsIdleT = null, fsHover = false, fsPlayState = null, fsLutLabel = null;
  function fsSetIdle(idle) {
    if (wrapper) wrapper.classList.toggle('fs-idle', idle);
    const v = webFsSaved && webFsSaved.v;
    if (v) { if (idle) v.style.setProperty('cursor', 'none', 'important'); else v.style.removeProperty('cursor'); }
  }
  function fsWake() {
    if (!webFsActive) return;
    fsSetIdle(false);
    clearTimeout(fsIdleT);
    fsIdleT = setTimeout(() => {
      if (!webFsActive) return;
      if (fsHover || fsDragState || (video && video.paused)) { fsWake(); return; }
      fsSetIdle(true);
    }, 2500);
  }
  function onFsMouseMove() { fsWake(); }
  // 控制条状态同步（随时间码循环调用，只在变化时改 DOM）
  function syncFsControls() {
    const playing = !!(video && !video.paused);
    if (playing !== fsPlayState) {
      fsPlayState = playing;
      const b = qs('#mgp-fs-play');
      if (b) {
        b.innerHTML = playing
          ? '<svg class="mgp-icon" viewBox="0 0 16 16"><rect x="4" y="3.2" width="2.8" height="9.6" rx="1" fill="currentColor" stroke="none"/><rect x="9.2" y="3.2" width="2.8" height="9.6" rx="1" fill="currentColor" stroke="none"/></svg>'
          : '<svg class="mgp-icon" viewBox="0 0 16 16"><path d="M5 3.2v9.6L12.6 8z" fill="currentColor" stroke="none"/></svg>';
        b.title = playing ? '暂停' : '播放';
      }
      if (!playing) fsWake();
    }
    const lbl = lutModeLabel();
    if (lbl !== fsLutLabel) {
      fsLutLabel = lbl;
      const c = qs('#mgp-fs-lut');
      if (c) { c.textContent = lbl; c.classList.toggle('on', lutMode !== 'rec709'); }
    }
  }
  // 侧栏悬停粘住：鼠标停在按钮列上时不收回按钮（否则按钮会在指针移过去的中途变回
  // pointer-events:none，点上去毫无反应 —— 网页全屏下尤其明显）
  let sideHover = false;
  function revealBarAt(clientX, clientY, r) {
    const bar = qs('#mgp-bar');
    if (!bar) return;
    const x = clientX - r.left, y = clientY - r.top;
    // 热区：距左/右边缘 80px 内，且位于垂直中间 ±160px 带（比原来略宽，靠近时不至于「刚碰到就消失」）
    const nearSide = Math.min(x, r.width - x) < 80;
    const nearMid = Math.abs(y - r.height / 2) < 160;
    if (nearSide && nearMid) {
      bar.classList.add('show-btns');
      clearTimeout(hoverTimer);
      hoverTimer = null;
      return;
    }
    if (sideHover) return;   // 指针在按钮列上：保持显示，交给 pointerleave 收起
    if (!hoverTimer) {
      hoverTimer = setTimeout(() => {
        hoverTimer = null;
        if (bar && !recordingInternal && !sideHover) bar.classList.remove('show-btns');
      }, 500);
    }
  }
  function onBarHover(e) {
    if (!videoContainer) return;
    const r = rectForUI();
    if (r.width <= 0 || r.height <= 0) return;
    moveTCDown();
    showTC();
    scheduleFsHide();
    revealBarAt(e.clientX, e.clientY, r);
  }
  // 网页全屏里鼠标可能落在控制栏 / 进度条 / LUT 画布上（都不在 videoContainer 里），
  // 只靠 videoContainer 的 mousemove 会收不到事件 → 侧栏按钮永远不显示。这里补一层文档级判断。
  function onFsHoverAnywhere(e) {
    if (!webFsActive) return;
    const r = { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    revealBarAt(e.clientX, e.clientY, r);
  }
  // 侧栏自身：进入时粘住显示，离开时按常规收起
  function bindSideCols() {
    ['.mgp-side-col.left', '.mgp-side-col.right'].forEach(sel => {
      const col = qs(sel);
      if (!col) return;
      col.addEventListener('pointerenter', () => {
        sideHover = true;
        const bar = qs('#mgp-bar');
        if (bar) bar.classList.add('show-btns');
        clearTimeout(hoverTimer);
        hoverTimer = null;
      });
      col.addEventListener('pointerleave', () => {
        sideHover = false;
        const bar = qs('#mgp-bar');
        if (bar && !recordingInternal) {
          clearTimeout(hoverTimer);
          hoverTimer = setTimeout(() => {
            hoverTimer = null;
            if (bar && !recordingInternal && !sideHover) bar.classList.remove('show-btns');
          }, 300);
        }
      });
    });
  }
  function onTC() {
    if (!video) return;
    if (state.tcMode === 'in' || state.tcMode === 'ot' || state.tcMode === 'mk') {
      state.tcMode = 'live';
      clearTimeout(stateTimer);
      saveState();
    }
    const c = fmtTC(dispTime(), true).replace(/:/g, '');
    navigator.clipboard.writeText(c).then(() => {
      mgpToast('已复制当前时间码 ( ' + c + ' )');
    }).catch(() => mgpToast('已复制当前时间码'));
  }
  // 就地编辑当前时间码：输入框预填原有时间码，Enter 跳转 / Esc 取消 / 失焦保存
  // （样式和交互与面板日志记录的时间码编辑一致）
  function openTcInlineEdit(empty) {
    const tcEl = qs('#mgp-tc');
    if (!tcEl || !video) return;
    if (tcEl.querySelector('.mgp-tc-edit')) return;
    if (tcEl.querySelector('#mgp-seek')) {            // 输入框开着时先收起
      const sb = tcEl.querySelector('#mgp-seek');
      if (sb) sb.remove();
      tcEl.classList.remove('seek-open');
    }
    const txt = qs('#mgp-tc-text'), badge = qs('#mgp-tc-badge');
    const F = FPS > 0 ? FPS : 25;
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'mgp-tc-edit';
    inp.spellcheck = false;
    inp.value = empty ? '' : fmtTC(dispTime());
    if (empty) inp.placeholder = '输入时间码';
    inp.title = (empty ? '输入时间码并按 Enter 跳转' : '修改时间码，Enter 跳转') + '，Esc 取消（支持 hh:mm:ss:ff / mm:ss:ff / mm:ss，或紧凑写法 hhmmssff / mmssff / mmss）';
    if (badge) badge.style.visibility = 'hidden';
    if (txt) txt.style.visibility = 'hidden';
    tcEl.appendChild(inp);
    inp.focus();
    try { inp.select(); } catch (e) { }
    let done = false;
    const closeEdit = () => {
      if (inp.parentElement) inp.parentElement.removeChild(inp);
      if (badge) badge.style.visibility = '';
      if (txt) txt.style.visibility = '';
    };
    const jumpTo = t => {
      if (t == null || !isFinite(t) || !video) return;
      jumpAligned(t, { onDone: () => { try { mgpToast('已跳转 ' + fmtTC(dispTime())); } catch (e) { } } });
    };
    const finish = save => {
      if (done) return;
      const raw = inp.value.trim();
      if (!save || !raw) { done = true; closeEdit(); return; }
      const lib = tcLib();
      const res = (lib && typeof lib.analyzeTCInput === 'function') ? lib.analyzeTCInput(raw, F) : null;
      if (!res) {
        const sec = parseTCInput(raw);
        if (sec == null) { try { mgpToast('无法识别的时间码：' + raw, true); } catch (e) { } inp.focus(); inp.select(); return; }
        done = true; closeEdit(); jumpTo(sec); return;
      }
      if (!res.ok) {
        try { mgpToast('无法识别的时间码：' + raw, true); } catch (e) { }
        inp.focus(); try { inp.select(); } catch (e) { }
        return;   // 留在输入框里继续改
      }
      if (res.ambiguous) {
        // 6 位紧凑写法：先问读法；输入框保持开着，取消后还能接着改
        askTCForm({ options: res.options }, sec => {
          if (sec == null) { if (inp.isConnected) { inp.focus(); try { inp.select(); } catch (e) { } } return; }
          done = true; closeEdit(); jumpTo(sec);
        });
        return;
      }
      done = true; closeEdit(); jumpTo(res.sec);
    };
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    inp.addEventListener('blur', () => setTimeout(() => { if (!tcFormOpen) finish(true); }, 120));
    inp.addEventListener('mousedown', e => e.stopPropagation());
    inp.addEventListener('click', e => e.stopPropagation());
    inp.addEventListener('dblclick', e => e.stopPropagation());
    inp.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); });
  }
  // ─── 右键时间码：输入时间码跳转 ───────────────
  // 兼容 hh:mm:ss:ff / mm:ss:ff / mm:ss / hhmmssff / mmssff / mmss，中英文冒号、有无分隔符都可以
  // （解析实现见 content/tc-parse.js，与面板「右键双击时间码」就地编辑共用同一套逻辑）
  // 6 位紧凑写法（011218）两种读法都成立时，弹窗让用户选一个（时:分:秒 / 分:秒:帧）
  function tcLib() { return (typeof window !== 'undefined') ? window.MPGTcParse : null; }
  function parseTCInput(raw) {
    const lib = tcLib();
    if (lib && typeof lib.parseTCInput === 'function') return lib.parseTCInput(raw, FPS);
    return null;
  }
  // 读法确认弹窗（居中卡片，盖住画面）：只有两个读法选项，默认选中「分:秒:帧」——
  // 点某个读法即跳转 / ↑↓ 选择后 Enter 跳转 / 点弹窗以外或 Esc 取消
  let tcFormOpen = null;
  function askTCForm(res, onPick) {
    if (!shadow) { onPick(res.options[0].sec); return; }
    if (tcFormOpen) tcFormOpen.close();
    const wrap = document.createElement('div');
    wrap.id = 'mgp-tc-modal';
    wrap.innerHTML =
      '<div class="mgp-tc-card">' +
        '<div class="mgp-tc-opts">' +
          res.options.map((o, i) => '<div class="mgp-tc-opt' + (i === 0 ? ' on' : '') + '" data-i="' + i + '">' +
            '<em>' + o.formName + '</em><b>' + fmtTC(o.sec) + '</b></div>').join('') +
        '</div>' +
      '</div>';
    shadow.appendChild(wrap);
    const rows = [...wrap.querySelectorAll('.mgp-tc-opt')];
    const close = () => {
      document.removeEventListener('keydown', onKey, true);
      // 注意：shadow root 的直接子节点没有 parentElement，必须用 parentNode / remove()
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      tcFormOpen = null;
    };
    const pick = i => {
      const o = res.options[i] || res.options[0];
      close();
      onPick(o ? o.sec : null);
    };
    const sel = () => Math.max(0, rows.findIndex(r => r.classList.contains('on')));
    const mark = i => rows.forEach((r, j) => r.classList.toggle('on', j === i));
    // 捕获阶段拦截：Esc / Enter / 上下键不要漏到页面播放器与网页全屏处理里
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); onPick(null); return; }
      if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); pick(sel()); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopImmediatePropagation();
        mark((sel() + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
        return;
      }
      if (/^[1-9]$/.test(e.key)) {
        const i = Number(e.key) - 1;
        if (rows[i]) { e.preventDefault(); e.stopImmediatePropagation(); pick(i); }
      }
    };
    rows.forEach((r, i) => r.addEventListener('click', () => pick(i)));
    wrap.addEventListener('click', e => { if (e.target === wrap) { close(); onPick(null); } });
    document.addEventListener('keydown', onKey, true);
    tcFormOpen = { close: () => { close(); onPick(null); } };
  }
  function openSeek() {
    const tcEl = qs('#mgp-tc');
    if (!tcEl || !video) return;
    // 直播模式下时间码是系统时间，按时间码跳转没有意义 → 停用
    if (rtOn()) { mgpToast('直播模式：已停用按时间码跳转', true); return; }
    const old = tcEl.querySelector('#mgp-seek');
    if (old) old.remove();
    const box = document.createElement('div');
    box.id = 'mgp-seek';
    box.innerHTML =
      '<div class="mgp-seek-row">' +
        '<input id="mgp-seek-in" spellcheck="false" title="支持 hh:mm:ss:ff / mm:ss:ff / mm:ss，或紧凑写法 hhmmssff / mmssff / mmss；中英文冒号、有无分隔符都可以" placeholder="输入时间码，按 Enter 跳转">' +
        '<button id="mgp-seek-go" type="button">跳转</button>' +
      '</div>';
    tcEl.appendChild(box);
    tcEl.classList.add('seek-open');
    const input = box.querySelector('#mgp-seek-in');
    const close = () => {
      box.remove();
      tcEl.classList.remove('seek-open');
    };
    const jump = t => {
      if (t == null || !video) return;
      jumpAligned(t, { onDone: () => { try { mgpToast('已跳转 ' + fmtTC(dispTime())); } catch (e) { } } });
      close();
    };
    const go = () => {
      const raw = input.value.trim();
      const lib = tcLib();
      const res = (lib && typeof lib.analyzeTCInput === 'function') ? lib.analyzeTCInput(raw, FPS) : null;
      if (!res) { jump(parseTCInput(raw)); return; }
      if (!res.ok) { mgpToast('无法识别的时间码', true); input.focus(); input.select(); return; }
      // 6 位两种读法都成立 → 弹窗确认（默认分:秒:帧）；取消则回到输入框继续改
      if (res.ambiguous) {
        askTCForm({ options: res.options }, sec => {
          if (sec == null) { input.focus(); input.select(); return; }
          jump(sec);
        });
        return;
      }
      jump(res.sec);
    };
    const goBtn = box.querySelector('#mgp-seek-go');
    goBtn.addEventListener('mousedown', e => e.preventDefault());
    goBtn.addEventListener('click', go);
    input.addEventListener('keydown', e => {
      // 阻止事件冒泡到页面：输入框在 Shadow DOM 内，页面按键监听会把宿主当目标
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); go(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    input.addEventListener('blur', () => setTimeout(() => {
      if (!box.isConnected) return;
      if (tcFormOpen) { input.focus(); return; }   // 读法弹窗开着：输入框别收起，取消后还能接着改
      close();
    }, 150));
    input.focus();
  }
  let lastTCFrame = -1;
  let loopRaf = null, loopTimer = null;
  function startLoop() {
    function tick() {
      if (!video) return requestAnimationFrame(tick);
      enforceSpeed();
      const cf = Math.floor(dispTime() * FPS + 1e-6);
      if (cf !== lastTCFrame) { lastTCFrame = cf; updateTC(); }
      loopRaf = requestAnimationFrame(tick);
    }
    loopRaf = requestAnimationFrame(tick);
    clearInterval(loopTimer);
    loopTimer = setInterval(updateTC, 500);
  }
  // 控制栏移除时停止循环，避免换集/开关控制栏后僵尸 rAF 与 setInterval 累积
  function stopLoop() {
    if (loopRaf) { cancelAnimationFrame(loopRaf); loopRaf = null; }
    if (loopTimer) { clearInterval(loopTimer); loopTimer = null; }
  }
  function markColorsFor(t) {
    if (t == null) return [];
    const m = logs.marks.find(x => x.time != null && Math.abs(x.time - t) < 0.01);
    return m ? markColorsOf(m) : [];
  }
  function markColorFor(t) { const c = markColorsFor(t); return c[0] || null; }
  function badgeTextColor(bg) {
    const dark = ['#9aa0a6', '#f39c12', '#f1c40f', '#f2c94c'];
    return dark.indexOf(bg) !== -1 ? '#1b1b1f' : '#ffffff';
  }
  function updateTC() {
    const txt = qs('#mgp-tc-text'), badge = qs('#mgp-tc-badge');
    if (!txt || !badge || !video) return;
    const rt = rtOn();
    let dt, bl, bc;
    if (rt) {
      // 直播模式：时间码恒为系统时间；状态标签照旧，播放中显示 LIVE
      dt = rtSeconds();
      if (state.tcMode === 'rec' || recordingInternal) { bl = 'REC'; bc = 'b-rec'; }
      else if (state.tcMode === 'in') { bl = 'IN'; bc = 'b-in'; }
      else if (state.tcMode === 'ot') { bl = 'OUT'; bc = 'b-ot'; }
      else if (state.tcMode === 'mk') { bl = 'MARK'; bc = 'b-mk'; }
      else if (video.paused) { bl = 'STOP'; bc = 'b-st'; }
      else { bl = 'LIVE'; bc = 'b-lv'; }
    } else if (state.tcMode === 'rec' || recordingInternal) {
      dt = Math.max(0, dispTime() - (state.recordingStart || 0));
      bl = 'REC'; bc = 'b-rec';
    } else if (state.tcMode === 'in') {
      dt = state.inPoint !== null ? Math.max(0, dispTime() - state.inPoint) : 0;
      bl = 'IN'; bc = 'b-in';
    } else if (state.tcMode === 'ot') {
      dt = recStopTime !== null
        ? Math.max(0, recStopTime - (state.recordingStart || 0))
        : (state.inPoint !== null && state.outPoint !== null) ? Math.max(0, state.outPoint - state.inPoint) : 0;
      bl = 'OUT'; bc = 'b-ot';
    } else if (state.tcMode === 'mk') {
      dt = state.markTime !== null ? state.markTime : dispTime();
      bl = 'MARK'; bc = 'b-mk';
    } else if (video.paused) {
      dt = dispTime(); bl = 'STOP'; bc = 'b-st';
    } else if (curSpeed > 1 || curSpeed < 1) {
      dt = dispTime(); bl = curSpeed + 'X'; bc = 'b-pl';
    } else {
      dt = dispTime(); bl = 'PLAY'; bc = 'b-pl';
    }
    const p = fmtTC(dt, true, rt ? RT_FPS : FPS).split(':');
    if (p.length === 4) txt.innerHTML = p.slice(0,3).join(':') + '<span id="mgp-tc-frames">:' + p[3] + '</span>';
    badge.textContent = bl; badge.className = bc;
    syncFsProgress();
    if (state.tcMode === 'mk') {
      const cs = markColorsFor(state.markTime);
      if (cs.length > 1) {
        // 多色：MARK 标签用渐变显示全部颜色
        badge.style.background = 'linear-gradient(90deg,' + cs.join(',') + ')';
        badge.style.color = badgeTextColor(cs[0]);
      } else if (cs.length === 1) {
        badge.style.background = cs[0]; badge.style.color = badgeTextColor(cs[0]);
      } else { badge.style.background = ''; badge.style.color = ''; }
    } else {
      badge.style.background = ''; badge.style.color = '';
    }
  }
  // 备注进入文件名（可开关）：截图/录制时若当前时刻恰好命中带备注的标记点/入点/出点则附加备注
  // 文件名里的备注：显式传入优先（批量任务会带上该条的备注），否则按时刻匹配记录。
  // 匹配容差按帧量化并取「最近」的一条 —— 之前写死 ±0.02s，而 25fps 一帧就是 40ms、
  // 批量截图/录制取的是落点时刻（可能比记录时刻晚半帧到一帧），于是「有概率文件名没有备注」。
  function noteForFile(t, explicit) {
    const s = window.__mgpSettings || {};
    if (s.noteFileName === false) return '';
    if (explicit != null && String(explicit).trim()) return String(explicit).trim();
    const F = FPS > 0 ? FPS : 25;
    const tol = Math.max(0.03, 1.05 / F);   // 一帧多一点：seek 落点可能比记录时刻晚一帧
    let best = '', bestD = Infinity;
    const consider = (time, note) => {
      if (!note || time == null || !isFinite(time)) return;
      const d = Math.abs(time - t);
      if (d <= tol && d < bestD) { bestD = d; best = note; }
    };
    for (const m of logs.marks) consider(m.time, m.note);
    for (const u of logs.inOut) {
      consider(u.inTime, u.note);
      consider(u.outTime, u.note);
    }
    return best;
  }
  // 备注段（不含分隔下划线）：用于「时间码 + 备注」拼接——有备注时备注紧跟时间码
  // 注意 noteSeg 的入参是「时间码对应的时刻」：时间码与备注必须取自同一时刻，
  // 否则会出现文件名里的时间码与备注对不上的情况
  function noteSeg(t) {
    const n = noteForFile(t);
    if (!n) return '';
    const clean = String(n).replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '');
    return clean ? clean.slice(0, 30) : '';
  }
  // 统一文件命名：【标题_时间码_备注】——无备注时为「标题_时间码」
  // - tcPlain：时间码（HH-MM-SS-FF 或紧凑数字），统一去除分隔符号得到 HHMMSSFF
  // - noteTime：与时间码对应的时刻（截图 = 当前时刻；录制 = 入点时刻），
  //   备注取自该时刻命中的标记点 / 片段，保证文件名内时间码与备注一致
  // - 无类型前缀与保存时间戳，靠扩展名区分类型
  function buildFileName(tcPlain, noteTime, ext, noteOverride) {
    const tc = String(tcPlain).replace(/[^0-9]/g, '');
    const rawNote = noteForFile(noteTime, noteOverride);
    const clean = rawNote ? String(rawNote).replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) : '';
    return titleForFile() + tc + (clean ? '_' + clean : '') + '.' + ext;
  }
  // 批量任务用：这一段产出的文件名身份严格按「记录」来（记录的时间码 + 备注），
  // 不受 seek 落点 / 显示时刻漂移影响；用完由调用方清空
  let fileOverride = null;
  function fileNameWith(tcPlain, noteTime, ext) {
    const o = fileOverride;
    if (o && (o.tc || o.note)) return buildFileName(o.tc || tcPlain, o.time != null ? o.time : noteTime, ext, o.note);
    return buildFileName(tcPlain, noteTime, ext);
  }
  // 标题段（始终写入文件名，附尾部分隔下划线）：面板重命名过的标题优先，
  // 否则取网页标题；清洗非法字符并截断 24 字——与面板显示、导出表格保持一致
  function titleForFile() {
    const t = titleForLog() || pageTitle();
    if (!t) return '';
    const clean = String(t).replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '');
    return clean ? clean.slice(0, 24) + '_' : '';
  }
  // 打点记录标题：优先取面板重命名过的自定义标题（mpp_titles custom），否则网页标题
  function titleForLog() {
    try {
      const titles = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {};
      const e = titles[videoKey()];
      if (e && e.custom === true && String(e.title || '').trim()) return String(e.title).trim();
    } catch (e) { }
    const a = autoTitle();
    if (a) return a;
    return pageTitle();
  }
  // 截图：copyOnly=true 仅复制到剪贴板（C 键）；false 下载 PNG 并复制（S 键）
  // 冻结画面 + 取指纹 → 先把「冻结画面 + 当前读数」交给调用方（用于立刻出图/开窗），
  // 再在后台用指纹校准出这一帧的准确时间码并回调 onRefine(精确时间)。
  // 关键：图片在冻结那一刻就取好了，之后的校准 seek **不会改变图片内容**，
  // 所以既保证「图 = 你按下时看到的画面」，又保证「图里的时间码 = 这一帧」。
  let calibRunning = false;
  function captureFrozenFrame(cb, onRefine, deadlineMs) {
    if (!video || !video.videoWidth) { cb(null); return; }
    freezeFrame();
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    try {
      c.getContext('2d').drawImage(video, 0, 0);
      c.getContext('2d').getImageData(0, 0, 1, 1);   // 受保护内容会在此抛错
    } catch (e) { cb(null, c, 'protect'); return; }
    const est = dispTime();
    cb(est, c);   // 立刻可用（图已定，时间码是当前读数）
    if (!onRefine) return;
    // 播到结尾：画面就是最后一帧，不必比对指纹（末尾 seek 也会被夹到最后一帧）
    const F = FPS > 0 ? FPS : 25;
    const dur = (video.duration && isFinite(video.duration)) ? video.duration : 0;
    if (video.ended || (dur > 0 && dur - video.currentTime < 2 / F)) { onRefine(null); return; }
    // 一次只跑一个校准：校准会来回 seek（虽然不影响已取好的图），并发起来画面会乱跳
    if (calibRunning) { onRefine(null); return; }
    calibRunning = true;
    let settled = false;
    const done = mt => {
      if (settled) return;
      settled = true;
      calibRunning = false;
      try { onRefine(mt == null ? null : mt - ptsOffset); } catch (e) { }
    };
    const sig = frameSignature(c);
    if (!sig) { calibRunning = false; onRefine(null); return; }
    calibrateToFrozen(sig, done);
    setTimeout(() => done(null), deadlineMs || 8000);
  }
  // ─── 悬浮在视频上的广告元素：截图 / 网页全屏要带上（暂停广告除外）；录制作暂不支持 ───
  // 站点把广告（如 <img class="adsdk_image as_animate-float">）画成 DOM 覆盖层，不在 video 画面里，
  // drawImage(video) 取不到它。识别规则：
  //   1) 已知角标 class（adsdk_image / as_animate-float 等）
  //   2) class / id / data-ad 里带 ad / ads / advert / adsdk / guanggao / 广告 等词的浮层
  // 且必须：可见、浮起来（fixed / absolute / 有 z-index）、与视频显示区相交、
  //         面积不接近整块画面（那是播放器或遮罩）、不属于暂停广告。
  const AD_OVERLAY_SEL = 'img.adsdk_image, img.as_animate-float, .adsdk_image, .as_animate-float';
  const AD_WORDS = ['ad', 'ads', 'advert', 'adverts', 'advertisement', 'adsdk', 'promo', 'guanggao', 'as_animate-float', '广告'];
  const PAUSE_RE = /pause|暂停|paused/i;
  // 广告图片一律用 crossOrigin=anonymous 的克隆图来画：直接把页面里原本的 <img> 画进 canvas
  // 会把跨域广告图带进来，画布被污染 → getImageData/toBlob 抛错 →「截图失败: 内容保护」。
  const adCorsCache = new Map();
  function adCorsImage(url, onload) {
    url = String(url || '');
    if (!url) return null;
    let item = adCorsCache.get(url);
    if (!item) {
      const im = new Image();
      if (!/^data:/.test(url)) im.crossOrigin = 'anonymous';
      item = { img: im, state: 'loading', cbs: [] };
      adCorsCache.set(url, item);
      im.onload = () => {
        item.state = (im.naturalWidth > 0) ? 'ok' : 'fail';
        const cbs = item.cbs; item.cbs = [];
        cbs.forEach(f => { try { f(); } catch (e) { } });
      };
      im.onerror = () => { item.state = 'fail'; item.cbs = []; };
      im.src = url;
    }
    if (item.state === 'ok') return item.img;
    if (onload && item.state === 'loading') item.cbs.push(onload);
    return null;
  }
  function adImgUrlsFor(el) {
    const urls = [];
    try {
      if (el.tagName === 'IMG') { const u = el.currentSrc || el.src; if (u) urls.push(u); }
      else (el.querySelectorAll ? [...el.querySelectorAll('img')] : []).forEach(im => {
        const u = im.currentSrc || im.src; if (u) urls.push(u);
      });
      const bg = getComputedStyle(el).backgroundImage || '';
      const m = /url\(["']?(.*?)["']?\)/.exec(bg);
      if (m && m[1]) urls.push(m[1]);
    } catch (e) { }
    return urls;
  }
  // 网页全屏中：网页全屏不显示在线广告（会被 hideTree 隐藏），但截图仍要带上——
  // 进入全屏前把每个广告图的位置按「相对视频画面」记下来，全屏截图时按当前画面等比还原。
  let adFullscreenShots = null;
  function captureAdShots() {
    const out = [];
    try {
      if (!video || !adOverlaySettingOn()) return out;
      const vs = videoContentBoxForAd();
      if (!(vs.width > 0 && vs.height > 0)) return out;
      const push = (url, r, op) => {
        if (!url || !r || !(r.width > 0 && r.height > 0)) return;
        out.push({
          url: url,
          nx: (r.left - vs.left) / vs.width, ny: (r.top - vs.top) / vs.height,
          nw: r.width / vs.width, nh: r.height / vs.height,
          opacity: (typeof op === 'number' && isFinite(op)) ? op : 1
        });
      };
      adOverlayList().forEach(item => {
        const el = item.el;
        if (!el) return;
        let op = 1; try { op = parseFloat(getComputedStyle(el).opacity || '1'); } catch (e) { }
        try {
          const imgs = el.tagName === 'IMG' ? [el] : [...el.querySelectorAll('img')];
          imgs.forEach(im => push(im.currentSrc || im.src, im.getBoundingClientRect(), op));
          const bg = getComputedStyle(el).backgroundImage || '';
          const m = /url\(["']?(.*?)["']?\)/.exec(bg);
          if (m && m[1]) push(m[1], item.r, op);
        } catch (e) { }
      });
    } catch (e) { }
    return out;
  }
  function adFullscreenList() {
    const vs = videoContentBoxForAd();
    if (!(vs.width > 0 && vs.height > 0)) return [];
    return (adFullscreenShots || []).map(s => ({
      el: null,
      r: { left: vs.left + s.nx * vs.width, top: vs.top + s.ny * vs.height, width: s.nw * vs.width, height: s.nh * vs.height },
      urls: [s.url], opacity: s.opacity
    }));
  }
  // 预加载检测到的广告图（最多等 maxMs）：截图前调用，避免第一次截图时广告图还没就绪
  function adPreload(maxMs) {
    return new Promise(resolve => {
      let list = [];
      try { list = adOverlayList(); } catch (e) { list = []; }
      const urls = [];
      list.forEach(item => {
        if (item.el) adImgUrlsFor(item.el).forEach(u => urls.push(u));
        else (item.urls || []).forEach(u => urls.push(u));
      });
      if (!urls.length) { resolve(); return; }
      urls.forEach(u => adCorsImage(u));
      const start = Date.now();
      const check = () => {
        let pending = false;
        urls.forEach(u => { const it = adCorsCache.get(u); if (it && it.state === 'loading') pending = true; });
        if (!pending || Date.now() - start > (maxMs || 400)) resolve();
        else setTimeout(check, 40);
      };
      check();
    });
  }
  function adOverlaySettingOn() {
    // 在线广告是芒果TV专属功能：其他站点不检测、不合成、也没有这个开关
    try { if (!/(^|\.)mgtv\.com$/i.test(location.hostname || '')) return false; } catch (e) { return false; }
    const s = window.__mgpSettings || {};
    return s.adOverlay !== false;
  }
  function adElText(el) {
    try {
      return (((el.getAttribute && el.getAttribute('class')) || '') + ' ' +
        (el.id || '') + ' ' + ((el.getAttribute && el.getAttribute('data-ad')) || '')).toLowerCase();
    } catch (e) { return ''; }
  }
  function adHasWord(text) {
    if (!text) return false;
    if (/adsdk|advert|guanggao|as_animate/.test(text)) return true;
    const toks = text.split(/[\s_-]+/).filter(Boolean);
    return toks.some(t => AD_WORDS.indexOf(t) >= 0 || /^ads?\d*$/.test(t));
  }
  function isPauseAdEl(el) {
    try {
      let n = el, d = 0;
      while (n && n.nodeType === 1 && d < 8) {
        const t = adElText(n);
        if (PAUSE_RE.test(t)) return true;   // 在暂停广告层里：不要
        if (!n.contains(el)) break;
        n = n.parentElement; d++;
      }
    } catch (e) { }
    return false;
  }
  function videoContentBoxForAd() {
    const r = video.getBoundingClientRect();
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh || !r.width || !r.height) return r;
    let fit = 'contain';
    try { fit = getComputedStyle(video).objectFit || 'contain'; } catch (e) { }
    if (fit === 'fill' || fit === 'none') return r;
    const scale = fit === 'cover' ? Math.max(r.width / vw, r.height / vh) : Math.min(r.width / vw, r.height / vh);
    const w = vw * scale, h = vh * scale;
    return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, width: w, height: h };
  }
  function adCandidatePush(list, seen, el, vs) {
    if (!el || el.nodeType !== 1 || seen.has(el)) return;
    seen.add(el);
    try {
      if (el === video || el.tagName === 'VIDEO' || (el.contains && el.contains(video))) return;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return;
      if (parseFloat(cs.opacity || '1') <= 0.01) return;
      const r = el.getBoundingClientRect();
      if (r.width < 6 || r.height < 6) return;
      if (!(vs.width > 0 && vs.height > 0)) return;
      const ix = Math.max(0, Math.min(r.right, vs.left + vs.width) - Math.max(r.left, vs.left));
      const iy = Math.max(0, Math.min(r.bottom, vs.top + vs.height) - Math.max(r.top, vs.top));
      if (ix <= 0 || iy <= 0) return;
      if (ix * iy < Math.min(r.width * r.height, vs.width * vs.height) * 0.25) return;
      if (r.width * r.height > vs.width * vs.height * 0.72) return;   // 整块画面 = 播放器 / 遮罩
      if (cs.position !== 'fixed' && cs.position !== 'absolute' && cs.zIndex === 'auto') return;
      if (isPauseAdEl(el)) return;
      list.push({ el: el, r: r });
    } catch (e) { }
  }
  function adOverlayList(root, force) {
    const list = [];
    if (!video || (!force && !adOverlaySettingOn())) return list;
    // 网页全屏：网页上不显示广告，但截图 / 标注按进入全屏前记录的位置还原
    if (!root && webFsActive && adFullscreenShots) return adFullscreenList();
    const vs = videoContentBoxForAd();
    const seen = new Set();
    const scope = (root && root.querySelectorAll) ? root : document;
    try {
      if (root && root.nodeType === 1) {
        const t = adElText(root);
        if (adHasWord(t) || (root.matches && root.matches(AD_OVERLAY_SEL))) adCandidatePush(list, seen, root, vs);
      }
      scope.querySelectorAll(AD_OVERLAY_SEL).forEach(el => adCandidatePush(list, seen, el, vs));
      scope.querySelectorAll('[class], [id], ins, [data-ad]').forEach(el => {
        if (seen.has(el)) return;
        if (adHasWord(adElText(el))) adCandidatePush(list, seen, el, vs);
      });
    } catch (e) { }
    // 只保留最外层：父子都命中时只取外层，避免同一个角标被画两遍
    return list.filter(item => !list.some(o => o !== item && o.el.contains(item.el)));
  }
  function drawAdOverlays(ctx, cw, ch, force, onload) {
    try {
      if (!ctx || !cw || !ch) return;
      const list = adOverlayList(null, force);
      if (!list.length) return;
      const vs = videoContentBoxForAd();
      if (!(vs.width > 0 && vs.height > 0)) return;
      const kx = cw / vs.width, ky = ch / vs.height;
      const drawAt = (img, r, op) => {
        if (!img || !r) return;
        const x = (r.left - vs.left) * kx, y = (r.top - vs.top) * ky;
        const w = r.width * kx, h = r.height * ky;
        if (w < 1 || h < 1) return;
        if (x + w <= 0 || y + h <= 0 || x >= cw || y >= ch) return;
        try {
          ctx.save();
          let a = 1;
          if (typeof op === 'number') a = op;
          else { try { a = parseFloat(getComputedStyle(op).opacity || '1'); } catch (e) { } }
          ctx.globalAlpha = Math.max(0, Math.min(1, isFinite(a) ? a : 1));
          ctx.drawImage(img, x, y, w, h);
          ctx.restore();
        } catch (e) { }
      };
      list.forEach(item => {
        // 虚拟广告（网页全屏里按进入全屏前的位置还原）：直接按 URL 画
        if (!item.el) {
          (item.urls || []).forEach(u => {
            const img = adCorsImage(u, onload);
            if (img) drawAt(img, item.r, (typeof item.opacity === 'number' ? item.opacity : 1));
          });
          return;
        }
        const el = item.el;
        let drew = false;
        try {
          const imgs = el.tagName === 'IMG' ? [el] : [...el.querySelectorAll('img')];
          imgs.forEach(im => {
            const r = im.getBoundingClientRect();
            const img = adCorsImage(im.currentSrc || im.src, onload);
            if (!img) return;
            drawAt(img, r, im);
            drew = true;
          });
          if (!drew) {
            const bg = getComputedStyle(el).backgroundImage || '';
            const m = /url\(["']?(.*?)["']?\)/.exec(bg);
            if (m && m[1]) {
              const img = adCorsImage(m[1], onload);
              if (img) { drawAt(img, item.r, el); drew = true; }
            }
          }
        } catch (e) { }
      });
    } catch (e) { }
  }


  // 截图：**不暂停播放**，直接取当前上屏画面（S = 下载 + 复制；C = 只复制）。
  // 时间码取当前读数（v3.9 起 1x 下与画面同帧），所以边看边连拍不打断播放；
  // 需要「图里那一帧 = 嵌入时间码 = 文件名」严格同帧时用 Shift+S 的标注截图（会停帧）。
  async function captureScreenshot(copyOnly) {
    if (!video || !video.videoWidth) { mgpToast('无画面'); return; }
    try { await adPreload(450); } catch (e) { }   // 等广告图以 CORS 方式加载好（不污染画布）
    // 直播模式下：文件名的系统时间取「按下的那一刻」
    const rtSnap = rtOn() ? fmtTC(rtSeconds(), true, RT_FPS) : '';
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    try {
      const ctx = c.getContext('2d');
      ctx.drawImage(video, 0, 0);
      drawAdOverlays(ctx, c.width, c.height);   // 广告角标等 DOM 覆盖层一起截进来
      ctx.getImageData(0, 0, 1, 1);   // 受保护内容会在此抛错
    } catch (e) { mgpToast('截图失败: 内容保护'); return; }
    // 画面已经取到手，时间码取「按下这一刻」的读数（不 seek、不校准）
    const t = rtMarkTC(dispTime());
    const tcPlain = rtSnap || fileTC(t);
    lastCaptureTC = rtSnap || fmtTC(t);
    // 非直播模式：截图后暂停并把画面落到「截图那一帧」（暂停帧 = 截图当前帧）；直播模式保持播放
    pauseAtFrame(t);
    try {
      c.toBlob(blob => {
        if (!blob) { mgpToast('截图失败'); return; }
        if (!copyOnly) downloadBlob(blob, buildFileName(tcPlain, t, 'png'));
        annCopyBlob(blob).then(ok => {
          mgpToast(copyOnly
            ? (ok ? '已复制截图' : '复制失败，请检查浏览器剪贴板权限')
            : (ok ? '截图保存 · 已复制' : '截图保存（复制失败）'), true);
        });
      }, 'image/png');
    } catch (e) { mgpToast('截图失败: 内容保护'); }
  }
  // ─── Recording (improved quality) ───────────
  let lastExpectedTime = 0, lastWallClock = 0;
  // 录制中 seek：不再锁回（锁回会与播放器自身的校正 seek 形成拉锯，导致画面卡住），
  // 而是把录制时间基准重同步到 seek 后的位置（录制时长仍按 MediaRecorder 计算，
  // 不受影响）；recAutoStop 判断用视频时间，seek 后同步更新停止目标
  function onSeekBlock(e) {
    if (!recordingInternal || !video) return;
    e.preventDefault(); e.stopPropagation();
    lastExpectedTime = video.currentTime;
    lastWallClock = performance.now() / 1000;
  }
  // 画中画保持录制开关（设置面板「画中画保持录制」）：开启后录制时自动进入画中画，
  // 页面切到后台时视频在 PiP 窗口中继续渲染（rVFC 不中断），录制画面不冻结
  function pipRecordEnabled() {
    const s = window.__mgpSettings || {};
    return s.pipRecord === true;
  }
  // 录制画面是否仍在渲染（PiP 窗口激活时后台页面也继续渲染视频）
  function pipOn() {
    return pipActive || (video != null && document.pictureInPictureElement === video);
  }
  // ─── 录制音频捕获 ─────────────────────────────
  // 优先 AudioContext（MediaElementSource）：video.captureStream() 会让 video 进入
  // 捕获模式，在部分播放器（芒果TV）上渲染被接管，后续 drawImage(video) 画不出新帧，
  // 表现为录制画面冻结（首帧后定格）而声音正常。AudioContext 只路由音频，不影响渲染；
  // AudioContext 不可用时（自动播放策略挂起 / 播放器已占用 MediaElementSource）才回退
  // video.captureStream() 取音频轨；这条回退有副作用（video 被切进捕获模式，drawImage
  // 可能取到冻结帧），所以取到音频后要**自检画面还在不在动**，冻结就立刻丢弃音频轨。
  let recAudioCtx = null;
  let recAudioDest = null;                // 上一次的 MediaStreamDestination（复用前先断开）
  let recAudioNoFallback = false;         // 本页已确认回退会把画面冻住 → 以后不再尝试
  const recAudioSrcMap = new WeakMap();   // video 元素 → MediaElementSource（createMediaElementSource 每元素仅一次）
  // 画面是否还在动：取 2 次小尺寸快照（间隔 260ms）比像素；视频本身暂停时按「没冻住」处理
  function videoStillMoving(v) {
    return new Promise(resolve => {
      try {
        if (!v || v.paused) { resolve(true); return; }
        const c = document.createElement('canvas');
        c.width = 24; c.height = 24;
        const x = c.getContext('2d', { willReadFrequently: true });
        const snap = () => {
          try {
            x.drawImage(v, 0, 0, 24, 24);
            return x.getImageData(0, 0, 24, 24).data;
          } catch (e) { return null; }
        };
        const a = snap();
        setTimeout(() => {
          const b = snap();
          if (!a || !b) { resolve(false); return; }
          let diff = 0;
          for (let i = 0; i < a.length; i += 4) { if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) diff++; }
          resolve(diff >= 2);   // 24x24=576 像素里至少 2 个像素变了
        }, 260);
      } catch (e) { resolve(false); }
    });
  }
  async function getRecAudioTrack(v) {
    try {
      if (!recAudioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw new Error('no-audio-context');
        recAudioCtx = new AC();
      }
      // Autoplay Policy：录制由用户手势触发，给 resume 一点时间（最多 500ms）
      if (recAudioCtx.state !== 'running') {
        try {
          await Promise.race([
            recAudioCtx.resume().catch(() => { }),
            new Promise(r => setTimeout(r, 500))
          ]);
        } catch (e) { }
      }
      if (recAudioCtx.state !== 'running') {
        // 仍被挂起：走下面的安全回退
        throw new Error('ac-suspended');
      }
      let src = recAudioSrcMap.get(v);
      if (!src) {
        src = recAudioCtx.createMediaElementSource(v);
        // MediaElementSource 会重路由 video 音频：必须接回扬声器保持正常出声
        src.connect(recAudioCtx.destination);
        recAudioSrcMap.set(v, src);
      }
      // 每次录制新建 MediaStreamDestination（停止会 stop 其轨道，复用旧 dest 会录到静音），
      // 但**先把上一次的 dest 断开**：否则每录一次就多挂一个节点，长时间使用会累积成崩溃隐患
      if (recAudioDest) {
        try { src.disconnect(recAudioDest); } catch (e) { }
        recAudioDest = null;
      }
      recAudioDest = recAudioCtx.createMediaStreamDestination();
      src.connect(recAudioDest);
      const t = recAudioDest.stream.getAudioTracks()[0];
      if (t) return { track: t, via: 'audiocontext' };
    } catch (e) { }
    // ── 安全回退：只用 video.captureStream() 的音频轨，并确认画面没被冻住 ──
    if (recAudioNoFallback) return null;
    try {
      const vs = v.captureStream();
      const track = (vs.getAudioTracks && vs.getAudioTracks()[0]) || null;
      // 立刻停掉它顺带捕获的视频轨，尽量减小「接管渲染」的副作用
      try { (vs.getVideoTracks ? vs.getVideoTracks() : []).forEach(t => { try { t.stop(); } catch (e) { } }); } catch (e) { }
      if (!track) return null;
      const moving = await videoStillMoving(v);
      if (!moving) {
        try { track.stop(); } catch (e) { }
        recAudioNoFallback = true;
        console.info('[MGP-REC] captureStream 音频回退会让画面冻结，已改用无声录制');
        return null;
      }
      console.info('[MGP-REC] 用 captureStream 回退取音频（AudioContext 不可用）');
      return { track, via: 'capturestream' };
    } catch (e) { recAudioNoFallback = true; return null; }
  }
  // 录制采集帧率归一化：取最接近的标准档位（25 / 30 / 50 / 60），
  // 保证输出文件为标准帧率（剪辑软件友好）；时间码仍按真实校准帧率换算，不受影响
  function normRecFps(f) {
    const n = Math.max(20, Math.min(60, Math.round(f || 25)));
    let best = 25, bd = Infinity;
    for (const s of [60, 50, 30, 25]) {
      const d = Math.abs(s - n);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  // ── 编码器可用性探测（实测必需）────────────────
  // 有的机器上 MediaRecorder.isTypeSupported('video/mp4;codecs=avc1…') 会返回 true，
  // 但实际没有可用的 H.264 编码器：一旦 start() 编码就触发 Chromium 的 CHECK 失败，
  // 整个渲染进程崩溃（页面报 STATUS_BREAKPOINT），JS 层完全 catch 不到。
  // 所以起录前先用 WebCodecs 探一下 H.264 到底能不能编（这个探测本身不会崩），
  // 不能编就改用 WebM / VP9 —— 宁可给 webm，也不要把页面搞崩。
  let recH264Ok = null;      // null = 还没探测；true/false = MediaRecorder 的 H.264 实测结果
  let recEncoderProbe = null;
  const REC_H264_KEY = 'mpp_rec_h264';
  // 尺寸档：H.264 能不能编跟分辨率强相关（核显可能小尺寸能编、1080p 直接崩），
  // 所以缓存要带尺寸档，换档就重新探测
  function recSizeBucket(w) {
    const x = w || 0;
    return x >= 1600 ? '1080' : (x >= 1000 ? '720' : '480');
  }
  function recH264Cached(bucket) {
    try {
      const v = String(localStorage.getItem(REC_H264_KEY) || '');
      const m = /^(1|0)@(\w+)$/.exec(v);
      if (!m) return null;
      if (bucket && m[2] !== bucket) return null;   // 尺寸档变了 → 重新探测
      return m[1] === '1';
    } catch (e) { return null; }
  }
  function recH264Remember(ok, bucket) {
    recH264Ok = ok === true;
    try { localStorage.setItem(REC_H264_KEY, (recH264Ok ? '1' : '0') + '@' + (bucket || '1080')); } catch (e) { }
    return recH264Ok;
  }
  // WebCodecs 速判：能编就说明有 H.264 编码器，直接用 MP4（省掉 iframe 探测）
  async function webCodecsHasH264(w, h, fps) {
    try {
      if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') return null;
      const W = w || 1920, H = h || 1080, F = fps || 25;
      // 关键：codec 电平必须和尺寸匹配（baseline 3.0 撑不住 1080p，问也只会得到 false）
      const codec = h264LevelCodec(W, H, F);
      const cfgs = [
        { codec, width: W, height: H, bitrate: 8000000, framerate: F },
        { codec: 'avc1.640028', width: Math.min(W, 1920), height: Math.min(H, 1080), bitrate: 8000000, framerate: Math.min(F, 30) },
        { codec: 'avc1.4D401F', width: Math.min(W, 1280), height: Math.min(H, 720), bitrate: 4000000, framerate: Math.min(F, 30) }
      ];
      for (const c of cfgs) {
        try { const r = await VideoEncoder.isConfigSupported(c); if (r && r.supported) return true; } catch (e) { }
      }
      return false;
    } catch (e) { return null; }
  }
  // 拿探测页地址（经桥；拿不到就是 null）
  function requestProbeUrl() {
    return new Promise(resolve => {
      let done = false;
      const onMsg = e => {
        const d = e.data;
        if (!d || d.__mgp !== 'probeUrl' || typeof d.url !== 'string' || !d.url) return;
        if (done) return;
        done = true;
        window.removeEventListener('message', onMsg);
        resolve(d.url);
      };
      window.addEventListener('message', onMsg);
      try { window.postMessage({ __mgp: 'probeUrl' }, '*'); } catch (e) { }
      setTimeout(() => { if (done) return; done = true; window.removeEventListener('message', onMsg); resolve(null); }, 400);
    });
  }
  // 隔离 iframe 里实测 MediaRecorder 的 H.264：'ok' | 'fail' | 'dead' | 'blocked'
  async function probeH264InFrame(w, h) {
    const url = await requestProbeUrl();
    if (!url) return 'blocked';
    // 关键：必须按「真实录制尺寸 + 合法电平」去试编 —— 小尺寸往往能过，
    // 但 1080p 才会暴露「编码器初始化就崩」的问题
    const codec = h264LevelCodec(w || 1280, h || 720, 25);
    const full = url + '#w=' + Math.round(w || 1280) + '&h=' + Math.round(h || 720) + '&c=' + encodeURIComponent(codec);
    return new Promise(resolve => {
      let done = false;
      const frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none;border:0';
      let loaded = false;
      const finish = res => {
        if (done) return;
        done = true;
        window.removeEventListener('message', onMsg);
        try { frame.remove(); } catch (e) { }
        resolve(res);
      };
      const onMsg = e => {
        const d = e.data;
        if (!d || d.__mgpProbe !== 1) return;
        finish(d.ok === true ? 'ok' : 'fail');
      };
      window.addEventListener('message', onMsg);
      frame.addEventListener('load', () => { loaded = true; });
      frame.addEventListener('error', () => finish('blocked'));
      frame.src = full;
      document.documentElement.appendChild(frame);
      // 2.4s 没回音：iframe 加载过 = 探测进程很可能崩了（dead）；没加载过 = 被拦（blocked）
      setTimeout(() => finish(loaded ? 'dead' : 'blocked'), 3500);
    });
  }
  // 能不能用 MediaRecorder 的 H.264：缓存 → WebCodecs 速判 → 隔离 iframe 实测
  function probeH264(w, h, fps) {
    if (recH264Ok !== null) return Promise.resolve(recH264Ok);
    if (recEncoderProbe) return recEncoderProbe;
    recEncoderProbe = (async () => {
      const bucket = recSizeBucket(w);
      const cached = recH264Cached(bucket);
      if (cached !== null) { recH264Ok = cached; return cached; }
      // WebCodecs 的 isConfigSupported 就是「按真实尺寸 + 合法电平」问的，可信：
      //   · true  → 有可用编码器，直接用 MP4（快、不受后台 iframe 节流影响）
      //   · false → 明确没有，改用 WebM
      //   · null  → 没有 WebCodecs，退到隔离 iframe 实测
      const wc = await webCodecsHasH264(w, h, fps);
      if (wc === true) return recH264Remember(true, bucket);
      if (wc === false) { console.info('[MGP-REC] WebCodecs 报 H.264 不可用，改用 WebM'); return recH264Remember(false, bucket); }
      const res = await probeH264InFrame(w, h);
      if (res === 'ok') return recH264Remember(true, bucket);
      if (res === 'fail' || res === 'dead') {
        console.info('[MGP-REC] H.264 编码器实测不可用（' + res + '），改用 WebM/VP9 录制');
        return recH264Remember(false, bucket);
      }
      // blocked：没法探测（扩展页被拦），沿用旧行为（MP4），并靠崩溃面包屑兜底
      recH264Ok = null;
      recEncoderProbe = null;
      return true;
    })();
    return recEncoderProbe;
  }
  // 录制编码固定为 MP4 / H.264 + AAC：容器与编码最通用（所有播放器 / 剪辑软件都能直接用）。
  // 不提供 WebM 档：WebM 只能装 Opus 音频，部分播放器与剪辑软件打不开，且 AAC 是 MP4 唯一被
  // 广泛支持的音频编码 —— 这就是「有的播放器能放、有的不行」的主因之一。
  // 按分辨率 / 帧率选**合法的 H.264 电平**：codec 串里的 level 必须撑得住当前尺寸，
  // 否则 Chromium 会接受 mimeType（isTypeSupported=true）却在起录时初始化编码器失败，
  // 直接把渲染进程 CHECK 崩溃（STATUS_BREAKPOINT）。这里按 H.264 电平表挑最贴近的一档。
  //   baseline 3.0 (1E) → 720x480@30 / main 3.1 (1F) → 1280x720@30 / high 4.0 (28) → 1920x1080@30
  //   high 4.2 (2A) → 1080p60 / high 5.1 (33) → 4K30 / high 5.2 (34) → 4K60
  function h264LevelCodec(w, h, fps) {
    const f = Math.max(1, Math.min(120, fps || 25));
    const px = Math.max(1, w) * Math.max(1, h);
    // 粗略按像素数 + 帧率选档（足够覆盖常见尺寸，留一档余量更安全）
    const macropx = Math.ceil(w / 16) * Math.ceil(h / 16);
    const perSec = macropx * f;
    if (px <= 720 * 480 && perSec <= 108000) return 'avc1.42E01E';   // level 3.0
    if (px <= 1280 * 720 && perSec <= 360000) return 'avc1.4D401F';  // level 3.1（main）
    if (px <= 1920 * 1080 && f <= 30) return 'avc1.640028';          // level 4.0（high）
    if (px <= 1920 * 1080 && f <= 60) return 'avc1.64002A';          // level 4.2
    if (px <= 3840 * 2160 && f <= 30) return 'avc1.640033';          // level 5.1
    return 'avc1.640034';                                            // level 5.2
  }
  // 编码档位：默认 Baseline（兼容性最广：Windows MF 实时路径、部分 AMD 驱动、无硬编环境都只保证它）；
  // 面板设置里的「H.264 High」（实验）打开后改用 High Profile。任一档位在本机编不出数据时，
  // 自动改用 WebM（见 onSilentEncoderFailure）。
  function recProfileSetting() {
    const st = window.__mgpSettings || {};
    return st.recHigh === true ? 'high' : 'baseline';
  }
  function recProfileOf(mime) {
    const m = /codecs=avc1\.([0-9A-Fa-f]{2})/.exec(String(mime || ''));
    if (!m) return /webm/i.test(mime) ? 'webm' : 'default';
    const hex = m[1].toUpperCase();
    if (hex === '42') return 'baseline';
    if (hex === '4D') return 'main';
    if (hex === '64') return 'high';
    const v = parseInt(hex, 16);
    return v >= 0x64 ? 'high' : v >= 0x4d ? 'main' : 'baseline';
  }
  // H.264 codec 串：只换 profile 位（42 / 4D / 64），constraint 与 level 由尺寸/帧率决定
  function h264CodecFor(w, h, fps, profile) {
    const base = h264LevelCodec(w || 1920, h || 1080, fps || 25);
    const m = /avc1\.([0-9A-Fa-f]{6})/.exec(base);
    const lvl = m ? m[1].slice(4, 6).toUpperCase() : '28';
    const pr = profile === 'main' ? '4D00' : profile === 'high' ? '6400' : '4200';
    return 'avc1.' + pr + lvl;
  }
  function pickRecMime(w, h, fps) {
    const WEBM = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm'
    ];
    const profile = recProfileSetting();
    // 保守模式 / 本机没有 H.264 编码器 / 本段 Baseline 也无输出 → WebM
    if (recSafeMode || recH264Ok === false || recWebmForced) {
      for (const t of WEBM) if (MediaRecorder.isTypeSupported(t)) return t;
    }
    const codec = h264CodecFor(w, h, fps, profile);
    const candidates = [
      'video/mp4;codecs=' + codec + ',mp4a.40.2',   // 选中档位 + AAC
      'video/mp4;codecs=' + codec,                  // 本机没有 AAC 编码器时的兜底（无音频）
      'video/mp4'
    ];
    for (const t of candidates) if (MediaRecorder.isTypeSupported(t)) return t;
    for (const t of WEBM) if (MediaRecorder.isTypeSupported(t)) return t;
    return 'video/mp4';
  }
  // 编码器真的出数据了：解除看门狗、记下本段 mime
  function onRecData() {
    if (recWatchdog) { clearTimeout(recWatchdog); recWatchdog = null; }
    if (recChunkBytes > 0 && !recChosenMime && recMediaRecorder) recChosenMime = recMediaRecorder.mimeType || '';
  }
  // 两段式看门狗：先 requestData 逼一次 flush（有的机器首片数据来得晚），仍无数据才判失败
  function armSilentWatchdog() {
    disarmSilentWatchdog();
    recWatchdog = setTimeout(() => {
      recWatchdog = null;
      if (!recordingInternal || recPaused || recChunkBytes > 0) return;
      try {
        if (recMediaRecorder && recMediaRecorder.state === 'recording' && typeof recMediaRecorder.requestData === 'function') {
          recMediaRecorder.requestData();
        }
      } catch (e) { }
      recWatchdog = setTimeout(() => {
        recWatchdog = null;
        if (!recordingInternal || recPaused || recChunkBytes > 0) return;
        onSilentEncoderFailure();
      }, REC_SILENT_GRACE);
    }, REC_SILENT_MS);
  }
  function disarmSilentWatchdog() {
    if (recWatchdog) { clearTimeout(recWatchdog); recWatchdog = null; }
  }
  // 起录成功但编码器不出数据：本段作废，按 High → Baseline → WebM 的顺序降级重录这一段
  function onSilentEncoderFailure() {
    const profile = recProfileSetting();
    const bad = (recMediaRecorder && recMediaRecorder.mimeType) || '';
    const wasWebm = /webm/i.test(bad);
    console.info('[MGP-REC] 编码器无输出（静默失败）：' + bad + '（档位 ' + profile + '，降级阶段 ' + recRetryStage + '）');
    recSilentDiscard = true;   // 这一段作废：不下载、不占文件名
    try { stopRecording(); } catch (e) { }
    let msg = '';
    if (!wasWebm && profile === 'high') {
      // 第一步：关闭「高级录制编码/HiP」并记住（写入设置），用 Baseline 重录
      const st = window.__mgpSettings || (window.__mgpSettings = {});
      st.recHigh = false;
      try { window.postMessage({ __mgp: 'settings', patch: { recHigh: false } }, '*'); } catch (e) { }
      recRetryStage = 1;
      msg = '高级录制编码/HiP 没有输出，已自动关闭，改用 Baseline 重录这一段';
    } else if (!wasWebm && recRetryStage < 2) {
      // 第二步：Baseline 也无输出 → 仅这一段改用 WebM（不记忆）
      recWebmForced = true;
      recRetryStage = 2;
      msg = '编码器没有输出，已改用 WebM 重录这一段';
    } else {
      recRetryStage = 0;
      recWebmForced = false;
      try { mgpToast('本机编码器没有输出，录制已停止（可尝试更新显卡驱动）', true); } catch (e) { }
      return;
    }
    try { mgpToast(msg, true); } catch (e) { }
    const startT = (recTakeStartT != null) ? recTakeStartT : (state.recordingStart || 0);
    setTimeout(async () => {
      recSilentDiscard = false;
      if (!video) { recRetryStage = 0; recWebmForced = false; return; }
      try { await seekAndSettle(startT); } catch (e) { }
      recRetrying = true;
      try { await toggleRecording(); } catch (e) { }
      recRetrying = false;
      if (batchRunning && state.outPoint != null) { recStopTarget = state.outPoint; recAutoStop = true; }
    }, 300);
  }
  async function toggleRecording() {
    if (recordingInternal) { stopRecording(); return; }
    if (!video || !video.videoWidth) { mgpToast('无画面'); return; }
    // 起录前先确认 H.264 能不能编（毫秒级；不能编就改用 WebM，避免编码器崩溃）
    try { await probeH264(video.videoWidth, video.videoHeight, FPS > 0 ? FPS : 25); } catch (e) { }
    // 当前画面时刻（与时间码显示同源）：录制起点、入点命中判断均以此为准，
    // 避免用 video.currentTime（媒体时钟领先渲染帧）导致文件名时间码比画面多几帧
    const recStartT = nowT();
    // 用户新开始的一段（非静默失败重录）：降级状态全部复位，WebM 不沿用到下一段
    if (!recRetrying) { recRetryStage = 0; recWebmForced = false; }
    recSilentDiscard = false;
    // 录制始终从当前位置开始，不改变已打好的入点/出点；
    // 仅当“正好从入点开始”且存在有效出点时，播放到出点自动停止
    const hasRange = state.inPoint !== null && state.outPoint !== null && state.outPoint > state.inPoint;
    const atIn = hasRange && Math.abs(recStartT - state.inPoint) <= 1 / FPS;
    // 从日志列表跳转到入点开始录制：当前播放位置命中某条片段记录的入点时，
    // 以该记录的出点作为自动停止目标（页面打点状态可能未设置）
    recStopTarget = null;
    if (!atIn) {
      const rec = logs.inOut.find(u => u.inTime != null && u.outTime != null && u.outTime > u.inTime
        && Math.abs(u.inTime - recStartT) <= 1 / FPS);
      if (rec) recStopTarget = rec.outTime;
    }
    recordingInternal = true;
    recAutoStop = atIn || recStopTarget != null;
    recStopTime = null;
    state.recordingStart = recStartT;
    rtMarkTC(recStartT);
    state.tcMode = 'rec'; resetSpeed();
    saveState();
    lastExpectedTime = video.currentTime;   // seek 锁定基准用媒体时钟
    lastWallClock = performance.now() / 1000;
    const btn = qs('#mgp-btn-rec'), dot = qs('#mgp-rec-dot'), icon = qs('#mgp-rec-icon');
    if (btn) btn.classList.add('active');
    if (dot) dot.style.display = 'block';
    if (icon) icon.innerHTML = '<rect x="4.5" y="4.5" width="7" height="7" rx="1.6" fill="currentColor" stroke="none"/>';
    // Show buttons during recording
    const bar = qs('#mgp-bar'); if (bar) bar.classList.add('recording');
    // Add red border around video
    if (video) video.classList.add('mgp-rec-border');
    // 录制作暂不支持在线广告：检测到悬浮广告时在开始录制时提示一下
    let hasAdNow = false;
    try { hasAdNow = adOverlayList().length > 0; } catch (e) { }
    mgpToast(atIn ? '从入点录制 → 到出点自动停止' : '录制开始', true);
    if (hasAdNow) mgpAdToast('暂不支持在线广告');
    if (video.paused) video.play().catch(()=>{});
    video.addEventListener('seeking', onSeekBlock, true);
    // 画中画保持录制（需用户手势）：页面切后台后视频在 PiP 窗口继续渲染，录制画面不冻结
    // 批量任务期间不进入画中画：每段录制都切一次 PiP 会打断页面观看与画面采集，
    // 且批量录制本就在页面上逐条执行
    if (!recSafeMode && !batchRunning && pipRecordEnabled() && typeof video.requestPictureInPicture === 'function') {
      video.requestPictureInPicture().then(() => { pipActive = true; }).catch(() => { pipActive = false; });
    }
    // 录制编码固定 MP4 / H.264 + AAC，分辨率跟随视频本身（不缩放）——
    // 「录制编码」下拉已移除：WebM 档只能配 Opus 音频，部分播放器与剪辑软件打不开，
    // 固定成 MP4+AAC 后录出来的文件到处都能直接用。
    //
    // 色彩：**不再做「画布压缩到 limited + 改写容器标签」那套修正**。
    // 实测（Material/qc-dev/probe-color-variants.js，8 色块图端到端比对）：
    //   · 加 contrast(85.88%) 压缩 + 标签改 limited（旧实现）→ 画面范围准，但**饱和度被吃掉约 20 级**
    //     （纯红 255,0,0 录出来解回 226,2,4），整体发灰；
    //   · 不压缩、标签改 limited → 黑白被拉开（16→0、235→255），画面发闷；
    //   · **不压缩、也不动标签（现在的做法）** → 黑白灰准确（16→14、235→232），
    //     饱和色误差最小 —— 因为 Chromium 录出来的 MP4 本身就是「full-range 画面 + full-range 标注」自洽的，
    //     多余的压缩/改写只会引入偏差。
    // 保留：录制诊断里的 rangeFix 字段（现在恒为 'off(native)'），方便排障时确认没有额外处理
    // canvas 转绘方案（实测最稳）：video.captureStream 直捕源流在部分播放器（芒果TV）会卡住画面
    recCanvas = document.createElement('canvas');
    let recW = video.videoWidth, recH = video.videoHeight;
    // 保守模式：画布最长边封到 1920，显著降低编码器初始化压力（个别驱动/4K 源会崩）
    if (recSafeMode && recW > 1920) {
      recH = Math.max(2, Math.round(recH * 1920 / recW));
      recW = 1920;
    }
    recCanvas.width = recW;
    recCanvas.height = recH;
    // alpha:false（不透明）+ 显式 sRGB：
    //   ① 不透明画布不会有 alpha 预乘 / 合成带来的颜色变化，编码器拿到的是纯 RGB；
    //   ② 不透明画布在 Chromium 里走更快的合成路径，主线程开销更低（给编码器让 CPU）
    recCtx = recCanvas.getContext('2d', { alpha: false, colorSpace: 'srgb', willReadFrequently: false });
    if (recCtx) { try { recCtx.imageSmoothingQuality = 'medium'; } catch (e) { } }
    // 画布挂入文档（移出视口不可见）：部分 Chromium 版本对不在文档中的 canvas
    // captureStream 采样会停止产帧，导致录制只有首帧画面
    recCanvas.style.cssText = 'position:fixed;left:-99999px;top:0;pointer-events:none;';
    document.body.appendChild(recCanvas);
    // 立即绘制首帧，避免录制开头输出空白帧
    paintRecFrame();
    // 采集方式对齐 v1.0 那条「很顺」的链路：captureStream() **不指定帧率** ——
    // 画布每被绘制一次就产一帧，帧时间戳由浏览器按真实绘制时刻给出；
    // 绘制由 requestVideoFrameCallback 驱动，源视频每来一个新帧才画一次（按 mediaTime 去重）。
    // 于是输出帧数 ≈ 源帧数、没有重复帧、也没有时间戳重排，播放最顺。
    // （此前用 captureStream(定帧率) + MediaStreamTrackProcessor/Generator 重打时间戳做 CFR：
    //   多了一层读取与重写，网格与源节奏一有抖动就插重复帧或丢帧，反而发顿）
    const capFps = normRecFps(FPS);   // 仅用于诊断与硬件编码探测（不再用来限制采集帧率）
    const mt = pickRecMime(recCanvas.width, recCanvas.height, FPS > 0 ? FPS : 25);
    // WebM 重录时沿用最初的起点，文件名/时间码不随后退的 2 秒漂移
    if (!recRetrying) recTakeStartT = recStartT;
    // mimeType 是否真的能装音频（本机没有 AAC 编码器时会退回纯视频候选）。
    // ⚠️ 关键：不能在「mimeType 没有音频编码器」时把音频轨塞进 MediaRecorder ——
    // Chromium 的 MP4 muxer 会 CHECK 失败，整个渲染进程崩溃（页面报 STATUS_BREAKPOINT）
    const mtHasAudio = !recSafeMode && /(mp4a|opus)/i.test(mt);
    let recStreamLocal = null;
    try {
      recStream = recCanvas.captureStream();
      recStreamLocal = recStream;
    } catch (e) {
      recStream = null;
    }
    if (!recStream || !recStream.getVideoTracks().length) {
      recordingInternal = false;
      recAutoStop = false;
      if (recCanvas && recCanvas.parentElement) recCanvas.parentElement.removeChild(recCanvas);
      recCanvas = null; recCtx = null;
      mgpToast('无法采集视频流', true);
      return;
    }
    // 音频：只用 AudioContext（不动 video 的捕获模式）；拿不到就录无声，不再回退 captureStream
    const audioRes = mtHasAudio ? await getRecAudioTrack(video) : null;
    let audioVia = audioRes ? audioRes.via : (mtHasAudio ? 'none' : 'no-aac');
    if (audioRes && audioRes.track) {
      try { recStream.addTrack(audioRes.track); } catch (e) { }
    }
    if (!mtHasAudio) {
      console.info('[MGP-REC] 本机不支持 MP4+AAC，本次录制没有声音：' + mt);
      try { mgpToast('本机不支持 MP4+AAC，本次录制没有声音', true); } catch (e) { }
    } else if (!audioRes) {
      console.info('[MGP-REC] 未取到音频轨（AudioContext 不可用），本次录制没有声音');
    }
    // 目标码率：按画布分辨率档位取值。
    // ⚠️ MediaRecorder 的 videoBitsPerSecond 只是「目标值」，Chromium 的 H.264 编码器
    // 实测只按约 42% 兑现（1080p 请求 16Mbps → 实际约 7.6Mbps，请求 48Mbps → 实际约 20Mbps，
    // 线性关系、不会饱和）。所以这里按「想要的实得码率 ÷ 0.42」反推请求值：
    //   4K → 请求 80Mbps（实得约 34Mbps）· 1080p → 40Mbps（约 17Mbps）
    //   720p → 24Mbps（约 10Mbps）· 更小 → 16Mbps（约 6.7Mbps）
    // 实测见 Material/qc-dev/probe-rec-bitrate.js。H.264 走硬件编码，提高码率几乎不增加 CPU
    const recPx = recCanvas.width * recCanvas.height;
    let videoBits = recPx >= 3840 * 2160 ? 80000000
      : recPx >= 1920 * 1080 ? 40000000
      : recPx >= 1280 * 720 ? 24000000
      : 16000000;
    // 保守模式：请求码率封顶 20Mbps（高码率请求在部分硬件编码器上会初始化失败）
    if (recSafeMode) videoBits = Math.min(videoBits, 20000000);
    // 起录失败时干净复位（UI / 轨道 / 画布 / 画中画），避免状态卡死
    const resetFailedStart = msg => {
      disarmSilentWatchdog();
      recordingInternal = false; recAutoStop = false;
      if (video) { video.removeEventListener('seeking', onSeekBlock, true); video.classList.remove('mgp-rec-border'); }
      if (pipOn()) { pipActive = false; document.exitPictureInPicture().catch(() => { }); }
      if (recStream) { try { recStream.getTracks().forEach(t => t.stop()); } catch (e) { } recStream = null; }
      if (recCanvas && recCanvas.parentElement) recCanvas.parentElement.removeChild(recCanvas);
      recCanvas = null; recCtx = null;
      recMediaRecorder = null;
      if (btn) btn.classList.remove('active'); if (dot) dot.style.display = 'none';
      if (icon) icon.innerHTML = '<circle cx="8" cy="8" r="5" fill="currentColor" stroke="none"/>';
      if (bar) bar.classList.remove('recording');
      try { mgpToast(msg, true); } catch (e) { }
    };
    // 构造 + 启动一次（失败返回 null）。MediaRecorder 的构造与 start() 都可能抛错 ——
    // 之前在 try 外面直接 start()，一旦抛错整段录制状态会卡住
    const tryStartRecorder = (stream, mimeType) => {
      try {
        const rec = new MediaRecorder(stream, {
          mimeType: mimeType || undefined,
          videoBitsPerSecond: videoBits,
          audioBitsPerSecond: 128000
        });
        rec.ondataavailable = e => {
          if (e.data.size > 0) {
            recChunks.push(e.data);
            recChunkBytes += e.data.size;
            recLastChunkAt = performance.now();
            onRecData();
          }
        };
        rec.onstop = () => finishRecording();
        rec.onerror = () => {
          if (recordingInternal) {
            try { mgpToast('录制出错（编码器异常），已停止', true); } catch (e) { }
            stopRecording();
          }
        };
        rec.start(250);
        return rec;
      } catch (e) {
        console.info('[MGP-REC] 起录失败：' + (e && e.message));
        return null;
      }
    };
    recChunks = [];
    recChunkBytes = 0;
    recLastChunkAt = performance.now();
    recStartAt = performance.now();
    // 面包屑：起录这一步若把渲染进程搞崩，下次注入就能发现并切保守模式
    recMarkCrash({ mime: mt, bits: videoBits, w: recCanvas.width, h: recCanvas.height, safe: recSafeMode, via: audioVia });
    recMediaRecorder = tryStartRecorder(recStream, mt);
    if (recMediaRecorder) { recClearMark(); armSilentWatchdog(); }   // start 成功 ≠ 出数据，还要看门狗
    if (!recMediaRecorder) {
      // 回退：去掉音频轨 + 默认 mimeType 再试一次。
      // 部分机器上「H.264+AAC 组合配置」会让 muxer / 编码器初始化失败（甚至渲染进程崩溃），
      // 退成无声录制至少能拿到画面
      try { recStream.getAudioTracks().forEach(t => { try { recStream.removeTrack(t); } catch (e) { } }); } catch (e) { }
      const mime2 = (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/mp4')) ? 'video/mp4' : '';
      recMediaRecorder = tryStartRecorder(recStream, mime2);
      if (recMediaRecorder) {
        audioVia = 'fallback-video-only';
        try { mgpToast('音频配置不可用，已改用无声录制', true); } catch (e) { }
      }
    }
    if (!recMediaRecorder) {
      resetFailedStart('无法开始录制：浏览器编码器不可用');
      return;
    }
    // 绘制驱动：源视频每来一个新帧画一次（requestVideoFrameCallback + mediaTime 去重），
    // 画布因此「一源帧产一帧」，captureStream() 跟着给出与实际节奏一致的时间戳。
    // 不做重复绘制也不做定时重绘：全尺寸 drawImage（1080p 每帧约 8MB 像素搬运）是主线程
    // 最大开销，画得越少留给编码器的 CPU 越多。
    // 不支持 rVFC 的浏览器退回 rAF 常驻绘制（按源帧率节流）。
    let recLastDrawMedia = -1;
    const recPaintViaFrameCb = () => {
      if (!recordingInternal) return false;
      const v = video;
      if (!v || typeof v.requestVideoFrameCallback !== 'function') return false;
      // 每拍都用「当前 video」重新挂回调：录制中播放器重建 / 换源后自动跟到新 video
      v.requestVideoFrameCallback((now, meta) => {
        if (!recordingInternal) return;
        const m = meta && meta.mediaTime != null ? meta.mediaTime : -1;
        if (m !== recLastDrawMedia) { recLastDrawMedia = m; paintRecFrame(); }
        recPaintViaFrameCb();
      });
      return true;
    };
    if (!recPaintViaFrameCb()) {
      const targetMs = 1000 / Math.max(15, Math.min(60, capFps));
      let lastPaint = 0;
      const recRafLoop = ts => {
        if (!recordingInternal) return;
        if (!lastPaint || ts - lastPaint >= targetMs - 1) { lastPaint = ts; paintRecFrame(); }
        recPaintRaf = requestAnimationFrame(recRafLoop);
      };
      recPaintRaf = requestAnimationFrame(recRafLoop);
    }
    // 保活补帧：源视频被暂停 / 卡住时 rVFC 不再回调，视频轨会停摆而音频仍在继续 →
    // 音画时长对不上（播放器里表现为画面定格后声音还在走）。超过 500ms 没有新帧就补画一帧。
    // 正常播放时每帧都在 40ms 内由 rVFC 触发，这里不会生效（不影响「一源帧一帧」）
    recKeepAliveTimer = setInterval(() => {
      if (!recordingInternal) { clearInterval(recKeepAliveTimer); recKeepAliveTimer = null; return; }
      if (recPaused) return;
      if (performance.now() - recLastDrawAt > 500) paintRecFrame();
    }, 500);
    // 录制诊断（排障用）：停止 / 结束时 console.info 输出，用于定位「画面卡住 / 掉帧」类问题
    recDiag = {
      fps: FPS,
      capFps,
      mimeType: mt,
      videoBits,
      audioVia,
      resW: recCanvas.width,
      resH: recCanvas.height,
      canvasInDom: !!recCanvas.parentElement,
      draws: 0, drawFails: 0, adopted: false,
      rangeFix: 'off(native)',
      hwEnc: 'probing', hwEncCfg: ''
    };
    // 硬件编码器能力探测已移除：VideoEncoder.isConfigSupported 只是诊断用途，
    // 但个别显卡驱动上调用它会让 GPU 进程崩溃（整页 STATUS_BREAKPOINT），
    // 而它对我们没有任何功能价值 —— 直接跳过，诊断字段固定标注 skipped
    recDiag.hwEnc = 'skipped';
    recDiag.safeMode = recSafeMode;
    recDiagTimer = setInterval(() => {
      if (!recordingInternal) return;
      recDiag.draws = recDrawOk;
      recDiag.drawFails = recDrawFail;
      recDiag.adopted = recVideoAdopted;
      recDiag.chunkBytes = recChunkBytes;
      recDiag.chunkCount = recChunks.length;
      recDiag.currentTime = video ? video.currentTime : -1;
    }, 500);
    // 画面活性检测：视频在播放（currentTime 前进）但 canvas 内容持续无变化 →
    // 绘制已失效（drawImage 冻结 / video 渲染被接管），自动停止录制避免产出
    // "画面定格"的废片。每 2s 采样一次。
    // ⚠️ 采样走「缩到 64×36 的小画布再 getImageData」：直接对大画布 getImageData
    // 会触发 GPU→CPU 回读，1080p 下每次都可能卡住主线程十几毫秒（丢帧元凶之一）
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 64; probeCanvas.height = 36;
    const probeCtx = probeCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    recLastHash = null; recFreezeCount = 0; recLastCT = -1;
    recFreezeTimer = setInterval(() => {
      if (!recordingInternal) return;
      if (!recCtx || !recCanvas || !video) { recLastCT = video ? video.currentTime : -1; return; }
      if (video.paused || video.readyState < 2) { recLastCT = video.currentTime; return; }
      let h = 0;
      try {
        probeCtx.drawImage(recCanvas, 0, 0, probeCanvas.width, probeCanvas.height);
        const d = probeCtx.getImageData(0, 0, probeCanvas.width, probeCanvas.height).data;
        for (let i = 0; i < d.length; i += 16) h = (h * 31 + d[i]) | 0;
      } catch (e) { recLastCT = video.currentTime; return; }   // 画布 tainted：无法采样，跳过
      const ct = video.currentTime;
      if (recLastHash !== null && h === recLastHash && ct > recLastCT) {
        recFreezeCount++;
        if (recFreezeCount >= 4) {   // ~8 秒无变化 → 冻结，止损停止
          recDiag.freeze = recFreezeCount;
          try { mgpToast('录制画面已冻结，录制已停止', true); } catch (e) { }
          stopRecording();
          return;
        }
      } else {
        recFreezeCount = 0;
      }
      recLastHash = h;
      recLastCT = ct;
    }, 2000);
    // ─── 编码跟不上时的诊断（不再自动降级）─────────
    // v1.0 的采集链路（一源帧画一次 + captureStream 直连）本身不做帧率干预，实测最顺；
    // 这里只把「编码停滞 / 吞吐不足」记进诊断日志，便于排障时判断是不是机器编码能力吃紧，
    // 不再中途改帧率（改帧率要重建时间戳网格，反而引入卡顿）。
    recLastChunkAt = recLastChunkAt || performance.now();
    const recWatch = setInterval(() => {
      if (!recordingInternal) { clearInterval(recWatch); return; }
      const now = performance.now();
      const elapsed = (now - recStartAt) / 1000;
      if (elapsed < 4) return;
      const stalled = now - recLastChunkAt > 2500;
      const expectedBytes = ((videoBits + 128000) / 8) * elapsed * 0.3;
      const lowThroughput = recChunkBytes > 0 && recChunkBytes < expectedBytes && expectedBytes > 20000;
      if (recDiag) recDiag.encoderSlow = stalled ? 'stalled' : (lowThroughput ? 'lowThroughput' : 'ok');
    }, 2000);
    // Render：16ms 定时重绘已在上面启动（captureStream 只在 canvas 有新绘制时产帧），
    // 不再叠加 rVFC / rAF 绘制链——多驱动无收益且增加不确定性
    // 录制绘制：先校验 video 引用健康度（播放器重建 / 切清晰度 / 元素被移除时自动重定位），
    // 再 drawImage 转绘。绘制连续失败（画面源不可用）时止损停止，避免产出「只有第一帧」的废片
    function paintRecFrame() {
      if (!recordingInternal) return;
      // 引用失效检测：video 不在文档 / 无媒体数据 / 尺寸丢失 → 尝试重定位当前播放器 video；
      // 重定位失败后每 2 秒重试一次（播放器重建期间新 video 可能延迟就绪）
      if (!video || !video.isConnected || video.readyState === 0 || video.videoWidth === 0) {
        if (!recAdoptPending || performance.now() - recAdoptPending > 2000) {
          recAdoptPending = performance.now();
          const cand = (window.__mgp_video && window.__mgp_video !== video && window.__mgp_video.isConnected && window.__mgp_video.videoWidth > 0)
            ? window.__mgp_video
            : ([...document.querySelectorAll('video')].find(x => x !== video && x.isConnected && x.videoWidth > 0 && x.readyState >= 2) || null);
          if (cand) {
            adoptRecVideo(cand);
            recVideoAdopted = true;
            try { mgpToast('录制已跟随新的视频源', true); } catch (e) { }
          }
        }
      } else {
        recAdoptPending = 0;
      }
      let ok = false;
      try {
        if (recCtx && video && video.isConnected && video.readyState >= 2 && video.videoWidth > 0) {
          // 只补偿色度收缩（见 REC_SAT_FIX 说明）：不动亮度/黑白，避免再出现「发灰」
          recCtx.filter = REC_SAT_FIX;
          recCtx.drawImage(video, 0, 0, recCanvas.width, recCanvas.height);
          ok = true;
        }
      } catch (e) { /* protected content or hidden video */ }
      finally {
        if (recCtx) { try { recCtx.filter = 'none'; } catch (e) { } }
      }
      if (ok) { recDrawOk++; recDrawFail = 0; recDrawFailAt = 0; recLastDrawAt = performance.now(); }
      else {
        if (!recDrawFailAt) recDrawFailAt = performance.now();
        recDrawFail++;
        // 连续 ~3s 无法绘制（按时间戳判断，适配 rAF 帧率）：画面源已不可用且重定位未成功，止损停止
        if (performance.now() - recDrawFailAt > 3000) {
          try { mgpToast('视频画面源已失效，录制已停止', true); } catch (e) { }
          stopRecording();
        }
      }
    }
    // 录制中 video 元素被播放器重建 / 替换：把绘制与跳转锁定切换到新 video 引用
    function adoptRecVideo(nv) {
      if (video && video !== nv) {
        video.removeEventListener('ended', onVideoEnded);
        video.removeEventListener('seeking', onSeekBlock, true);
      }
      video = nv;
      video.addEventListener('ended', onVideoEnded);
      video.addEventListener('seeking', onSeekBlock, true);
      // 重同步跳转锁定基准。
      // ⚠️ 不在这里改画布尺寸：录制中途改变分辨率会让编码器收到与首帧不同的尺寸，
      // MP4（H.264）随后花屏 / 绿块。画布保持起始尺寸，新视频按画布尺寸缩放绘制
      lastExpectedTime = video.currentTime;
      lastWallClock = performance.now() / 1000;
      try { mgpToast('录制已跟随新的视频源', true); } catch (e) { }
    }
    // 独立 rAF 轻量 tick：持续维护录制期望时间（跳转锁定），暂停时也保持时钟新鲜
    (function tickExpected() {
      if (!recordingInternal) return;
      const now = performance.now() / 1000;
      const elapsed = now - lastWallClock;
      if (recPaused) { lastWallClock = now; recRaf = requestAnimationFrame(tickExpected); return; } // 暂停中不累加期望时间
      if (!video.paused && video.readyState >= 2) {
        lastExpectedTime += elapsed * video.playbackRate;
      }
      lastWallClock = now;
      // 正好从入点开始录制：播放到出点自动停止（用画面时刻判断，与打点同源）
      if (recAutoStop && (recStopTarget != null ? dispTime() >= recStopTarget : (state.outPoint !== null && dispTime() >= state.outPoint))) {
        stopRecording();
        return;
      }
      recRaf = requestAnimationFrame(tickExpected);
    })();
  }
  function stopRecording() {
    recordingInternal = false;
    if (recRaf) cancelAnimationFrame(recRaf);
    if (recPaintRaf) cancelAnimationFrame(recPaintRaf);
    if (recKeepAliveTimer) { clearInterval(recKeepAliveTimer); recKeepAliveTimer = null; }
    if (recDiagTimer) { clearInterval(recDiagTimer); recDiagTimer = null; }
    if (recFreezeTimer) { clearInterval(recFreezeTimer); recFreezeTimer = null; }
    try {
      if (recDiag) {
        recDiag.draws = recDrawOk; recDiag.drawFails = recDrawFail; recDiag.adopted = recVideoAdopted;
        console.info('[MGP-REC] stopped', JSON.stringify(recDiag));
      }
    } catch (e) { }
    video.removeEventListener('seeking', onSeekBlock, true);
    // 录制结束：退出画中画（若录制期间进入），恢复页面内视频显示
    if (pipOn()) {
      pipActive = false;
      document.exitPictureInPicture().catch(() => { });
    }
    recPaused = false;
    recStopTarget = null;
    recStopTime = video ? dispTime() : (state.recordingStart || 0);
    state.tcMode = 'ot';
    saveState();
    // 非直播模式：录制结束暂停在「这一段录制的最后一帧」；直播模式保持播放
    // 暂停帧 = 这一段录制的最后一帧
    pauseAtFrame(recStopTime);
    // Remove recording UI state
    const bar = qs('#mgp-bar'); if (bar) bar.classList.remove('recording');
    if (video) video.classList.remove('mgp-rec-border');
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => { state.tcMode = 'live'; saveState(); }, 2000);
    if (recMediaRecorder && recMediaRecorder.state !== 'inactive') recMediaRecorder.stop();
    else finishRecording();
  }
  // ─── 批量任务完成通知（批量截图 / 录制需等每一步结束再执行下一条）──
  // ok = false 表示本次录制没有产出内容（空录制 / 被取消），批量流程据此统计失败
  let batchFinishWaiters = [];
  function waitRecFinished() { return new Promise(r => { batchFinishWaiters.push(r); }); }
  function notifyRecFinished(ok) {
    const ws = batchFinishWaiters; batchFinishWaiters = [];
    ws.forEach(f => { try { f(ok !== false); } catch (e) { } });
  }
  function finishRecording() {
    const mimeType = recMediaRecorder ? recMediaRecorder.mimeType : '';
    if (recStream) { recStream.getTracks().forEach(t=>t.stop()); recStream = null; }
    if (recCanvas && recCanvas.parentElement) recCanvas.parentElement.removeChild(recCanvas);
    recMediaRecorder = null; recCanvas = null; recCtx = null;
    try {
      if (recDiag) {
        recDiag.draws = recDrawOk; recDiag.drawFails = recDrawFail; recDiag.adopted = recVideoAdopted;
        recDiag.chunks = recChunks.length;
        recDiag.duration = Math.max(0, recStopTime - (state.recordingStart || 0));
        console.info('[MGP-REC] saved', JSON.stringify(recDiag));
      }
    } catch (e) { }
    const btn = qs('#mgp-btn-rec'), dot = qs('#mgp-rec-dot'), icon = qs('#mgp-rec-icon');
    if (btn) btn.classList.remove('active'); if (dot) dot.style.display = 'none';
    if (icon) icon.innerHTML = '<circle cx="8" cy="8" r="5" fill="currentColor" stroke="none"/>';
    mgpHideToast();
    // 编码器无输出而作废的一段：不下载、不占文件名、不通知批量失败（重录由 onSilentEncoderFailure 负责）
    if (recSilentDiscard) {
      recSilentDiscard = false;
      disarmSilentWatchdog();
      recChunks = [];
      state.tcMode = 'live';
      return;
    }
    disarmSilentWatchdog();
    if (recChunks.length === 0) { mgpToast('录制为空'); recChunks = []; state.tcMode = 'live'; notifyRecFinished(false); return; }
    // 批量任务取消：本段录制作废（不下载、不写剪贴板），仅收尾并通知批量流程
    if (recAbort) {
      recAbort = false;
      recChunks = [];
      state.tcMode = 'live';
      mgpToast('已取消当前录制', true);
      notifyRecFinished(false);
      return;
    }
    // 容器跟着实际 mime 走：本机没有 H.264 编码器时录的是 webm，不能硬写成 .mp4
    const isWebm = /webm/i.test(mimeType || '');
    const ext = isWebm ? 'webm' : 'mp4';
    // 录制文件名：时间码固定用「入点时间码」（recordingStart），备注取自同一时刻，
    // 保证文件名内时间码与备注严格对应（此前时间码用停止时刻、备注用入点，二者不一致）
    const name = fileNameWith(fileTC(state.recordingStart || 0), state.recordingStart || 0, ext);
    fileOverride = null;   // 只作用于这一段的命名
    const dur = recStopTime !== null ? Math.max(0, recStopTime - (state.recordingStart || 0)) : 0;
    const sec = Math.round(dur * 2) / 2;
    // 不再把片段时长写进剪贴板（会静默覆盖用户剪贴板；批量录制还会每段写一次）
    // 原始文件快照：arrayBuffer 转换期间 recChunks 可能被下一次录制覆盖，回退时用快照
    const rawBlob = new Blob(recChunks, { type: mimeType || 'video/mp4' });
    const saveAndToast = blob => {
      downloadBlob(blob, name);
      mgpToast('录制结束 — ' + sec + 's' + (isWebm ? '（WebM）' : ''), true);
      notifyRecFinished(true);   // 通知批量流程：本段录制已完成（有产出）
    };
    // WebM 不需要（也不能）走 MP4 remux：直接保存原始文件
    if (isWebm) {
      saveAndToast(rawBlob);
      return;
    }
    // 统一走 remux 生成「经典 MP4」（ftyp | moov | mdat，无 moof）：
    // MediaRecorder 直接产出的是 fragmented MP4，且 mvhd/tkhd/mdhd 的时长字段不可靠，
    // 严格播放器（Windows 播放器 / QuickTime / 手机 / 剪辑软件）会打不开。
    // remux 会补全时长、轨道号、关键帧表、经典 ftyp 品牌并把 moov 前置；
    // 色彩标签保持编码器原生（不再改写，原因见文件头注释）；失败则回退原始文件
    const remuxThenSave = bytes => {
      if (MPGRemuxRef && typeof MPGRemuxRef.remuxToClassic === 'function') {
        const info = {};
        try {
          const out = MPGRemuxRef.remuxToClassic(bytes, info);
          if (recDiag) recDiag.rangeTag = info.rangeTag || '';
          console.info('[MGP-REC] remux ok', JSON.stringify(info));
          saveAndToast(new Blob([out], { type: 'video/mp4' }));
          return;
        } catch (e) {
          if (recDiag) recDiag.rangeTag = 'remux失败，保留原始文件';
          console.info('[MGP-REC] remux failed, keep raw mp4:', e && e.message);
        }
      }
      saveAndToast(rawBlob);
    };
    rawBlob.arrayBuffer().then(buf => {
      const bytes = new Uint8Array(buf);
      if (/^video\/mp4/.test(mimeType)) { remuxThenSave(bytes); return; }
      // 理论上不会发生（编码已固定 MP4）：拿到了别的容器就原样保存，并提示一下
      console.info('[MGP-REC] unexpected container: ' + mimeType);
      saveAndToast(rawBlob);
    }).catch(() => {
      saveAndToast(rawBlob);
    });
    recChunks = [];
  }
  function markIn() {
    if (recordingInternal || !video) return;
    recStopTime = null;
    // 新入点重置出点去重标记：否则在相同出点时刻二次打出点会被误判重复而漏记
    lastLogOutTime = null;
    // 打点时刻统一用 dispTime()（实际渲染帧的媒体时间，与时间码显示同源）：
    // video.currentTime 是媒体时钟，通常领先渲染帧 2-3 帧，直接使用会导致
    // 记录的时间码比画面上看到的多出几帧
    const t = dispTime();
    state.inPoint = t; state.outPoint = null;
    state.tcMode = 'in'; saveState();
    if (video.paused) video.play().catch(()=>{});
    mgpToast('入点 ( ' + recTC(t) + ' | 0s )');
  }
  function markOut() {
    if (recordingInternal || state.inPoint === null || !video) return;
    recStopTime = null;
    const outTime = dispTime();   // 与时间码显示同源，避免比画面多出几帧
    // 出点早于入点无意义（时长为 0 的垃圾记录），拒绝并保持入点状态
    if (outTime < state.inPoint) { mgpToast('出点早于入点，未记录'); return; }
    state.outPoint = outTime; state.tcMode = 'ot';
    // 不暂停、不改倍速：打出点只是记录一条片段，用户继续看片
    if (lastLogOutTime === null || Math.abs(outTime - lastLogOutTime) > 0.001) {
      pushUndo('打片段');
      insertSorted(logs.inOut, {
        inTime: state.inPoint, inTC: recTC(state.inPoint),
        outTime, outTC: recTC(outTime),
        dur: Math.max(0, outTime - state.inPoint),
        url: location.href,
        title: titleForLog()
      }, u => u.inTime != null ? u.inTime : 0);
      lastLogOutTime = outTime;
      if (!saveLogs()) return false;
    }
    const dur = state.outPoint - state.inPoint, sec = Math.round(dur*2)/2;
    // 不自动复制片段时长（避免覆盖用户剪贴板）
    saveState();
    mgpToast('出点 ( ' + fmtTC(state.outPoint) + ' | ' + sec + 's )', true);
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => { state.tcMode = 'live'; saveState(); }, 2000);
  }
  let toastEl = null;
  function mgpToast(msg, sticky) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'mgp-toast-ext';
      // 居中方式用 left/right:0 + margin:auto + width:fit-content：
      // 旧的 left:50% + translateX(-50%) 会让「自动宽度」的可分配空间只剩半屏，
      // 稍长的提示（批量进度等）提前折行、看起来显示不全
      toastEl.style.cssText = 'position:fixed;bottom:80px;left:0;right:0;margin:0 auto;width:fit-content;max-width:calc(100% - 32px);box-sizing:border-box;text-align:center;z-index:2147483647;padding:9px 20px;background:rgba(17,17,20,.9);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);color:#fff;border:1px solid rgba(255,255,255,.12);box-shadow:0 10px 28px rgba(0,0,0,.4);border-radius:999px;font-size:13px;font-weight:500;line-height:1.5;pointer-events:none;opacity:0;transition:opacity .25s;font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;';
      document.body.appendChild(toastEl);
    } else if (toastEl.parentElement) {
      // 重新挂到 body 末尾：标注窗口等后插入的 fixed 元素 z-index 与 toast 相同（2147483647）
      // 时，层叠顺序由 DOM 顺序决定——toast 必须始终位于最上层（标注弹窗之上）
      document.body.appendChild(toastEl);
    }
    clearTimeout(toastTimer);
    toastEl.textContent = msg; toastEl.style.opacity = '1';
    toastTimer = setTimeout(() => { toastEl.style.opacity = '0'; }, 5000);
  }
  function mgpHideToast() { if (toastEl) toastEl.style.opacity = '0'; }
  // 「暂不支持在线广告」独立提示：不与主 Toast 合并、也互不覆盖（独立元素，位置在主 Toast 上方）
  let adToastEl = null, adToastTimer = null;
  function mgpAdToast(msg) {
    try {
      if (!adToastEl || !adToastEl.isConnected) {
        adToastEl = document.createElement('div');
        adToastEl.id = 'mgp-toast-ad';
        adToastEl.style.cssText = 'position:fixed;bottom:132px;left:0;right:0;margin:0 auto;width:fit-content;max-width:calc(100% - 32px);' +
          'box-sizing:border-box;text-align:center;background:rgba(17,17,20,.94);color:#fff;padding:9px 16px;border-radius:999px;' +
          'font:500 12.5px/1.4 "Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;' +
          'border:1px solid rgba(255,95,0,.55);box-shadow:0 8px 28px rgba(0,0,0,.45);z-index:2147483646;pointer-events:none;' +
          'opacity:0;transition:opacity .18s;';
        document.body.appendChild(adToastEl);
      } else if (adToastEl.parentElement) {
        document.body.appendChild(adToastEl);
      }
      adToastEl.textContent = msg;
      adToastEl.style.opacity = '1';
      clearTimeout(adToastTimer);
      adToastTimer = setTimeout(() => { try { adToastEl.style.opacity = '0'; } catch (e) { } }, 2600);
    } catch (e) { }
  }
  function downloadBlob(blob, name) {
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = name; document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(u);
  }
  // ─── 网页全屏：视频铺满当前窗口（非浏览器全屏），ESC 退出 ──
  let webFsActive = false;
  let webFsSaved = null;
  let fsDragState = null;   // 进度条拖动状态：{ dragging: true }（普通拖动，不再有精细调整）
  let fsExitAnim = false;   // 退出微调动画中：暂停进度条 value 回写
  // 颜色查找表档位（Q 循环）：REC.709 → SLog3 → CLog3 → REC.709…
  // 声明放在这里是因为 exitWebFs() 会把它复位成 REC.709（函数体在初始化完成后才执行）
  const LUT_MODES = ['rec709', 'slog3', 'clog3'];
  const LUT_MODE_LABEL = { rec709: 'REC.709', slog3: 'SLog3', clog3: 'CLog3' };
  let lutMode = 'rec709';   // 当前档位（运行时不落盘：刷新页面回到 REC.709）
  let activeEndDrag = null; // 当前进度条退出处理（换集/重建时先注销旧监听，防泄漏）
  function enterWebFs() {
    setTimeout(() => { try { syncFsProgress(); } catch (e) { } }, 60);
    // 使用独立视频引用：视频控制关闭后控制栏被移除（video 变量置空），
    // 此时回退到页面当前视频元素，网页全屏仍可用
    const v = video || window.__mgp_video || document.querySelector('video');
    if (!v || !v.videoWidth) { mgpToast('无画面'); return false; }
    if (webFsActive) return true;
    webFsSaved = {
      v: v, vStyle: v.getAttribute('style') || '',
      w: wrapper, wStyle: wrapper ? wrapper.getAttribute('style') : '',
      // 控制栏原位置：网页全屏期间把它挪到 <body> 末尾。站点视频容器常自带层叠上下文，
      // 控制栏留在里面时，挂在 <body> 上的颜色查找表画布会把时间码 / 进度条 / 侧边按钮整块盖住
      wParent: wrapper ? wrapper.parentNode : null, wNext: wrapper ? wrapper.nextSibling : null,
      hidden: [],
      ads: []      // 悬浮广告：全屏时单独抬到视频之上，退出时原样放回
    };
    // 把广告元素抬到 <body> 下、按原屏幕位置固定、盖在视频之上（z-index 高于视频 2147483000，低于控制栏）
    const liftAd = el => {
      try {
        if (!webFsSaved || !el || !el.isConnected) return;
        if (el.dataset && el.dataset.mgpFsAd === '1') return;
        const cs = getComputedStyle(el);
        if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return;
        if (parseFloat(cs.opacity || '1') <= 0.01) return;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return;
        webFsSaved.ads.push({ el: el, style: el.getAttribute('style') || '', parent: el.parentNode, next: el.nextSibling });
        if (el.dataset) el.dataset.mgpFsAd = '1';
        el.style.setProperty('position', 'fixed', 'important');
        el.style.setProperty('left', r.left + 'px', 'important');
        el.style.setProperty('top', r.top + 'px', 'important');
        el.style.setProperty('width', r.width + 'px', 'important');
        el.style.setProperty('height', r.height + 'px', 'important');
        el.style.setProperty('margin', '0', 'important');
        el.style.setProperty('padding', '0', 'important');
        el.style.setProperty('border', '0', 'important');
        el.style.setProperty('box-sizing', 'border-box', 'important');
        el.style.setProperty('max-width', 'none', 'important');
        el.style.setProperty('max-height', 'none', 'important');
        el.style.setProperty('min-width', '0', 'important');
        el.style.setProperty('min-height', '0', 'important');
        el.style.setProperty('transform', 'none', 'important');
        el.style.setProperty('animation', 'none', 'important');
        el.style.setProperty('transition', 'none', 'important');
        el.style.setProperty('z-index', '2147483002', 'important');
        el.style.setProperty('display', 'block', 'important');
        el.style.setProperty('visibility', 'visible', 'important');
        el.style.setProperty('opacity', '1', 'important');
        el.style.setProperty('pointer-events', 'none', 'important');
        document.body.appendChild(el);
      } catch (e) { }
    };
    // 网页全屏不显示在线广告：先把广告位置按相对画面记下来（截图要用），再全部隐藏
    try { adFullscreenShots = captureAdShots(); } catch (e) { adFullscreenShots = null; }
    // 隐藏除视频与扩展控制栏外的所有页面元素：遍历整棵 DOM 树，
    // 含视频祖先链内的兄弟与任意嵌套层级的非视频元素（播放器 UI / 标题悬浮层 / 导航等）
    const hideTree = root => {
      if (!webFsSaved) return;   // 已退出全屏（observer 断开前的残留回调）
      const stack = [root];
      while (stack.length) {
        const el = stack.pop();
        if (!el || el.nodeType !== 1) continue;
        // 扩展控制栏、Toast 提示、标注截图窗口、颜色查找表画布不隐藏（全屏中这些要正常显示）
        if (el === v || el === wrapper || el.id === 'mgp-toast-ext' || el.id === 'mgp-ann-mask' ||
          (el.classList && el.classList.contains('mgp-lut-canvas')) ||
          (el.dataset && el.dataset.mgpFsAd === '1')) continue;
        if (el.contains(v)) { [...el.children].forEach(c => stack.push(c)); continue; }
        webFsSaved.hidden.push({ t: el, orig: el.style.display });
        el.style.display = 'none';
      }
    };
    hideTree(document.body);
    // 兜底：全屏期间动态插入的非视频元素（如播放器标题悬浮层）自动隐藏
    webFsSaved.observer = new MutationObserver(muts => {
      muts.forEach(m => (m.addedNodes || []).forEach(n => { if (n.nodeType === 1) hideTree(n); }));
    });
    webFsSaved.observer.observe(document.body, { childList: true, subtree: true });
    v.style.cssText =
      'position:fixed!important;top:0!important;left:0!important;right:0!important;bottom:0!important;' +
      'width:100vw!important;height:100vh!important;object-fit:contain!important;' +
      // z-index 2147483000：把 2147483001 留给颜色查找表的叠加画布（铺满整个网页窗口），
      // 控制栏 wrapper 仍是 2147483647（最上层）
      'background:#000!important;z-index:2147483000!important;margin:0!important;' +
      'max-width:none!important;max-height:none!important;';
    if (wrapper) {
      wrapper.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;';
      wrapper.classList.add('fs-on');
      try { document.body.appendChild(wrapper); } catch (e) { }
    }
    webFsActive = true;
    fsPlayState = null; fsLutLabel = null;
    document.addEventListener('mousemove', onFsMouseMove, true);
    document.addEventListener('mousemove', onFsHoverAnywhere, true);
    fsWake();
    moveTCDown();
    syncFsProgress();
    mgpToast('网页全屏（ESC 退出）', true);
    if (adFullscreenShots && adFullscreenShots.length) mgpAdToast('暂不支持在线广告');
    // 全屏里若正应用着颜色查找表：容器尺寸变了，重新按新窗口摆一遍画布（画布是 fixed 铺满窗口的）
    if (window.MPGLut && window.MPGLut.isOn()) { try { window.MPGLut.rebind(v); } catch (e) { } }
    return true;
  }
  // 用保存的元素引用还原（换集/移除后 video/wrapper 可能已不是原对象）
  function exitWebFs() {
    if (!webFsActive) return false;
    // 颜色查找表只在网页全屏里生效：退出全屏时一并关闭，档位回到 REC.709
    // （否则下次按 Q 会从一个「看不见的档位」往下走，第一次按好像没反应）
    const hadLut = !!(window.MPGLut && window.MPGLut.isOn());
    if (hadLut) { try { window.MPGLut.clear(); } catch (e) { } }
    lutMode = 'rec709';
    if (webFsSaved) {
      if (webFsSaved.v) webFsSaved.v.setAttribute('style', webFsSaved.vStyle);
      if (webFsSaved.w) {
        webFsSaved.w.setAttribute('style', webFsSaved.wStyle);
        webFsSaved.w.classList.remove('fs-on');
        // 放回原容器（原容器已不在页面上时保持现状，由换集重建逻辑接管）
        const par = webFsSaved.wParent;
        if (par && par.isConnected) {
          try {
            const nx = webFsSaved.wNext;
            par.insertBefore(webFsSaved.w, nx && nx.parentNode === par ? nx : null);
          } catch (e) { }
        }
      }
      (webFsSaved.hidden || []).forEach(h => { if (h.t) h.t.style.display = h.orig; });
      // 断开隐藏兜底 observer（防泄漏与退出后误隐藏）
      if (webFsSaved.observer) { try { webFsSaved.observer.disconnect(); } catch (e) { } }
    }
    webFsActive = false;
    webFsSaved = null;
    adFullscreenShots = null;
    sideHover = false;
    clearTimeout(fsIdleT); fsHover = false;
    if (wrapper) { const b = qs('#mgp-bar'); if (b && !recordingInternal) b.classList.remove('show-btns'); }
    document.removeEventListener('mousemove', onFsMouseMove, true);
    document.removeEventListener('mousemove', onFsHoverAnywhere, true);
    if (wrapper) wrapper.classList.remove('fs-idle');
    if (fsDragState) { clearTimeout(fsDragState.timer); fsDragState = null; }
    const tc = qs('#mgp-tc');
    if (tc) tc.style.transform = '';
    mgpToast(hadLut ? '已退出网页全屏 · LUT 已取消' : '已退出网页全屏', true);
    return false;
  }
  // 网页全屏悬浮进度条：按可回退/播放范围同步位置与已播放填充
  // 拖动中不回写 value（thumb 跟随鼠标，画面实时 seek）；长按拉长后保持 ±30s 范围
  // HH:MM:SS（不足一小时也补零）：网页全屏进度条两端的时长用它
  function fmtHMS(sec) {
    const t = Math.max(0, Math.floor(isFinite(sec) ? sec : 0));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), ss = t % 60;
    const pad = v => (v < 10 ? '0' : '') + v;
    return pad(h) + ':' + pad(m) + ':' + pad(ss);
  }
  function setFsTimes(curSec, totalSec) {
    const cur = qs('#mgp-fs-cur'), dur = qs('#mgp-fs-dur');
    if (cur) { const t = fmtHMS(curSec); if (cur.textContent !== t) cur.textContent = t; }
    if (dur) { const t = fmtHMS(totalSec); if (dur.textContent !== t) dur.textContent = t; }
  }
  function syncFsProgress() {
    const p = qs('#mgp-fs-progress');
    const trackEl = qs('#mgp-fs-track');
    if (!p || !trackEl || !video || !webFsActive) return;
    const setFill = pct => trackEl.style.setProperty('--fill', Math.max(0, Math.min(100, pct)) + '%');
    const r = seekableRange();
    if (!r || r.end <= r.start) return;
    const ct = Math.max(r.start, Math.min(r.end, video.currentTime));
    // 非拖动状态才回写范围与值（拖动中 value 由用户控制，保证实时同步；退出动画期间同样不回写）
    if (!fsDragState && !fsExitAnim) {
      if (p.min !== r.start) p.min = r.start;
      if (p.max !== r.end) p.max = r.end;
      if (Math.abs(p.value - ct) > 0.001) p.value = ct;
    }
    setFill(((ct - r.start) / (r.end - r.start)) * 100);
    syncFsControls();
    // 左：当前播放时间；右：总时长（优先 video.duration，拿不到时用可回退范围末端）
    const total = (video && isFinite(video.duration) && video.duration > 0) ? video.duration : r.end;
    setFsTimes(ct, total);
  }
  document.addEventListener('keydown', e => {
    if (annHost) return;   // 标注窗口打开期间：Esc 由标注窗口接管
    if (e.key === 'Escape' && webFsActive) exitWebFs();
  });
  // 批量截图 / 录制进行中：Esc 取消当前任务（捕获阶段拦截，优先于页面播放器自身
  // 的 Esc 处理与网页全屏退出，避免取消的同时又退出全屏）
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !batchRunning || annHost) return;
    if (e.preventDefault) e.preventDefault();
    if (e.stopPropagation) e.stopPropagation();
    cancelBatch();
  }, true);
  // 网页全屏期间：双击画面只"吃掉"事件——不退出网页全屏，也不让页面/播放器
  // 借双击切入其他全屏（浏览器全屏等）。
  // 仅 webFsActive 时拦截：不影响其他全屏模式下的双击行为；
  // 扩展自身 UI（时间码切换 / 标注窗口 / 侧边按钮 / 悬浮进度条）不拦截
  window.addEventListener('dblclick', e => {
    if (!webFsActive) return;
    const t = e.target;
    if (t && t.nodeType === 1 && t.closest) {
      if (t.closest('#mgp-bar') || t.closest('#mgp-ann-mask') || t.closest('.mgp-side-btn') || t.closest('#mgp-fs-wrap')) return;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return;
    }
    if (e.preventDefault) e.preventDefault();
    if (e.stopPropagation) e.stopPropagation();
    // 拦截吞掉双击：网页全屏保持，不触发任何退出/切换
  }, true);
  function remove() {
    // 录制中移除控制栏（关闭控制栏 / 换集重建）：必须停止录制，否则 R 键失效后将无法停止
    if (recordingInternal) stopRecording();
    // 注意：批量任务不随控制栏重建而取消——播放器换元素会触发 inject（重建控制栏），
    // 若在此取消整批，批量录制会「提前结束」；取消只由 Esc / 面板触发，重建后
    // 后续片段照常继续（inject 会更新 video 引用）
    videoEvents?.abort();
    frameGeneration++;
    bumpJumpToken();
    if (video) video.removeEventListener('ended', onVideoEnded);
    if (videoContainer) {
      videoContainer.removeEventListener('mousemove', onBarHover);
      videoContainer.removeEventListener('mouseleave', onBarMouseLeave);
    }
    stopLoop();
    if (webFsActive) exitWebFs();
    if (wrapper && wrapper.parentElement) wrapper.parentElement.removeChild(wrapper);
    wrapper = null; shadow = null; video = null; videoContainer = null;
  }
  // 插件启用期间（当前站点适用且「禁用弹幕」开启）屏蔽弹幕：注入 document 级样式，设置变化 / 换集时同步
  function syncDanmuBlock() {
    const s = window.__mgpSettings || {};
    const on = hostOk() && s.danmuBlock !== false;
    const st = document.getElementById('mpp-danmu-style');
    if (on && !st) {
      const el = document.createElement('style');
      el.id = 'mpp-danmu-style';
      el.textContent = DANMU_CSS;
      document.head.appendChild(el);
    } else if (!on && st) {
      st.remove();
    }
  }
  function syncBar() {
    loadLogs();
    syncDanmuBlock();
    const on = barActive();

    if (on && window.__mgp_video) {
      // 换集后旧容器可能被整体重建：wrapper 虽存在但已脱离 DOM（isConnected=false）时同样需要重建
      if (!wrapper || !wrapper.isConnected || video !== window.__mgp_video) inject(window.__mgp_video);
      // 颜色查找表：容器重建后把叠加画布重新挂到新容器上；万一已不在网页全屏（异常路径）则关掉
      if (window.MPGLut && window.MPGLut.isOn()) {
        if (!webFsActive) { try { window.MPGLut.clear(); } catch (e) { } }
        else { try { window.MPGLut.rebind(window.__mgp_video); } catch (e) { } }
      }
    } else if (!on && wrapper) remove();
    if (window.__mgp_video) applyHashSeek(window.__mgp_video);
  }
  function mark() {
    if (!video || recordingInternal) return;
    // 与时间码显示同源（dispTime），避免记录比画面多出几帧
    const t = dispTime();
    state.markTime = t;
    state.tcMode = 'mk'; saveState();
    pushUndo('打标记');
    insertSorted(logs.marks, { time: t, tc: recTC(t), url: location.href, title: titleForLog() }, m => m.time != null ? m.time : 0);
    if (!saveLogs()) return false;
    // 不自动复制时间码（避免覆盖用户剪贴板；需要时点击控制栏时间码或面板记录行复制）
    mgpToast('已标记 ( ' + fmtTC(t) + ' )', true);
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => { state.tcMode = 'live'; saveState(); }, 2000);
  }
  // ─── Speed helpers ──────────────────────────
  let curSpeed = 1;
  function setSpeed(s) { if (!video) return; curSpeed = Math.max(0.25, Math.min(16, s)); video.playbackRate = curSpeed; if (curSpeed !== 1) mgpToast(curSpeed + 'X'); }
  function speedUp() { if (!video) return; setSpeed(Math.min(16, curSpeed * 2)); if (video.paused) video.play().catch(()=>{}); }
  function speedDown() { if (!video) return; setSpeed(Math.max(0.25, curSpeed / 2)); if (video.paused) video.play().catch(()=>{}); }
  function resetSpeed() { curSpeed = 1; if (video) video.playbackRate = 1; }
  // 网络波动/播放器重建可能把 playbackRate 重置为 1，但状态仍应保持设定倍速：
  // 每帧校验实际倍速，偏离时按 curSpeed 重新应用，避免"标签显示 8X 实际却 1X"
  function enforceSpeed() { if (!video) return; if (curSpeed !== 1 && Math.abs(video.playbackRate - curSpeed) > 0.01) video.playbackRate = curSpeed; }
  // 跳转到记录时刻：统一走 jumpAligned（帧对齐 + 落点核对补偿），避免跳转后
  // 画面与记录时间码不符（站点播放器会把 seek 吸附到更早的位置）
  function jumpIn() { if (rtOn()) { mgpToast('直播模式：已停用按时间码跳转', true); return; } if (state.inPoint === null || !video) return; recStopTime = null; jumpAligned(state.inPoint); state.tcMode = 'in'; mgpToast('入点 ( ' + fmtTC(state.inPoint) + ' | 0s )'); clearTimeout(stateTimer); stateTimer = setTimeout(() => { state.tcMode = 'live'; saveState(); }, 2000); }
  function jumpOut() { if (rtOn()) { mgpToast('直播模式：已停用按时间码跳转', true); return; } if (state.outPoint === null || !video) return; recStopTime = null; jumpAligned(state.outPoint); const dur = state.outPoint - (state.inPoint||0); const sec = Math.round(dur*2)/2; state.tcMode = 'ot'; mgpToast('出点 ( ' + fmtTC(state.outPoint) + ' | ' + sec + 's )'); clearTimeout(stateTimer); stateTimer = setTimeout(() => { state.tcMode = 'live'; saveState(); }, 2000); }
  window.addEventListener('keydown', e => {
    if (annHost) return;   // 标注窗口打开期间：快捷键由标注窗口接管
    if (isTypingEvt(e)) return;
    // 任何用户按键都作废进行中的跳转校正（用户操作优先；捕获阶段的 stopPropagation 会挡住冒泡的 token 监听）
    try { bumpJumpToken(); } catch (err) { }
    // 撤销：Ctrl+Z / ⌘Z，或直接按 z（Shift+Z 不拦，留给其它组合）
    if ((e.key === 'z' || e.key === 'Z') && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      doUndo();
      return;
    }
    if (!hostOk()) return;
    if (!video) return;
    const sc = shortcutsCfg();
    const combo = eventCombo(e);
    // ① 可自定义的功能键（1-2 个）：捕获阶段先处理 → 与网页自带快捷键冲突时覆盖网页
    for (const act of SHORTCUT_ACTIONS) {
      if ((sc[act] || []).indexOf(combo) >= 0) {
        e.preventDefault();
        e.stopPropagation();
        try { e.stopImmediatePropagation(); } catch (err) { }
        runShortcutAction(act);
        return;
      }
    }
    // ② 逐帧 / 逐秒 / 减速加速：成对选择，默认仅 , . / PageUp PageDown / J L（方向键不绑定）
    const tryStep = (pairId, prevFn, nextFn) => {
      const p = STEP_PAIRS[pairId];
      if (!p) return false;
      if (combo === p.prev) { e.preventDefault(); prevFn(); return true; }
      if (combo === p.next) { e.preventDefault(); nextFn(); return true; }
      return false;
    };
    if (tryStep(sc.stepFrame, () => {
      video.currentTime = Math.max(getSeekableStart(), video.currentTime - 1 / FPS);
      mgpToast('前一帧 ( ' + fmtTC(dispTime()) + ' )');
    }, () => {
      video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 1 / FPS);
      mgpToast('后一帧 ( ' + fmtTC(dispTime()) + ' )');
    })) return;
    if (tryStep(sc.stepSecond, () => {
      video.currentTime = Math.max(getSeekableStart(), video.currentTime - 1);
      mgpToast('后退 1s ( ' + fmtTC(dispTime()) + ' )', true);
    }, () => {
      video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 1);
      mgpToast('前进 1s ( ' + fmtTC(dispTime()) + ' )', true);
    })) return;
    if (tryStep(sc.speed, () => { speedDown(); }, () => { speedUp(); })) return;
    // 放行带修饰键的组合：Ctrl/Cmd+S（保存网页）等浏览器快捷键不应被扩展占用（自定义键除外）
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); video.paused ? video.play().catch(()=>{}) : video.pause(); resetSpeed(); return; }
    if (!e.shiftKey && e.key === ' ') { e.preventDefault(); resetSpeed(); return; }
    // Shift combos（固定）
    if (e.shiftKey && (e.key === 'I' || e.key === 'i')) { e.preventDefault(); jumpIn(); return; }
    if (e.shiftKey && (e.key === 'O' || e.key === 'o')) { e.preventDefault(); jumpOut(); return; }
    if (e.shiftKey && (e.key === 'M' || e.key === 'm')) { e.preventDefault(); if (state.markTime !== null) { jumpAligned(state.markTime); state.tcMode = 'mk'; mgpToast('标记点 ( ' + fmtTC(state.markTime) + ' )', true); } else mgpToast('还没打过标记点', true); return; }
    if (e.shiftKey) return;
    switch (e.key) {
      case 'i': case 'I': if (!recordingInternal) { if (loggingActive()) { e.preventDefault(); markIn(); } else { e.preventDefault(); mgpToast('日志记录已关闭'); } } break;
      case 'o': case 'O': if (!recordingInternal && state.inPoint !== null) { if (loggingActive()) { e.preventDefault(); markOut(); } else { e.preventDefault(); mgpToast('日志记录已关闭'); } } break;
      case 'm': case 'M': if (!recordingInternal) { if (loggingActive()) { e.preventDefault(); mark(); } else { e.preventDefault(); mgpToast('日志记录已关闭'); } } break;
      // C：截图并复制到剪贴板（不下载，与标注窗口内 C 行为一致）——固定键，不随自定义配置变化
      case 'c': case 'C': e.preventDefault(); captureScreenshot(true); break;
    }
  }, true);
  // ─── 颜色查找表（Q 键：在 REC.709 / SLog3 / CLog3 之间循环）───────────
  // 不再有设置项：Q 每次往前切一档，顺序 REC.709 → SLog3 → CLog3 → REC.709…（档位状态见网页全屏一节）
  // REC.709 = 不套 LUT（原始 / 已调色画面）；另两档套相机官方 Look LUT。
  // 颜色查找表**只在网页全屏里生效**：切到 LUT 档时若不在全屏会自动进全屏；
  // Esc（或 P）退出全屏时一并关闭。数据（.cube）由隔离世界的桥取回后 postMessage 送来。
  let lutPending = null;        // 正在等待数据的 LUT id
  function lutOn() { return !!(window.MPGLut && window.MPGLut.isOn()); }
  function lutModeLabel() { return LUT_MODE_LABEL[lutMode] || lutMode; }
  // P：只切换网页全屏（不带颜色查找表效果）
  function toggleWebFsKey() {
    if (webFsActive) exitWebFs();
    else enterWebFs();
  }
  // 应用指定档位的 LUT（已缓存直接应用；否则去取 .cube）
  function applyLut(id) {
    if (!window.MPGLut) return false;
    const label = window.MPGLut.name(id) || id;
    if (window.MPGLut.apply(id, null, video)) { mgpToast('已应用LUT：' + label, true); return true; }
    const err = window.MPGLut.lastError();
    if (err === 'lut-parse') {
      lutPending = id;
      mgpToast('正在载入LUT：' + label + '…');
      try { window.postMessage({ __mgp: 'lut', name: id }, '*'); } catch (e) { }
      setTimeout(() => { if (lutPending === id) { lutPending = null; mgpToast('LUT 载入失败', true); } }, 15000);
      return false;
    }
    mgpToast(err === 'no-webgl2' ? '当前浏览器不支持 WebGL2，无法应用 LUT' : 'LUT 应用失败', true);
    return false;
  }
  // 切到某个档位：REC.709 → 关掉 LUT；LUT 档 → 确保在网页全屏后应用（不退出全屏）
  function setLutMode(mode) {
    if (LUT_MODES.indexOf(mode) < 0) mode = 'rec709';
    lutMode = mode;
    if (mode === 'rec709') {
      if (lutOn()) window.MPGLut.clear();
      mgpToast('已切换：REC.709（原始画面）', true);
      return true;
    }
    if (!webFsActive && !enterWebFs()) return false;
    return applyLut(mode);
  }
  // Q：按 REC.709 → SLog3 → CLog3 → REC.709 循环（不退出网页全屏；退出只按 Esc / P）
  function toggleLut() {
    if (!window.MPGLut) { mgpToast('颜色查找表不可用（脚本未加载）', true); return false; }
    if (!video || !video.videoWidth) { mgpToast('无画面', true); return false; }
    const i = LUT_MODES.indexOf(lutMode);
    return setLutMode(LUT_MODES[(i + 1) % LUT_MODES.length]);
  }
  window.addEventListener('message', e => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || d.__mgp !== 'lutData') return;
    if (lutPending && d.name === lutPending) lutPending = null;
    if (d.error || !d.text) { mgpToast('LUT 载入失败', true); return; }
    if (!window.MPGLut || !video) return;
    // 只有「正等这一档」或「当前档位就是它」时才需要动作（避免延迟数据把别的档位顶掉）
    if (d.name !== lutMode) return;
    if (window.MPGLut.isOn()) {   // 已开着：直接用新数据重画（重复按 Q 回到同一档时）
      window.MPGLut.apply(d.name, d.text, video);
      return;
    }
    // 颜色查找表只在网页全屏里生效：数据回来时若已经退出全屏，就不再应用
    if (!webFsActive) return;
    if (window.MPGLut.apply(d.name, d.text, video)) mgpToast('已应用LUT：' + (window.MPGLut.name(d.name) || d.name), true);
  });
  // 打开日志记录：浏览器侧边栏无法由插件主动打开，统一以独立窗口打开日志面板。
  // MAIN world 拿不到 chrome API，经桥转给后台（已有窗口时直接切到前台）
  function requestLogWindow() {
    try { window.postMessage({ __mgp: 'logWindow' }, '*'); } catch (e) { }
    try { mgpToast('正在打开日志记录…', true); } catch (e) { }
  }
  // ─── Shift+S 标注截图：截图 → 弹窗标注（主题色矩形 / 白边主题色文本）→ Enter 保存 / Esc 取消 ──
  const ANN_THEME = '#ff5f00';   // 标注主题色：与插件强调色一致（红框红字，白边不变）
  const ANN_SEL = '#ffd400';     // 选中标注的外框色（与主题色区分，避免和标注混在一起）
  let annHost = null;      // 标注窗口宿主（light DOM 遮罩，shadow 内承载 UI）
  let annOpening = false;  // 正在取图/校准（异步）：用来挡住这段时间里的重复触发
  let annSource = null;    // 截图原图 canvas（标注重绘底图，不被修改）
  let annCanvas = null;    // 标注画布（显示 + 标注绘制）
  let annCtx = null;
  let annScale = 1;        // 原始像素 → 显示像素（坐标换算）
  let annAnnots = [];      // [{type:'rect',x,y,w,h},{type:'text',x,y,text,fs}]
  let annDrag = null;      // 拖拽画框预览 {x0,y0,x1,y1}（原始坐标）
  let annDragged = false;  // 本次拖拽是否超过阈值（区分「画框」与「点击加文本」）
  let annTextInput = null; // 文本输入框（shadow 内）
  let annPendingText = null; // 待确认文本标注位置 {x,y,fs}
  // 标注工具：颜色（画笔 / 框 / 文字共用）、当前工具、笔宽档位、正在画的笔画
  const ANN_COLORS = [
    { c: '#ff5f00', n: '主题橙' }, { c: '#e74c3c', n: '红' }, { c: '#f5c518', n: '黄' },
    { c: '#2ecc71', n: '绿' }, { c: '#3498db', n: '蓝' }, { c: '#ffffff', n: '白' }
  ];
  let annColor = '#ff5f00';      // 当前颜色（新标注用；已画的保持自己的颜色）
  let annTool = 'rect';          // 'rect'（矩形）| 'ellipse'（椭圆）| 'pen'（画笔）—— 三选一，都受粗细控制
  let annBrushIdx = 1;           // 粗细档位：0 细 / 1 中 / 2 粗（默认中）
  let annFontIdx = 1;            // 字号档位：0 小 / 1 中 / 2 大（默认中）
  let annStroke = null;          // 正在画的笔画 {color, w, pts:[{x,y}]}
  let annFitHandler = null;      // 窗口 resize 时重新适配标注窗口
  let annSel = -1;               // 当前选中的标注下标（-1 = 未选中）
  let annMove = null;            // 拖动移动中的标注：{ idx, from, orig, moved }
  let annEditingIdx = -1;        // 正在改文字内容的标注下标（-1 = 新建文字）
  let annWasPlaying = false;     // 打开标注窗口前视频是否在播（关闭时恢复）
  let annFileName = '';
  let annShowTC = false;   // 是否在截图右上角嵌入当前画面时间码（设置记忆，默认关）
  let annShowAds = true;   // 标注截图里是否带在线广告（界面开关，默认开；检测到广告才显示）
  let annHasAds = false;   // 打开标注窗口时是否检测到在线广告
  let annResize = null;    // 调整大小中：{ idx, handle, from, orig, bbox, moved }
  // 光标随操作 / 悬停自动切换：空白=十字画框；未选中标注=pointer(选择)；已选中标注=move(移动)；
  // 选中标注的 8 个手柄=按方向拉伸(resize)；拖动中=grabbing；文字输入=text
  let annHover = null;     // 最近一次悬停在画布上的位置（原始像素坐标）
  const ANN_HANDLE_CURSOR = {
    nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
    n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize'
  };
  function annCursorAt(p) {
    if (annPendingText) return 'text';
    if (annResize) return ANN_HANDLE_CURSOR[annResize.handle] || 'default';
    if (annMove) return annMove.moved ? 'grabbing' : 'move';
    if (annStroke || annDrag) return 'crosshair';
    if (!p) return 'crosshair';
    const h = annHandleAt(p);
    if (h) return ANN_HANDLE_CURSOR[h] || 'default';
    const hit = annHitTest(p);
    if (hit >= 0) return hit === annSel ? 'move' : 'pointer';
    return 'crosshair';
  }
  function annUpdateCursor(p) {
    if (p) annHover = p;
    if (!annCanvas) return;
    annCanvas.style.cursor = annCursorAt(p || annHover);
  }
  let annTC = '';          // 嵌入的时间码文本（进入标注时捕获，HH:MM:SS:FF）
  let lastCaptureTC = '';  // 最近一次截图解析出的时间码（诊断用）
  let annShotSec = 0;      // 标注截图对应的视频时间（校准后更新）
  let annWinKey = null;
  // 标注窗口打开期间的全局键盘接管（capture 阶段，优先于主快捷键与网页全屏 Esc）
  annWinKey = e => {
    if (!annHost) return;
    const sr = annHost && annHost.shadowRoot;
    // 焦点在文本输入框：由输入框自身处理（Enter 确认文本 / Esc 取消输入 / C、Z 为普通字符输入）
    if (sr && sr.activeElement === annTextInput) return;
    const k = e.key && e.key.toLowerCase();
    // Z（或 Ctrl+Z / Cmd+Z）：撤销上一条标注——不按 Ctrl 也可触发
    if (k === 'z') {
      e.preventDefault();
      e.stopPropagation();
      if (annAnnots.length) {
        annAnnots.pop();
        if (annSel >= annAnnots.length) annSel = -1;
        annRedraw();
        try { mgpToast('已撤销标注', true); } catch (err) { }
      }
      return;
    }
    // Backspace / Delete：有选中就删选中，没选中就等同 Z（撤销最后一条）
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      e.stopPropagation();
      if (annSel >= 0 && annAnnots[annSel]) {
        annAnnots.splice(annSel, 1);
        annSel = -1;
        annRedraw();
        try { mgpToast('已删除选中的标注', true); } catch (err) { }
      } else if (annAnnots.length) {
        annAnnots.pop();
        annSel = -1;
        annRedraw();
        try { mgpToast('已撤销标注', true); } catch (err) { }
      }
      return;
    }
    // 空格：标注窗口里不放行（否则会触发站点播放器的播放/暂停）
    if (e.key === ' ' || e.code === 'Space' || e.key === 'Spacebar') {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // B：在「矩形 → 椭圆 → 画笔」之间循环
    if (k === 'b') {
      e.preventDefault();
      e.stopPropagation();
      const next = annTool === 'rect' ? '#ann-ellipse' : (annTool === 'ellipse' ? '#ann-pen' : '#ann-rect');
      const btn = sr.querySelector(next);
      if (btn) btn.click();
      return;
    }
    // C（或 Ctrl+C / Cmd+C）：复制带标注的截图到剪贴板——不按 Ctrl 也可触发
    if (k === 'c') {
      e.preventDefault();
      e.stopPropagation();
      annCopyToClipboard().then(ok => {
        try { mgpToast(ok ? '已复制截图' : '复制失败，请检查浏览器剪贴板权限', true); } catch (err) { }
      });
      return;
    }
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Enter') { annClose(true); return; }
    // Esc：先取消选中，再退一步（取消输入），最后才关窗口
    if (annSel >= 0) { annSel = -1; annRedraw(); return; }
    annClose(false);
  };
  document.addEventListener('keydown', annWinKey, true);
  // 复制指定 PNG blob 到剪贴板（供 Ctrl+C 与保存时复用）
  function annCopyBlob(b) {
    return new Promise(resolve => {
      if (!b || typeof ClipboardItem === 'undefined') { resolve(false); return; }
      try {
        navigator.clipboard.write([new ClipboardItem({ 'image/png': b })])
          .then(() => resolve(true))
          .catch(() => resolve(false));
      } catch (e) { resolve(false); }
    });
  }
  // 复制带标注的截图到剪贴板（PNG）
  function annCopyToClipboard() {
    return new Promise(resolve => {
      if (!annCanvas || !annSource) { resolve(false); return; }
      try {
        annCanvas.toBlob(b => annCopyBlob(b).then(resolve), 'image/png');
      } catch (e) { resolve(false); }
    });
  }
  function annPos(e) {
    const r = annCanvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(annCanvas.width, (e.clientX - r.left) / annScale)),
      y: Math.max(0, Math.min(annCanvas.height, (e.clientY - r.top) / annScale))
    };
  }
  // 重绘：底图 + 已确认标注 + 拖拽预览框 + 可选时间码
  function annRedraw() {
    if (!annCtx || !annSource) return;
    const ctx = annCtx, c = annCanvas;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(annSource, 0, 0);
    // 在线广告：放在底图之上、标注之下；标注窗口里可用「在线广告」开关临时关掉
    if (annHasAds && annShowAds) {
      try {
        drawAdOverlays(ctx, c.width, c.height, true, () => {
          if (annHost) { try { annRedraw(); } catch (e) { } }
        });
      } catch (e) { }
    }
    const lw = Math.max(3, Math.round(c.width / 300));   // 矩形线宽随分辨率
    for (const a of annAnnots) {
      if (a.type === 'rect') {
        // 白边包裹彩色框：先画白色粗边框，再叠标注色
        const rc = a.color || ANN_THEME;
        const sw = a.sw || lw;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = sw + Math.max(2, Math.round(sw * 0.6));
        ctx.strokeRect(a.x, a.y, a.w, a.h);
        ctx.strokeStyle = rc;
        ctx.lineWidth = sw;
        ctx.strokeRect(a.x, a.y, a.w, a.h);
      } else if (a.type === 'text') {
        // 折行 + 贴边收进画面（与输入框预览、保存结果完全一致）
        annDrawText(a.text, a.x, a.y, a.fs, null, a.color);
      } else if (a.type === 'ellipse') {
        const ec = a.color || ANN_THEME;
        const esw = a.sw || lw;
        const cx = a.x + a.w / 2, cy = a.y + a.h / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(1, a.w / 2), Math.max(1, a.h / 2), 0, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = esw + Math.max(2, Math.round(esw * 0.6));
        ctx.stroke();
        ctx.lineWidth = esw;
        ctx.strokeStyle = ec;
        ctx.stroke();
      } else if (a.type === 'stroke') {
        annStrokePath(a.pts, a.color, a.w, 1);
      }
    }
    // 选中的标注：虚线外框 + 四角方块（点击选中后才显示）
    if (annSel >= 0 && annAnnots[annSel]) annDrawSel(annAnnots[annSel]);
    // 正在画的笔画：实时显示（白边 + 标注色，与最终一致）
    if (annStroke && annStroke.pts.length > 1) {
      annStrokePath(annStroke.pts, annStroke.color, annStroke.w, 1);
    }
    // 正在输入的文本：画布上实时预览（所见即所得，位置已按边界收好）
    if (annPendingText && annPendingText.txt) {
      annDrawText(annPendingText.txt, annPendingText.x, annPendingText.y, annPendingText.fs, 0.92, annColor);
    }
    if (annDrag) {
      const x = Math.min(annDrag.x0, annDrag.x1), y = Math.min(annDrag.y0, annDrag.y1);
      const w = Math.abs(annDrag.x1 - annDrag.x0), h = Math.abs(annDrag.y1 - annDrag.y0);
      // 预览：按当前工具画形状（矩形 / 椭圆），白边虚线 + 标注色虚线，粗细跟随档位
      const pw = annBrushWidth();
      const shape = () => {
        ctx.beginPath();
        if (annTool === 'ellipse') {
          ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
        } else {
          ctx.rect(x, y, w, h);
        }
        ctx.stroke();
      };
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = pw + Math.max(2, Math.round(pw * 0.6));
      ctx.setLineDash([8, 6]);
      shape();
      ctx.setLineDash([]);
      ctx.strokeStyle = annColor || ANN_THEME;
      ctx.lineWidth = pw;
      ctx.setLineDash([8, 6]);
      shape();
      ctx.setLineDash([]);
    }
    // 嵌入时间码（开关开启时）：右上角，白边主题色粗体，与文本标注同风格、同字号
    if (annShowTC && annTC) {
      const tcFs = annTextFontSize();
      ctx.font = 'bold ' + tcFs + 'px "JetBrains Mono","Cascadia Code","Consolas",monospace';
      ctx.lineWidth = Math.max(3, Math.round(tcFs / 6));
      const tw = ctx.measureText(annTC).width;
      const tx = c.width - 16 - tw, ty = 16 + tcFs;
      ctx.strokeStyle = '#ffffff';
      ctx.strokeText(annTC, tx, ty);
      ctx.fillStyle = ANN_THEME;
      ctx.fillText(annTC, tx, ty);
    }
  }
  // 标注文字字号（按截图原始尺寸换算）：跟着画面宽度走，与右上角嵌入时间码**同字号**
  // （1080p 64px、720p 43px、下限 40px）。用户反馈偏小，已两次上调：
  // width/50 → width/38 → width/30，现在与时间码一致。
  // 输入框预览字号按 annScale 同比例换算，所以框里框外一致
  // 笔画宽度：按截图原始宽度换算（细 / 中 / 粗），保证不同分辨率下视觉一致。
  // 整体比上一版细一档：细 0.5×、中 1×、粗 2×（1280 宽 → 2 / 4 / 8 px），默认中
  function annBrushWidth() {
    const w = (annSource && annSource.width) || 1280;
    const base = Math.max(3, Math.round(w / 300));
    const k = [0.5, 1, 2][annBrushIdx] != null ? [0.5, 1, 2][annBrushIdx] : 1;
    return Math.max(2, Math.round(base * k));
  }
  function annTextFontSize() {
    const w = (annSource && annSource.width) || 1280;
    const base = Math.max(40, Math.round(w / 30));
    const k = [0.78, 1, 1.3][annFontIdx] != null ? [0.78, 1, 1.3][annFontIdx] : 1;
    return Math.max(24, Math.round(base * k));
  }
  // 文本排版：按画面宽度折行，并把整段压在画面内 —— 贴着边缘点击加字时，
  // 文本和输入框都不会画到画面外（这是之前「文本框超出画面」的根因）
  function annLayoutText(text, px, py, fs) {
    const c = annCanvas, ctx = annCtx;
    const W = c ? c.width : 0, H = c ? c.height : 0;
    const lh = Math.max(12, fs * 1.25);
    if (!ctx || !W || !H || !text) return { lines: [], x: px, y: py, lh: lh };
    ctx.save();
    ctx.font = 'bold ' + fs + 'px "PingFang SC","Microsoft YaHei",sans-serif';
    const maxW = Math.max(fs * 2, W - 12);
    const lines = [];
    let cur = '';
    for (const ch of String(text)) {
      const next = cur + ch;
      if (cur && ctx.measureText(next).width > maxW) { lines.push(cur); cur = ch; }
      else cur = next;
    }
    if (cur) lines.push(cur);
    let widest = 0;
    lines.forEach(l => { widest = Math.max(widest, ctx.measureText(l).width); });
    ctx.restore();
    // 水平：靠右点击时整段左移（右端不出画面）；垂直：多行往下放不下就整体上移
    const x = Math.max(2, Math.min(px, Math.max(2, W - widest - 2)));
    let y = Math.max(fs, Math.min(py, H - 2));
    const need = (lines.length - 1) * lh;
    if (y + need > H - 2) y = Math.max(fs, H - 2 - need);
    return { lines: lines, x: x, y: y, lh: lh, widest: widest };
  }
  // 在画布上画一段文本（白边 + 主题色，与最终保存的样式一致）
  function annDrawText(text, px, py, fs, alpha, color) {
    if (!annCtx || !text) return;
    const L = annLayoutText(text, px, py, fs);
    if (!L.lines.length) return;
    const ctx = annCtx;
    ctx.save();
    if (alpha != null) ctx.globalAlpha = alpha;
    ctx.font = 'bold ' + fs + 'px "PingFang SC","Microsoft YaHei",sans-serif';
    const lw = Math.max(3, Math.round(fs / 6));
    ctx.textBaseline = 'alphabetic';
    L.lines.forEach((line, i) => {
      const ly = L.y + i * L.lh;
      ctx.lineWidth = lw;
      ctx.strokeStyle = '#ffffff';
      ctx.strokeText(line, L.x, ly);
      ctx.fillStyle = color || ANN_THEME;
      ctx.fillText(line, L.x, ly);
    });
    ctx.restore();
  }
  // 拖动移动：克隆一份原始几何，按指针位移整体平移（文字 / 框 / 笔画都适用）
  function annClone(a) { return JSON.parse(JSON.stringify(a)); }
  function annShiftTo(a, orig, dx, dy) {
    if (!a || !orig) return;
    if (a.type === 'stroke') {
      a.pts = (orig.pts || []).map(pt => ({ x: pt.x + dx, y: pt.y + dy }));
      return;
    }
    a.x = orig.x + dx;
    a.y = orig.y + dy;
  }
  // 标注的包围盒（图像坐标）：用于命中测试与选中框
  function annBounds(a) {
    if (!a) return null;
    if (a.type === 'rect' || a.type === 'ellipse') return { x: a.x, y: a.y, w: a.w, h: a.h };
    if (a.type === 'text') {
      const L = annLayoutText(a.text, a.x, a.y, a.fs);
      const lines = (L && L.lines) ? L.lines : [];
      const widest = (L && L.widest) || Math.max(1, a.fs);
      return { x: L ? L.x : a.x, y: (L ? L.y : a.y) - a.fs, w: widest, h: Math.max(1, lines.length || 1) * (L ? L.lh : a.fs * 1.25) };
    }
    if (a.type === 'stroke' && a.pts && a.pts.length) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      a.pts.forEach(pt => {
        if (pt.x < x0) x0 = pt.x; if (pt.x > x1) x1 = pt.x;
        if (pt.y < y0) y0 = pt.y; if (pt.y > y1) y1 = pt.y;
      });
      const pad = Math.max(3, (a.w || 4) / 2);
      return { x: x0 - pad, y: y0 - pad, w: (x1 - x0) + pad * 2, h: (y1 - y0) + pad * 2 };
    }
    return null;
  }
  // 点到线段的距离（笔画命中测试用）
  function distToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  // 命中测试：后画的优先；矩形/椭圆按「边框附近」判定（点到边线距离），
  // 文字按包围盒，笔画按折线距离 —— 这样在已有框内部仍能继续画新框
  function annHitTest(pt) {
    const slop = Math.max(8, Math.round(((annSource && annSource.width) || 1280) / 200));
    for (let i = annAnnots.length - 1; i >= 0; i--) {
      const a = annAnnots[i], b = annBounds(a);
      if (!b) continue;
      if (a.type === 'rect') {
        const near = (x, y) => (x > b.x - slop && x < b.x + b.w + slop && y > b.y - slop && y < b.y + b.h + slop)
          && !(x > b.x + slop && x < b.x + b.w - slop && y > b.y + slop && y < b.y + b.h - slop);
        if (near(pt.x, pt.y)) return i;
      } else if (a.type === 'ellipse') {
        const rx = Math.max(1, b.w / 2), ry = Math.max(1, b.h / 2);
        const nx = (pt.x - (b.x + rx)) / rx, ny = (pt.y - (b.y + ry)) / ry;
        const d = Math.hypot(nx, ny);
        const band = slop / Math.max(rx, ry);
        if (Math.abs(d - 1) <= Math.max(band, 0.06)) return i;
      } else if (a.type === 'text') {
        if (pt.x >= b.x - slop && pt.x <= b.x + b.w + slop && pt.y >= b.y - slop && pt.y <= b.y + b.h + slop) return i;
      } else if (a.type === 'stroke') {
        const tol = Math.max(6, (a.w || 4) * 0.8);
        for (let k = 1; k < a.pts.length; k++) {
          if (distToSeg(pt.x, pt.y, a.pts[k - 1].x, a.pts[k - 1].y, a.pts[k].x, a.pts[k].y) <= tol) return i;
        }
      }
    }
    return -1;
  }
  // 选中标注的外框（虚线 + 四角小方块）
  function annDrawSel(a) {
    const b = annBounds(a);
    if (!b || !annCtx) return;
    const ctx = annCtx;
    const pad = Math.max(4, Math.round(((annSource && annSource.width) || 1280) / 220));
    const x = b.x - pad, y = b.y - pad, w = b.w + pad * 2, h = b.h + pad * 2;
    const lw = Math.max(2, Math.round(((annSource && annSource.width) || 1280) / 640));
    ctx.save();
    ctx.setLineDash([Math.max(6, lw * 4), Math.max(4, lw * 3)]);
    ctx.lineWidth = lw;
    ctx.strokeStyle = '#ffffff';
    ctx.strokeRect(x, y, w, h);
    ctx.strokeStyle = ANN_SEL;
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    // 8 个手柄（四角 + 四边中点）：拖动可调整大小
    const s2 = Math.max(6, lw * 3.2);
    ctx.fillStyle = ANN_SEL;
    annHandlePoints(b.x, b.y, b.w, b.h).forEach(hp => {
      ctx.fillRect(hp.x - s2 / 2, hp.y - s2 / 2, s2, s2);
    });
    ctx.fillStyle = '#ffffff';
    annHandlePoints(b.x, b.y, b.w, b.h).forEach(hp => {
      ctx.fillRect(hp.x - s2 / 4, hp.y - s2 / 4, s2 / 2, s2 / 2);
    });
    ctx.restore();
  }
  // 选中框 8 个手柄位置（图像坐标）：nw n ne e se s sw w
  function annHandlePoints(x, y, w, h) {
    return [
      { k: 'nw', x: x, y: y }, { k: 'n', x: x + w / 2, y: y }, { k: 'ne', x: x + w, y: y },
      { k: 'e', x: x + w, y: y + h / 2 }, { k: 'se', x: x + w, y: y + h },
      { k: 's', x: x + w / 2, y: y + h }, { k: 'sw', x: x, y: y + h }, { k: 'w', x: x, y: y + h / 2 }
    ];
  }
  // 指针是否落在当前选中标注的手柄上（返回手柄名，没有则 null）
  function annHandleAt(p) {
    if (annSel < 0 || !annAnnots[annSel]) return null;
    const b = annBounds(annAnnots[annSel]);
    if (!b) return null;
    const slop = Math.max(7, Math.round(((annSource && annSource.width) || 1280) / 220));
    let best = null, bestD = slop;
    annHandlePoints(b.x, b.y, b.w, b.h).forEach(hp => {
      const d = Math.hypot(p.x - hp.x, p.y - hp.y);
      if (d <= bestD) { bestD = d; best = hp.k; }
    });
    return best;
  }
  // 应用缩放：按手柄方向调整包围盒，再写回标注几何
  function annApplyResize(rs, p) {
    const a = annAnnots[rs.idx];
    if (!a) return;
    const W = (annCanvas && annCanvas.width) || 99999, H = (annCanvas && annCanvas.height) || 99999;
    const MIN = Math.max(12, Math.round(W / 80));
    const b = rs.bbox;
    let dx = p.x - rs.from.x, dy = p.y - rs.from.y;
    let nx = b.x, ny = b.y, nw = b.w, nh = b.h;
    const right = b.x + b.w, bottom = b.y + b.h;
    if (rs.handle.indexOf('w') >= 0) { nx = Math.min(Math.max(0, b.x + dx), right - MIN); nw = right - nx; }
    if (rs.handle.indexOf('e') >= 0) { nw = Math.max(MIN, Math.min(W - b.x, b.w + dx)); }
    if (rs.handle.indexOf('n') >= 0) { ny = Math.min(Math.max(0, b.y + dy), bottom - MIN); nh = bottom - ny; }
    if (rs.handle.indexOf('s') >= 0) { nh = Math.max(MIN, Math.min(H - b.y, b.h + dy)); }
    if (nw < MIN) nw = MIN;
    if (nh < MIN) nh = MIN;
    if (a.type === 'rect' || a.type === 'ellipse') {
      a.x = nx; a.y = ny; a.w = nw; a.h = nh;
      return;
    }
    if (a.type === 'stroke') {
      const sx = nw / Math.max(1, b.w), sy = nh / Math.max(1, b.h);
      a.pts = (rs.orig.pts || []).map(pt => ({
        x: nx + (pt.x - b.x) * sx,
        y: ny + (pt.y - b.y) * sy
      }));
      return;
    }
    if (a.type === 'text') {
      // 文字按高度比例缩放字号（等比），再把包围盒左上角对齐到新的位置
      const s = Math.max(0.25, Math.min(5, nh / Math.max(1, b.h)));
      a.fs = Math.max(8, Math.round(rs.orig.fs * s));
      const nb = annBounds(a);
      if (nb) {
        a.x += nx - nb.x;
        a.y += ny - nb.y;
      }
    }
  }
  // 画一条笔画：圆头圆角 + 白色描边打底（亮/暗画面上都看得清）
  function annStrokePath(pts, color, w, alpha) {
    if (!annCtx || !pts || pts.length < 2) return;
    const ctx = annCtx;
    ctx.save();
    if (alpha != null) ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const path = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    };
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = w + Math.max(2, Math.round(w * 0.6));
    path();
    ctx.strokeStyle = color || annColor || ANN_THEME;
    ctx.lineWidth = w;
    path();
    ctx.restore();
  }
  // 文本输入框摆放：贴着落点，但始终收在画面内（右侧/底部放不下就翻到另一侧）
  function annPlaceTextInput(px, py) {
    const inp = annTextInput, c = annCanvas;
    if (!inp || !c) return;
    const baseL = c.offsetLeft, baseT = c.offsetTop;
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    inp.hidden = false;
    const maxW = Math.max(140, W - 8);
    inp.style.maxWidth = maxW + 'px';
    const bw = Math.min(inp.offsetWidth || 160, maxW);
    const bh = inp.offsetHeight || 30;
    const gap = 6;
    let left = px * annScale + gap;
    let top = py * annScale + gap;
    if (left + bw > W - 2) left = px * annScale - bw - gap;      // 右侧放不下 → 翻到落点左侧
    if (left < 2) left = W - bw - 2;                            // 左侧也放不下 → 贴右边
    if (top + bh > H - 2) top = py * annScale - bh - gap;        // 底部放不下 → 翻到落点上方
    if (top < 2) top = H - bh - 2;
    inp.style.left = Math.round(baseL + Math.max(2, Math.min(left, W - bw - 2))) + 'px';
    inp.style.top = Math.round(baseT + Math.max(2, Math.min(top, H - bh - 2))) + 'px';
  }
  // 让标注窗口整窗适配视口：按「视口 − 头部 − 工具条 − 内边距」算缩放，
  // 再按实测反复收紧，直到画布 + 头部 + 工具条都在一屏内（不出现任何滚动条）。
  // 工具条会因宽度换行、字体加载也会改变高度，所以用「改一次 → 量一次」的循环收敛。
  function annFitToViewport() {
    if (!annCanvas || !annSource) return;
    const win = annCanvas.closest('.ann-win');
    if (!win) return;
    const head = win.querySelector('.ann-head');
    const foot = win.querySelector('.ann-foot');
    const body = win.querySelector('.ann-body');
    const bcs = body ? getComputedStyle(body) : null;
    const padH = bcs ? (parseFloat(bcs.paddingLeft) || 0) + (parseFloat(bcs.paddingRight) || 0) : 24;
    const padV = bcs ? (parseFloat(bcs.paddingTop) || 0) + (parseFloat(bcs.paddingBottom) || 0) : 24;
    const vw = window.innerWidth, vh = window.innerHeight;
    // 两侧各留 2% 余量，避免贴边时被系统滚动条/圆角吃掉
    const boxW = Math.min(vw * 0.96, vw - 16);
    const boxH = vh * 0.96;
    const cw = annCanvas.width, ch = annCanvas.height;
    if (!cw || !ch) return;
    const chrome = () => (head ? head.offsetHeight : 0) + (foot ? foot.offsetHeight : 0) + padV + 2;
    let scale = Math.min((boxW - padH - 2) / cw, (boxH - chrome()) / ch);
    scale = Math.max(0.06, Math.min(scale, 2));
    for (let i = 0; i < 8; i++) {
      annScale = scale;
      annCanvas.style.width = Math.max(1, Math.round(cw * scale)) + 'px';
      annCanvas.style.height = Math.max(1, Math.round(ch * scale)) + 'px';
      // 读取布局（强制回流）后按实测判断是否还超
      const needH = chrome() + annCanvas.offsetHeight;
      const needW = padH + annCanvas.offsetWidth + 2;
      const fitsH = needH <= boxH + 0.5;
      const fitsW = needW <= boxW + 0.5;
      const bodyFits = body ? (body.scrollHeight <= body.clientHeight + 1 && body.scrollWidth <= body.clientWidth + 1) : true;
      if (fitsH && fitsW && bodyFits) return;
      scale *= 0.94;                      // 收一档再来
      if (scale < 0.06) break;
    }
  }
  // 确认文本标注：绘制到截图并关闭输入框
  function annCommitText() {
    if (!annPendingText || !annTextInput) return;
    const t = annTextInput.value.trim();
    const p = annPendingText;
    annPendingText = null;
    annTextInput.hidden = true;
    try { annUpdateCursor(); } catch (e) { }
    if (annEditingIdx >= 0 && annAnnots[annEditingIdx]) {
      // 改已有文字：只换内容，位置 / 字号 / 颜色保持
      const a = annAnnots[annEditingIdx];
      if (t) { a.text = t; }
      else { annAnnots.splice(annEditingIdx, 1); annSel = -1; }
      annEditingIdx = -1;
      annRedraw();
      return;
    }
    if (t) annAnnots.push({ type: 'text', x: p.x, y: p.y, text: t, fs: p.fs, color: p.color || annColor });
    annRedraw();
  }
  function annCancelText() {
    annPendingText = null;
    annEditingIdx = -1;
    if (annTextInput) annTextInput.hidden = true;
    try { annUpdateCursor(); } catch (e) { }
    annRedraw();
  }
  // 开始编辑一段新文本（点击空白处触发）
  function annStartText(p, editIdx) {
    const inp = annTextInput;
    if (!inp || !annCanvas) return;
    const cur = (editIdx != null && editIdx >= 0) ? annAnnots[editIdx] : null;
    annEditingIdx = cur ? editIdx : -1;
    annPendingText = cur
      ? { x: cur.x, y: cur.y, fs: cur.fs, txt: cur.text || '', color: cur.color || annColor }
      : { x: p.x, y: p.y, fs: annTextFontSize(), txt: '', color: annColor };
    inp.value = cur ? (cur.text || '') : '';
    inp.style.fontSize = Math.max(13, Math.round(annPendingText.fs * annScale * 0.62)) + 'px';
    annPlaceTextInput(annPendingText.x, annPendingText.y);
    inp.hidden = false;
    annCanvas.style.cursor = 'text';
    inp.focus();
    try { inp.select(); } catch (e) { }
    annRedraw();
  }
  // 保存（仅下载带标注的 PNG，不自动复制）或取消（关闭窗口）
  // 需要复制时在窗口内按 C / Ctrl+C（手动复制入口保留）
  function annClose(save) {
    if (save && annCanvas && annSource) {
      // 捕获文件名到局部变量：toBlob 异步回调执行时 annFileName 已被下方清理
      // 置空——直接引用会得到空字符串，a.download='' 被浏览器忽略，下载回退为
      // blob URL 的 UUID 文件名（如 0a891ae9-...）
      const fname = annFileName;
      try {
        annCanvas.toBlob(b => {
          if (!b) { mgpToast('保存失败', true); return; }
          downloadBlob(b, fname);
          try { mgpToast('标注截图已保存', true); } catch (err) { }
        }, 'image/png');
      } catch (e) { mgpToast('保存失败: 内容保护', true); }
    }
    if (annHost && annHost.parentElement) annHost.parentElement.removeChild(annHost);
    annHost = null; annSource = null; annCanvas = null; annCtx = null;
    annAnnots = []; annDrag = null; annPendingText = null; annTextInput = null; annFileName = '';
    annSel = -1;
    // 关闭标注窗口：恢复打开前的播放状态（此时 annHost 已置空，不会被暂停守卫拦下）
    if (annWasPlaying && video) {
      try { video.play().catch(() => { }); } catch (e) { }
    }
    annWasPlaying = false;
    if (annFitHandler) { window.removeEventListener('resize', annFitHandler); annFitHandler = null; }
    try { delete window.__mgpAnnDebug; } catch (e) { window.__mgpAnnDebug = null; }
  }
  function openAnnotate() {
    if (!video || !video.videoWidth) { mgpToast('无画面'); return; }
    if (annHost) { mgpToast('标注窗口已打开'); return; }
    // 取图 + 指纹校准是异步的（几百毫秒）：用 annOpening 挡住这段时间里的重复触发，
    // 否则连按两次 Shift+S 会开出两个标注窗口、后开的那个把先开的顶掉，窗口就关不掉了
    if (annOpening) return;
    if (recordingInternal) { mgpToast('录制中无法标注截图'); return; }
    // 先记下「打开前是否在播」：后面冻结帧 / 构建窗口都会暂停视频，晚了就记不到真实状态
    annWasPlaying = !!(video && !video.paused);
    annOpening = true;
    // 直播模式下：嵌入的系统时间取「按下的那一刻」（校准要几百毫秒，晚了就不准）
    const rtSnap = rtOn() ? fmtTC(rtSeconds(), true, RT_FPS) : '';
    // 先把冻结画面当底图（= 你按下时看到的画面）立刻开窗，再在后台把这帧的时间码校准准
    const opened = (t0, c) => {
      annOpening = false;
      if (!c) { mgpToast('截图失败: 内容保护'); return; }
      if (annHost) return;   // 期间已有窗口（理论上不会）
      annSource = c;
      // 嵌入时间码：读取设置（background 推送的完整设置）
      const s = window.__mgpSettings || {};
      annShowTC = s.annotateTimecode === true;
      // 检测在线广告（不受全局开关限制；全局关了默认就关，否则默认开）
      try { annHasAds = adOverlayList(null, true).length > 0; } catch (e) { annHasAds = false; }
      annShowAds = adOverlaySettingOn();
      const shotT = rtMarkTC(t0 == null ? dispTime() : t0);
      annShotSec = shotT;
      annTC = rtSnap || recTC(shotT);   // 标注右上角嵌入的时间码（直播模式下即系统时间）
      // 命名与直接截图（S 键）完全一致：标题_时间码_备注.png
      annFileName = buildFileName(rtSnap || fileTC(shotT), shotT, 'png');
      annBuild();
    };
    // 校准出精确时间码后：更新嵌入时间码与文件名（图片内容不受影响），并重绘
    const refine = t1 => {
      if (t1 == null || !annHost || annSource == null) return;
      if (rtOn()) return;   // 直播模式下时间码是系统时间，不受视频帧影响
      annShotSec = t1;
      annTC = recTC(t1);
      annFileName = buildFileName(fileTC(t1), t1, 'png');
      try { annRedraw(); } catch (e) { }
    };
    captureFrozenFrame(opened, refine, 12000);   // 窗口已开，校准可以慢慢来
    // 兜底：取图失败（内容保护等）时也要把 annOpening 放开
    setTimeout(() => { if (annOpening && !annHost) annOpening = false; }, 7000);
  }
  function annBuild() {
    const mask = document.createElement('div');
    mask.id = 'mgp-ann-mask';
    mask.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483647;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;';
    document.body.appendChild(mask);
    annHost = mask;
    const sr = mask.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    // 亮/暗色主题由 CSS 变量驱动：annApplyTheme 按设置「亮色模式」切换 :host(.light)
    style.textContent = `
/* 与日志面板同一套视觉：同色板、同样的胶囊按钮 / 分段控件 / 开关 / 弹窗圆角 */
:host{all:initial;
  --bg:#111214;--card:#1a1b1e;--line:#2c2d32;--row:#232428;--text:#f2f2f3;--muted:#a6a7ae;--faint:#6f7077;
  --btn:#28292e;--btn-h:#303136;--bevel:inset 0 1px 0 rgba(255,255,255,.04),0 1px 2px rgba(0,0,0,.25);
  --well:inset 0 1px 2px rgba(0,0,0,.3);--orange:#ff5f00;--orange-hi:#ff7424;--orange-dk:rgba(255,95,0,.14);
  --primary-bevel:inset 0 1px 0 rgba(255,255,255,.18),0 1px 3px rgba(255,95,0,.25);
  --shadow:0 12px 32px rgba(0,0,0,.5),0 2px 6px rgba(0,0,0,.3)}
:host(.light){
  --bg:#f5f5f5;--card:#ffffff;--line:#dfdfdf;--row:#f0f0f0;--text:#111;--muted:#484848;--faint:#767676;
  --btn:#ffffff;--btn-h:#f4f4f4;--bevel:0 1px 2px rgba(0,0,0,.06),0 0 0 1px rgba(0,0,0,.08);
  --well:inset 0 1px 2px rgba(0,0,0,.06);--orange:#e65400;--orange-hi:#f25e08;--orange-dk:rgba(255,95,0,.10);
  --primary-bevel:0 1px 3px rgba(230,84,0,.25);
  --shadow:0 12px 32px rgba(0,0,0,.14),0 2px 6px rgba(0,0,0,.06)}
@keyframes annIn{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
.ann-win{display:flex;flex-direction:column;background:var(--card);border:1px solid var(--line);border-radius:18px;box-shadow:var(--shadow);max-width:96vw;max-height:96vh;overflow:hidden;font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:var(--text);font-size:12.5px;-webkit-font-smoothing:antialiased;animation:annIn .22s cubic-bezier(.2,.7,.2,1)}
.ann-win button{font-family:inherit;-webkit-tap-highlight-color:transparent}
.ann-win button:focus-visible{outline:2px solid var(--orange);outline-offset:2px}
.ann-win button:not(:disabled):active{transform:scale(.96)}
/* 头部：与面板标题同样的圆点 + 粗体标题 */
.ann-head{position:relative;display:flex;align-items:center;gap:8px;padding:14px 16px 12px;flex-shrink:0;min-width:0}
.ann-head::after{content:"";position:absolute;left:16px;right:16px;bottom:0;height:1px;background:var(--line)}
.ann-title{display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:15px;white-space:nowrap}
.ann-title::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--orange);box-shadow:0 0 0 3px var(--orange-dk)}
.ann-tip{color:var(--faint);font-size:12px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-left:6px}
@media (max-width: 760px){ .ann-tip{display:none} }
.ann-grow{flex:1}
/* 按钮：与面板底部按钮一致 */
.ann-btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 14px;border:0;border-radius:999px;background:var(--btn);box-shadow:var(--bevel);color:var(--text);font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap;transition:background .15s,transform .1s}
.ann-btn:hover{background:var(--btn-h)}
.ann-btn:not(.ghost){background:var(--orange);color:#fff;font-weight:700;box-shadow:var(--primary-bevel)}
.ann-btn:not(.ghost):hover{background:var(--orange-hi)}
.ann-btn kbd,.ann-tool kbd{font:500 10.5px/1 "JetBrains Mono","Cascadia Code","Consolas",monospace;color:var(--faint);background:none;padding:0}
.ann-btn:not(.ghost) kbd{color:rgba(255,255,255,.75)}
/* 画布区 */
.ann-body{position:relative;padding:12px 16px 0;display:flex;align-items:center;justify-content:center;overflow:hidden;min-height:0}
#ann-canvas{cursor:crosshair;border-radius:10px;box-shadow:0 0 0 1px var(--line);max-width:none}
.ann-text{position:absolute;z-index:2;background:#fff;color:#e65400;border:2px solid #ff5f00;border-radius:8px;padding:5px 10px;font-weight:700;outline:none;min-width:150px;max-width:calc(100% - 8px);box-sizing:border-box;font-family:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.3)}
/* 工具条 */
.ann-foot{display:flex;align-items:center;gap:8px;padding:12px 16px 16px;flex-wrap:wrap;row-gap:8px;flex-shrink:0;min-width:0}
.ann-foot-sep{display:none}
.ann-foot-grow{flex:1;min-width:0}
/* 分段控件：与面板「标记 / 片段」页签一致（凹槽底 + 选中项浮起） */
.ann-colors,.ann-tools,.ann-sizes{display:inline-flex;align-items:center;gap:2px;height:34px;padding:3px;border-radius:999px;background:var(--bg);box-shadow:var(--well);flex-shrink:0}
.ann-colors{gap:8px;padding:0 11px}
.ann-dot{width:14px;height:14px;padding:0;border-radius:50%;cursor:pointer;border:none;flex-shrink:0;background:var(--c,#ff5f00);box-shadow:inset 0 0 0 1px rgba(0,0,0,.2);transition:transform .15s cubic-bezier(.2,.7,.2,1),box-shadow .15s}
.ann-dot:hover{transform:scale(1.2)}
.ann-dot.on{box-shadow:0 0 0 2px var(--bg),0 0 0 3.5px var(--c,#ff5f00)}
.ann-tool,.ann-size{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;padding:0 11px;border:0;border-radius:999px;background:transparent;color:var(--muted);font-size:12px;font-weight:500;cursor:pointer;flex-shrink:0;transition:background .18s,color .15s,box-shadow .18s}
.ann-size{min-width:32px;padding:0 8px}
.ann-tool svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.ann-tool:hover,.ann-size:hover{color:var(--text)}
.ann-tool.on,.ann-size.on{background:var(--btn);color:var(--text);font-weight:700;box-shadow:var(--bevel)}
.ann-tools .ann-tool.on svg{color:var(--orange)}
.ann-glabel{font-size:11px;color:var(--faint);padding:0 3px 0 8px;white-space:nowrap}
/* 撤销：独立按钮 */
.ann-tool.ghost{height:34px;padding:0 14px;background:var(--btn);color:var(--text);font-weight:600;box-shadow:var(--bevel)}
.ann-tool.ghost:hover{background:var(--btn-h)}
/* 开关：与面板设置开关一致 */
.ann-switch{display:inline-flex;align-items:center;gap:8px;cursor:pointer;user-select:none;height:34px;padding:0 4px}
.ann-sw-label{font-size:12px;color:var(--text);white-space:nowrap}
.ann-switch input{display:none}
.ann-sw-track{width:34px;height:20px;border-radius:999px;background:var(--row);border:1px solid var(--line);box-sizing:border-box;position:relative;transition:background .2s,border-color .2s;flex-shrink:0}
.ann-sw-track::after{content:'';position:absolute;top:50%;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transform:translateY(-50%);box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform .22s cubic-bezier(.2,.7,.2,1)}
.ann-switch input:checked + .ann-sw-track{background:var(--orange);border-color:var(--orange)}
.ann-switch input:checked + .ann-sw-track::after{transform:translateX(14px) translateY(-50%)}
`;
    sr.appendChild(style);
    const win = document.createElement('div');
    win.className = 'ann-win';
    win.innerHTML =
      '<div class="ann-head">' +
        '<span class="ann-title">标注截图</span>' +
        '<span class="ann-tip">拖拽标注 · 点击加字 · 点选后 Backspace 删除 · B 切换工具</span>' +
        '<span class="ann-grow"></span>' +
        '<button type="button" class="ann-btn ghost" id="ann-cancel" title="取消（Esc）">取消<kbd>Esc</kbd></button>' +
        '<button type="button" class="ann-btn ghost" id="ann-copy" title="复制到剪贴板（C）">复制<kbd>C</kbd></button>' +
        '<button type="button" class="ann-btn" id="ann-save" title="保存 PNG（Enter）">保存<kbd>Enter</kbd></button>' +
      '</div>' +
      '<div class="ann-body">' +
        '<canvas id="ann-canvas"></canvas>' +
        '<input id="ann-text" class="ann-text" spellcheck="false" placeholder="输入标注文字，Enter 确认" hidden>' +
      '</div>' +
      // 底部工具条：颜色 / 画笔（含笔宽）/ 撤销
      '<div class="ann-foot">' +
        '<span class="ann-colors" role="group" aria-label="标注颜色">' +
          ANN_COLORS.map(o => '<button type="button" class="ann-dot" data-c="' + o.c + '" title="' + o.n + '" style="--c:' + o.c + '" aria-label="' + o.n + '"></button>').join('') +
        '</span>' +
        '<span class="ann-foot-sep"></span>' +
        '<span class="ann-tools" role="group" aria-label="标注工具">' +
          '<button type="button" class="ann-tool on" id="ann-rect" aria-pressed="true" title="矩形（拖拽画框，单击加字）">' +
            '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/></svg>' +
            '<span>矩形</span>' +
          '</button>' +
          '<button type="button" class="ann-tool" id="ann-ellipse" aria-pressed="false" title="椭圆（拖拽画椭圆，单击加字）">' +
            '<svg viewBox="0 0 16 16" aria-hidden="true"><ellipse cx="8" cy="8" rx="5.5" ry="4.2"/></svg>' +
            '<span>椭圆</span>' +
          '</button>' +
          '<button type="button" class="ann-tool" id="ann-pen" aria-pressed="false" title="画笔（拖拽画线 / 单击加字）">' +
            '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 13.5l1-3.5 6.8-6.8a1.4 1.4 0 0 1 2 2L5.5 12z"/><path d="M9.8 4.6l1.6 1.6"/></svg>' +
            '<span>画笔</span>' +
          '</button>' +
        '</span>' +
        '<span class="ann-sizes" id="ann-sizes" role="group" aria-label="粗细">' +
          '<span class="ann-glabel">粗细</span>' +
          '<button type="button" class="ann-size" data-b="0" title="细">细</button>' +
          '<button type="button" class="ann-size on" data-b="1" title="中">中</button>' +
          '<button type="button" class="ann-size" data-b="2" title="粗">粗</button>' +
        '</span>' +
        '<span class="ann-sizes" id="ann-fonts" role="group" aria-label="字号">' +
          '<span class="ann-glabel">字号</span>' +
          '<button type="button" class="ann-size" data-f="0" title="小">小</button>' +
          '<button type="button" class="ann-size on" data-f="1" title="中">中</button>' +
          '<button type="button" class="ann-size" data-f="2" title="大">大</button>' +
        '</span>' +
        '<span class="ann-foot-grow"></span>' +
        (annHasAds ? '<label class="ann-switch" title="把画面上的在线广告一起放进标注截图">' +
          '<span class="ann-sw-label">在线广告</span>' +
          '<input type="checkbox" id="ann-ads">' +
          '<span class="ann-sw-track"></span>' +
        '</label>' : '') +
        '<label class="ann-switch" title="在截图右上角嵌入当前画面时间码">' +
          '<span class="ann-sw-label">嵌入时间码</span>' +
          '<input type="checkbox" id="ann-tc">' +
          '<span class="ann-sw-track"></span>' +
        '</label>' +
        '<button type="button" class="ann-tool ghost" id="ann-undo" title="撤销（Z）">' +
          '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3.5L2.5 6.5l3 3"/><path d="M2.5 6.5h7a3.5 3.5 0 0 1 0 7H7"/></svg>' +
          '撤销<kbd>Z</kbd></button>' +
      '</div>';
    sr.appendChild(win);
    // 亮/暗色主题：初始应用 + 设置「亮色模式」切换时实时生效
    annApplyTheme();
    // 在线广告开关（检测到广告才出现）：默认开，切换后立即重绘（只影响这张标注截图）
    const adsBox = sr.querySelector('#ann-ads');
    if (adsBox) {
      adsBox.checked = annShowAds;
      adsBox.addEventListener('change', () => {
        annShowAds = adsBox.checked;
        annRedraw();
      });
    }
    // 嵌入时间码开关：初始状态读设置（默认关闭），切换后立即重绘并持久化记忆
    const tcBox = sr.querySelector('#ann-tc');
    tcBox.checked = annShowTC;
    tcBox.addEventListener('change', () => {
      annShowTC = tcBox.checked;
      annRedraw();
      // 经隔离世界桥保存设置（MAIN world 无法直接写 chrome.storage），
      // 后台收到后推送到所有页面，重启后依旧生效
      try {
        window.postMessage({ __mgp: 'settings', patch: { annotateTimecode: annShowTC } }, '*');
      } catch (e) { }
    });
    // 点击窗口外（遮罩空白处）→ 取消；窗口内点击不处理（composedPath 区分 shadow 内外）
    mask.addEventListener('click', e => {
      const path = e.composedPath ? e.composedPath() : [];
      if (path[0] === mask) annClose(false);
    });
    const canvas = sr.querySelector('#ann-canvas');
    annCanvas = canvas;   // 必须赋值给全局引用：annRedraw / annPos / annClose 均依赖它
    canvas.width = annSource.width;
    canvas.height = annSource.height;
    annCtx = canvas.getContext('2d');
    annAnnots = [];
    annSel = -1;
    annHover = null;
    // 标注期间视频必须保持暂停（openAnnotate 已记下打开前是否在播，关闭时恢复）
    try { if (video) video.pause(); } catch (e) { }
    // 按实测可用空间等比缩放（原始像素不缩放，坐标按 scale 换算）：整窗不出滚动条
    annFitToViewport();
    annRedraw();
    // 窗口尺寸变化 / 工具条换行变化时重新适配，避免出现滚动条
    annFitHandler = () => { try { annFitToViewport(); } catch (e) { } };
    window.addEventListener('resize', annFitHandler);
    // 字体加载完成、工具条换行等也可能改变高度：再补一次
    setTimeout(() => { try { annFitToViewport(); } catch (e) { } }, 60);
    const inp = sr.querySelector('#ann-text');
    annTextInput = inp;
    // 拖拽画框 / 点击加文本：pointer 事件 + 指针捕获（拖出画布也不丢失 mouseup）
    canvas.addEventListener('pointerdown', e => {
      e.preventDefault();
      // 正在编辑文本：这一下只负责「完成当前输入」，不再新建文本框 / 画框 / 笔画
      if (annPendingText) { annCommitText(); return; }
      const p = annPos(e);
      // 先看是否抓住了选中标注的缩放手柄
      const handle = annHandleAt(p);
      if (handle && annSel >= 0 && annAnnots[annSel]) {
        const a = annAnnots[annSel];
        annResize = { idx: annSel, handle: handle, from: p, orig: annClone(a), bbox: annBounds(a), moved: false };
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
        annRedraw();
        return;
      }
      // 命中已有标注：选中它，并进入「拖动移动」准备（单击不动 = 只选中）
      const hitMove = annHitTest(p);
      if (hitMove >= 0) {
        annSel = hitMove;
        annMove = { idx: hitMove, from: p, orig: annClone(annAnnots[hitMove]), moved: false };
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
        annRedraw();
        return;
      }
      // 画笔模式：按下开始一条自由笔画；若整段位移很小则视为「单击」→ 加字
      if (annTool === 'pen') {
        annSel = -1;
        annStroke = { color: annColor, w: annBrushWidth(), pts: [p], moved: 0 };
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
        annRedraw();
        return;
      }
      // 矩形模式：拖拽画框，单击加字
      annSel = -1;
      annDrag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      annDragged = false;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
    });
    canvas.addEventListener('pointermove', e => {
      if (annResize) {
        const p0 = annPos(e);
        if (!annResize.moved && (Math.abs(p0.x - annResize.from.x) > 1 || Math.abs(p0.y - annResize.from.y) > 1)) annResize.moved = true;
        if (annResize.moved) {
          annApplyResize(annResize, p0);
          annRedraw();
        }
        return;
      }
      if (annMove) {
        const p0 = annPos(e);
        const dx = p0.x - annMove.from.x;
        const dy = p0.y - annMove.from.y;
        if (!annMove.moved && (Math.abs(dx) > 1 || Math.abs(dy) > 1)) annMove.moved = true;
        if (annMove.moved) {
          annShiftTo(annAnnots[annMove.idx], annMove.orig, dx, dy);
          annRedraw();
        }
        return;
      }
      if (annStroke) {
        const sp = annPos(e);
        const pts = annStroke.pts;
        const last = pts[pts.length - 1];
        // 采样抽稀：移动很近的点不重复记（笔画更顺、也不占内存）
        const minGap = Math.max(1, annStroke.w * 0.35);
        if (last) annStroke.moved += Math.hypot(sp.x - last.x, sp.y - last.y);
        if (!last || Math.hypot(sp.x - last.x, sp.y - last.y) >= minGap) {
          pts.push(sp);
          annRedraw();
        }
        return;
      }
      if (!annDrag) return;
      const p = annPos(e);
      annDrag.x1 = p.x; annDrag.y1 = p.y;
      if (!annDragged && (Math.abs(annDrag.x1 - annDrag.x0) > 4 || Math.abs(annDrag.y1 - annDrag.y0) > 4)) annDragged = true;
      annRedraw();
    });
    canvas.addEventListener('pointerup', e => {
      if (annResize) {
        const rs = annResize;
        annResize = null;
        try { canvas.releasePointerCapture(e.pointerId); } catch (err) { }
        if (rs.moved) {
          try { mgpToast('已调整标注大小', true); } catch (err) { }
        }
        annRedraw();
        return;
      }
      if (annMove) {
        const mv = annMove;
        annMove = null;
        try { canvas.releasePointerCapture(e.pointerId); } catch (err) { }
        if (mv.moved) {
          try { mgpToast('已移动标注 · 单击文字可编辑 · 拖手柄可缩放', true); } catch (err) { }
        } else {
          // 文字：单击（没拖动）直接进入编辑；图形单击只是选中
          const a = annAnnots[mv.idx];
          if (a && a.type === 'text') {
            annSel = mv.idx;
            annStartText(annPos(e), mv.idx);
          }
        }
        annRedraw();
        return;
      }
      if (annStroke) {
        const sp = annStroke;
        annStroke = null;
        try { canvas.releasePointerCapture(e.pointerId); } catch (err) { }
        const last = sp.pts[sp.pts.length - 1];
        const p2 = annPos(e);
        if (!last || Math.hypot(p2.x - last.x, p2.y - last.y) > 0.5) sp.pts.push(p2);
        // 几乎没移动 → 当作单击：加字（画笔模式也支持单击输入文本）
        if (sp.moved < 4) {
          const hit = annHitTest(p2);
          if (hit >= 0) {
            annSel = hit;
            annRedraw();
            try { mgpToast('已选中 · 拖动移动 · 双击文字改内容 · Backspace 删除', true); } catch (e) { }
            return;
          }
          annSel = -1;
          annRedraw();
          annStartText(p2);
          return;
        }
        annAnnots.push({ type: 'stroke', pts: sp.pts, color: sp.color, w: sp.w });
        annRedraw();
        return;
      }
      if (!annDrag) return;
      const p = annPos(e);
      annDrag.x1 = p.x; annDrag.y1 = p.y;
      const d = annDrag;
      annDrag = null;
      annRedraw();
      try { canvas.releasePointerCapture(e.pointerId); } catch (err) { }
      if (annDragged) {
        // 拖拽 → 确认矩形 / 椭圆标注（线宽跟随粗细档位）
        const x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1);
        const w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
        if (w > 2 && h > 2) {
          annAnnots.push({ type: annTool === 'ellipse' ? 'ellipse' : 'rect',
            x, y, w, h, color: annColor, sw: annBrushWidth() });
          annRedraw();
        }
      } else {
        // 点击：先看是否点到已有标注 → 选中它（Backspace 可删）；否则在该位置加字
        const hit = annHitTest(p);
        if (hit >= 0) {
          annSel = hit;
          annRedraw();
          try { mgpToast('已选中 · 拖动移动 · 双击文字改内容 · Backspace 删除', true); } catch (e) { }
        } else {
          annSel = -1;
          annRedraw();
          annStartText(p);
        }
      }
    });
    // 光标自动匹配（悬停 / 选择 / 移动 / 拉伸 / 画框 / 文字输入）
    canvas.addEventListener('pointermove', e => { try { annUpdateCursor(annPos(e)); } catch (err) { } });
    canvas.addEventListener('pointerdown', e => { try { annUpdateCursor(annPos(e)); } catch (err) { } });
    canvas.addEventListener('pointerup', e => { setTimeout(() => { try { annUpdateCursor(annPos(e)); } catch (err) { } }, 0); });
    canvas.addEventListener('pointercancel', e => { setTimeout(() => { try { annUpdateCursor(annPos(e)); } catch (err) { } }, 0); });
    canvas.addEventListener('pointerleave', () => {
      if (annResize || annMove || annStroke || annDrag || annPendingText) return;
      annHover = null;
      try { annUpdateCursor(null); } catch (err) { }
    });
    // 文本输入：Enter 确认标注 / Esc 取消输入；失焦确认（点保存按钮时文本先落定）
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.isComposing) return;   // 中文输入法组词中不拦截
      if (e.key === 'Enter') { e.preventDefault(); annCommitText(); }
      else if (e.key === 'Escape') { e.preventDefault(); annCancelText(); }
    });
    // 输入时画布上实时预览（折行 / 贴边都按最终效果显示）
    inp.addEventListener('input', () => {
      if (!annPendingText) return;
      annPendingText.txt = inp.value;
      annRedraw();
    });
    canvas.addEventListener('dblclick', e => {
      // 双击文字标注：改内容（位置不动）；双击其它类型不做处理
      const p = annPos(e);
      const hit = annHitTest(p);
      if (hit < 0) return;
      const a = annAnnots[hit];
      if (!a || a.type !== 'text') return;
      annSel = hit;
      annStartText({ x: a.x, y: a.y }, hit);
      try { mgpToast('修改文字 · Enter 确认 / Esc 取消', true); } catch (err) { }
    });
    inp.addEventListener('blur', () => { if (annPendingText) annCommitText(); });
    // 自检钩子（只读快照）：文本输入框位置 / 待确认文本的排版 / 已确认标注
    window.__mgpAnnDebug = () => {
      const inpRect = inp && !inp.hidden ? inp.getBoundingClientRect() : null;
      const cRect = canvas.getBoundingClientRect();
      const p = annPendingText;
      const L = p && p.txt ? annLayoutText(p.txt, p.x, p.y, p.fs) : null;
      return {
        pending: p ? { x: p.x, y: p.y, fs: p.fs, txt: p.txt, hidden: inp.hidden } : null,
        input: inpRect ? { left: inpRect.left, top: inpRect.top, right: inpRect.right, bottom: inpRect.bottom,
          w: inpRect.width, h: inpRect.height, hidden: inp.hidden } : null,
        canvas: { left: cRect.left, top: cRect.top, right: cRect.right, bottom: cRect.bottom,
          w: canvas.clientWidth, h: canvas.clientHeight, pxW: canvas.width, pxH: canvas.height, scale: annScale },
        layout: L,
        sel: annSel,
        moving: !!annMove,
        editingIdx: annEditingIdx,
        playing: video ? !video.paused : null,
        stroke: annStroke ? { moved: Math.round(annStroke.moved), n: annStroke.pts.length } : null,
        dragging: !!annDrag,
        cursor: annCanvas ? (annCanvas.style.cursor || getComputedStyle(annCanvas).cursor) : '',
        color: annColor,
        tool: annTool,
        brushIdx: annBrushIdx,
        brushW: annBrushWidth(),
        fontIdx: annFontIdx,
        fontSize: annTextFontSize(),
        colors: ANN_COLORS.map(o => o.c),
        annots: JSON.parse(JSON.stringify(annAnnots))
      };
    };
    // ── 底部工具条：颜色 / 画笔 / 笔宽 / 撤销 ──
    const colorsEl = sr.querySelector('.ann-colors');
    const sizesEl = sr.querySelector('#ann-sizes');
    const penBtn = sr.querySelector('#ann-pen');
    const rectBtn = sr.querySelector('#ann-rect');
    const ellipseBtn = sr.querySelector('#ann-ellipse');
    const fontsEl = sr.querySelector('#ann-fonts');
    const syncColors = () => {
      sr.querySelectorAll('.ann-dot').forEach(b => b.classList.toggle('on', b.dataset.c === annColor));
    };
    // 两个工具二选一（都受粗细控制，粗细常开）
    const syncTool = () => {
      [['rect', rectBtn], ['ellipse', ellipseBtn], ['pen', penBtn]].forEach(([tool, btn]) => {
        const on = annTool === tool;
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      sizesEl.classList.add('active');
      sr.querySelectorAll('#ann-sizes .ann-size').forEach(b => b.classList.toggle('on', +b.dataset.b === annBrushIdx));
      if (fontsEl) fontsEl.querySelectorAll('.ann-size').forEach(b => b.classList.toggle('on', +b.dataset.f === annFontIdx));
      try { annUpdateCursor(); } catch (err) { }
    };
    if (colorsEl) colorsEl.addEventListener('click', e => {
      const b = e.target.closest('.ann-dot');
      if (!b) return;
      annColor = b.dataset.c || ANN_THEME;
      // 正在输入的文本跟着换色（预览即时更新）
      if (annPendingText) annPendingText.color = annColor;
      syncColors();
      annRedraw();
    });
    const setTool = tool => {
      if (annPendingText) annCommitText();      // 切换工具前先把正在编辑的文字落定
      annTool = (tool === 'pen' || tool === 'ellipse') ? tool : 'rect';
      syncTool();
      annRedraw();
    };
    rectBtn.addEventListener('click', () => setTool('rect'));
    ellipseBtn.addEventListener('click', () => setTool('ellipse'));
    penBtn.addEventListener('click', () => setTool('pen'));
    if (sizesEl) sizesEl.addEventListener('click', e => {
      const b = e.target.closest('.ann-size');
      if (!b) return;
      annBrushIdx = Math.max(0, Math.min(2, +b.dataset.b || 0));
      syncTool();
    });
    if (fontsEl) fontsEl.addEventListener('click', e => {
      const b = e.target.closest('.ann-size');
      if (!b) return;
      annFontIdx = Math.max(0, Math.min(2, +b.dataset.f || 0));
      // 正在输入的文本跟着换字号（预览即时更新）
      if (annPendingText) annPendingText.fs = annTextFontSize();
      syncTool();
      annRedraw();
    });
    sr.querySelector('#ann-undo').addEventListener('click', () => {
      if (annPendingText) { annCancelText(); return; }
      if (annAnnots.length) { annAnnots.pop(); annRedraw(); }
      syncTool();
    });
    syncColors();
    syncTool();
    sr.querySelector('#ann-copy').addEventListener('click', () => {
      if (annPendingText) annCommitText();      // 先把正在编辑的文字落定，复制到的是最终图
      annCopyToClipboard().then(ok => {
        try { mgpToast(ok ? '已复制截图' : '复制失败，请检查浏览器剪贴板权限', true); } catch (err) { }
      });
    });
    sr.querySelector('#ann-save').addEventListener('click', () => annClose(true));
    sr.querySelector('#ann-cancel').addEventListener('click', () => annClose(false));
  }
  // 标注窗口亮 / 暗色：随设置「亮色模式」开关切换；设置变化时 background 推送设置
  // 触发页面 mgp-settings 事件 → 窗口打开期间实时切换主题
  function annApplyTheme() {
    const s = window.__mgpSettings || {};
    const light = s.theme === 'light';
    if (annHost) {
      annHost.classList.toggle('light', light);
      annHost.style.background = light ? 'rgba(17,17,17,.32)' : 'rgba(10,10,12,.6)';
    }
  }
  window.addEventListener('mgp-settings', () => {
    if (!annHost) return;
    annApplyTheme();
    // 设置推送（含外部变更的嵌入时间码开关）→ 同步窗口开关状态并重绘
    const s = window.__mgpSettings || {};
    annShowTC = s.annotateTimecode === true;
    const tb = annHost.shadowRoot && annHost.shadowRoot.querySelector('#ann-tc');
    if (tb) tb.checked = annShowTC;
    annRedraw();
  });
  window.addEventListener('mgp-video-found', syncBar);
  window.addEventListener('mgp-settings', syncBar);
  // ─── 后台录制保护 ─────────────────────────────
  // 页面切到后台：渲染流水线被浏览器节流（rVFC/rAF 停、定时器 ≥1s），canvas 不再更新，
  // 继续录制只会得到冻结画面 + 正常声音。切后台时暂停 MediaRecorder（音视频整段不写入），
  // 回前台恢复，前后音画保持同步；「画中画保持录制」开启时视频在 PiP 窗口继续渲染，不暂停。
  document.addEventListener('visibilitychange', () => {
    if (!recordingInternal || !recMediaRecorder) return;
    if (document.hidden && !pipOn() && recMediaRecorder.state === 'recording') {
      recMediaRecorder.pause();
      recPaused = true;
      // 重同步录制期望时间与时钟：暂停期间视频仍在播放（声音正常），恢复后避免 seek 锁误判
      lastExpectedTime = video ? video.currentTime : lastExpectedTime;
      lastWallClock = performance.now() / 1000;
      mgpToast('已暂停录制（页面切到后台）', true);
    } else if (!document.hidden && recMediaRecorder.state === 'paused') {
      recMediaRecorder.resume();
      recPaused = false;
      lastExpectedTime = video ? video.currentTime : lastExpectedTime;
      lastWallClock = performance.now() / 1000;
      // AudioContext 音频捕获：页面后台期间可能被自动挂起，回前台恢复
      if (recAudioCtx && recAudioCtx.state === 'suspended') recAudioCtx.resume().catch(() => { });
      mgpToast('已恢复录制', true);
    }
  });
  // 用户在画中画窗口点关闭：后台录制保护失效，之后再切后台走暂停逻辑
  document.addEventListener('leavepictureinpicture', e => {
    if (e.target === video) pipActive = false;
  });
  // 全屏切换：进入时时间码下移并启动无操作计时，退出时回到原位并停止计时
  document.addEventListener('fullscreenchange', () => {
    showTC();
    if (document.fullscreenElement) {
      moveTCDown();
      scheduleFsHide();
    } else {
      const tc = qs('#mgp-tc');
      if (tc) tc.style.transform = '';
      clearTimeout(fsIdleTimer);
    }
  });
  // 面板「刷新」：不关闭弹窗/侧边栏，仅重启页面端服务——重建控制栏并重载记录
  // 面板删除历史后，桥会拒绝「删除之前写的」旧上报；这里把页面本地缓存里那份也清掉，
  // 避免 mpp_logs 里一直留着已删除的记录
  window.addEventListener('message', e => {
    const d = e.data;
    if (!d || d.__mgp !== 'histRejected' || !d.key) return;
    try {
      if (d.key === (logsKey || videoKey())) { undoStack = []; }   // 已删除：旧撤销快照不能再恢复回来
      const map = readLogsMap();
      if (!Number.isFinite(d.savedAt) || Number(map[d.key]?.savedAt) > d.savedAt) return;
      if (d.key in map) { delete map[d.key]; localStorage.setItem(LOGS_KEY, JSON.stringify(map)); }
      const titles = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {};
      if (d.key in titles) { delete titles[d.key]; localStorage.setItem('mpp_titles', JSON.stringify(titles)); }
      if (d.key === (logsKey || videoKey())) { loadLogs(); try { updateTC(); } catch (e) { } }
    } catch (e) { }
  });
  window.addEventListener('mgp-reload', () => {
    if (recordingInternal) stopRecording();
    undoStack = [];   // 历史被清除 / 重建：旧撤销快照作废（否则按 Z 会把删掉的记录恢复回来）
    if (wrapper) remove();
    syncBar();
  });
  // 跨标签页同步：本页 localStorage 里的记录被别的标签页（或面板）删除/修改时，
  // 立刻重载内存里的 logs 并作废旧撤销栈，避免旧标签页下一次保存把删掉的内容写回去
  window.addEventListener('storage', e => {
    if (!e || (e.key !== LOGS_KEY && e.key !== 'mpp_titles')) return;
    try {
      undoStack = [];
      lastLogOutTime = null;
      if (pendingLogs.has(logsKey)) return;
      syncBar();
    } catch (err) { }
  });
  syncBar();
  // ─── SPA 换集：URL 变化时重载记录与状态条 ─────
  let lastUrlKey = videoKey();
  let resyncTimer = null;
  function onUrlChange() {
    const k = videoKey();
    if (k !== lastUrlKey) {
      lastUrlKey = k;
      undoStack = [];
      resetFrameTracking();
      refreshEpisodeTitle();
      if (!recordingInternal) {
        state.inPoint = null; state.outPoint = null; state.markTime = null; state.tcMode = 'live';
      }
      // 换集后重置：出点去重标记与新分集无关；#mpp= 定位需对新分集重新生效
      lastLogOutTime = null;
      hashSeekDone = false;
      // 清理旧分集的 #mpp= hash：防止用旧分集定位参数误 seek 新分集
      if (/^#mpp=/.test(location.hash)) {
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { }
      }
      loadState();

      syncBar();
      // 换集后播放器容器可能被重建：待播放器就位后再校准一次控制栏
      clearTimeout(resyncTimer);
      resyncTimer = setTimeout(() => {
        if (video && !document.contains(video)) {
          const fresh = document.querySelector('video');
          if (fresh) window.__mgp_video = fresh;
        }
        syncBar();
      }, 500);
    }
  }
  try {
    ['pushState', 'replaceState'].forEach(m => {
      const orig = history[m];
      history[m] = function () {
        const r = orig.apply(this, arguments);
        onUrlChange();
        return r;
      };
    });
    window.addEventListener('popstate', onUrlChange);
    window.addEventListener('hashchange', onUrlChange);
    const titleNode = document.querySelector('title');
    if (titleNode) new MutationObserver(refreshEpisodeTitle).observe(titleNode, { childList: true, characterData: true, subtree: true });
  } catch (e) { }
  // ─── Hash seek: links like #mpp=123.4 seek once on page open ──
  function applyHashSeek(v) {
    if (hashSeekDone || !v || v.readyState === 0) return;
    if (rtOn()) { hashSeekDone = true; return; }   // 直播模式：不按链接时间码跳转
    hashSeekDone = true;
    try {
      const m = (location.hash || '').match(/mpp=([\d.]+)/);
      if (m) {
        const t = parseFloat(m[1]);
        // 对齐到帧起点，保证链接打开后画面与记录的时间码一致
        if (!isNaN(t) && isFinite(t)) jumpAligned(t, { video: v, keepPlaying: true });
      }
    } catch (e) { }
  }
  // ─── 批量截图 / 录制引擎 ──────────────────────
  // 面板勾选记录后按 S / R 触发，按时间先后依次跳转 → 截图 / 录制
  //   批量截图：只适用于标记点，取该标记点时刻
  //   批量录制：只适用于片段，录制入点到出点
  let batchRunning = false;
  // 批量进度快照：面板据此高亮当前记录并自动滚动（i 是 items 下标，-1 表示还没开始）
  let batchState = { busy: false, i: -1, total: 0, mode: '' };
  let batchCancel = false;   // Esc 取消批量任务：中断后续条目
  let recAbort = false;      // 批量取消导致当前这段录制作废（不下载、不写剪贴板）
  function delay(ms) { return new Promise(r => setTimeout(r, ms)); }
  // Esc 取消批量截图 / 录制：立即停止当前录制（本段作废）并终止后续条目
  function cancelBatch() {
    if (!batchRunning) return false;
    batchCancel = true;
    if (recordingInternal) { recAbort = true; try { stopRecording(); } catch (e) { } }
    mgpToast('正在取消批量任务…', true);
    return true;
  }
  // 跳转并等待画面稳定：走 jumpAligned 的帧级校正（站点播放器会把 seek 吸附到更早的
  // 位置），落点确定后才 resolve —— 批量截图 / 批量录制取到的就是目标帧
  function seekAndSettle(t) {
    return new Promise(resolve => {
      if (!video || batchCancel) { resolve(); return; }
      let done = false;
      let timer = null;
      // 取消轮询：等待期间按 Esc 立即结束等待，不再空等
      const cancelTimer = setInterval(() => { if (batchCancel) finish(); }, 80);
      const cleanup = () => {
        clearTimeout(timer);
        clearInterval(cancelTimer);
      };
      const finish = () => { if (done) return; done = true; cleanup(); resolve(); };
      try { video.pause(); } catch (e) { }
      jumpAligned(Math.max(0, t), { cancelled: () => batchCancel, onDone: finish, noUndo: true });
      timer = setTimeout(finish, 5000);   // 整体超时兜底
    });
  }
  // 跳到目标帧并核对落点：返回 { ok, err, cancelled, bestFrames }
  // 截图要「图 = 时间码」严格一致（容差 1.25 帧）；录制只要求入点大致对上（容差可配），
  // 因为录制的出点由 recStopTarget 精确控制，入点差一两帧不该整段丢弃。
  async function seekExact(t, opts) {
    const F = FPS > 0 ? FPS : 25;
    const attempts = (opts && opts.attempts) || 3;
    const tolFrames = (opts && opts.toleranceFrames) || 1.25;
    let lastErr = null, best = Infinity;
    for (let i = 0; i < attempts; i++) {
      if (batchCancel) return { ok: false, cancelled: true };
      await seekAndSettle(t);
      if (batchCancel) return { ok: false, cancelled: true };
      const err = landedError(t);
      if (err == null) return { ok: true, err: null, bestFrames: 0 };   // 拿不到实测值：放行
      lastErr = err;
      if (Math.abs(err) < best) best = Math.abs(err);
      if (Math.abs(err) <= tolFrames / F) return { ok: true, err: err, bestFrames: Math.abs(err) * F };
      await delay(110);
    }
    return { ok: false, err: lastErr, bestFrames: best * F };
  }
  // 批量录制专用：入点不需要逐帧对齐（出点按 recStopTarget 精确停止）。
  // 大跨度跳转时只 seek 一次并等新帧渲染就开录，避免多轮校正把第一段开始时间拖得很晚。
  function batchSeekRecord(t) {
    return new Promise(resolve => {
      const v = video;
      if (!v || t == null || !isFinite(t) || t < 0) { resolve({ ok: false, cancelled: !!batchCancel, bestFrames: 0 }); return; }
      if (batchCancel) { resolve({ ok: false, cancelled: true, bestFrames: 0 }); return; }
      const F = FPS > 0 ? FPS : 25;
      let done = false, timer = null;
      const finish = ok => {
        if (done) return; done = true;
        clearTimeout(timer);
        try { v.removeEventListener('seeked', onSeeked); } catch (e) { }
        resolve({ ok: ok, cancelled: batchCancel, bestFrames: 0 });
      };
      const onSeeked = () => {
        if (batchCancel) { finish(false); return; }
        if (typeof v.requestVideoFrameCallback === 'function') {
          let got = false;
          try { v.requestVideoFrameCallback(() => { if (!got) { got = true; finish(true); } }); } catch (e) { }
          setTimeout(() => { if (!got) { got = true; finish(true); } }, 180);
        } else setTimeout(() => finish(true), 60);
      };
      try { v.pause(); } catch (e) { }
      const lo = getSeekableStart();
      const dur = (isFinite(v.duration) && v.duration > 0) ? v.duration : Infinity;
      const target = Math.max(lo, Math.min(dur - 1 / F / 2, Math.floor(t * F + 1e-6) / F + 0.45 / F));
      try {
        v.addEventListener('seeked', onSeeked);
        v.currentTime = target;
      } catch (e) { finish(false); return; }
      timer = setTimeout(() => finish(false), 1500);   // 兜底：播放器没派发 seeked
    });
  }
  // 等画面真正就绪：大跨度跳转后解码器 / 网络还在补数据，这时立刻开录会录出开头卡顿
  // （画面冻结、掉帧）。条件：不在 seek、readyState ≥ HAVE_CURRENT_DATA、且当前位置已在缓冲区内
  function waitPlayable(maxMs) {
    return new Promise(resolve => {
      const v = video;
      if (!v) { resolve(false); return; }
      const t0 = Date.now();
      const bufferedAt = () => {
        try {
          const ct = v.currentTime, b = v.buffered;
          for (let i = 0; i < b.length; i++) {
            if (ct >= b.start(i) - 0.05 && ct <= b.end(i) + 0.05) return true;
          }
          return b.length === 0 ? v.readyState >= 3 : false;
        } catch (e) { return v.readyState >= 3; }
      };
      const okNow = () => !!v && !v.seeking && v.readyState >= 2 && bufferedAt();
      const tick = () => {
        if (okNow()) { resolve(true); return; }
        if (batchCancel || Date.now() - t0 >= maxMs) { resolve(false); return; }
        setTimeout(tick, 60);
      };
      tick();
    });
  }
  // 等上一段录制真正收尾（编码器 / remux 可能还在跑）：最多等 6s，别直接判失败跳过
  function waitRecorderIdle(maxMs) {
    return new Promise(resolve => {
      const t0 = Date.now();
      const tick = () => {
        if (!recordingInternal || batchCancel) { resolve(!batchCancel); return; }
        if (Date.now() - t0 >= maxMs) { resolve(false); return; }
        setTimeout(tick, 120);
      };
      tick();
    });
  }
  // 单次截图（等待 toBlob 完成后再继续下一条）
  async function shotOnce(t, note, tc) {
    try { await adPreload(350); } catch (e) { }
    return new Promise(resolve => {
      if (!video || !video.videoWidth || batchCancel) { resolve(false); return; }
      const c = document.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      try {
        c.getContext('2d').drawImage(video, 0, 0);
        drawAdOverlays(c.getContext('2d'), c.width, c.height);
        c.toBlob(b => {
          if (!b || batchCancel) { resolve(false); return; }   // 取消后不再产出这张截图
          // 文件名：时间码 / 备注都按「记录」来（批量时显式传入），不随落点漂移
          fileOverride = tc || note ? { tc: tc || '', time: t, note: note || '' } : null;
          const name = fileNameWith(fileTC(t), t, 'png');
          fileOverride = null;
          downloadBlob(b, name);
          resolve(true);
        }, 'image/png');
      } catch (e) { resolve(false); }
    });
  }
  // 落点是否真的落在目标帧上（批量任务用来判定「精准定位」）
  function landedError(t) {
    const F = FPS > 0 ? FPS : 25;
    const target = Math.floor(t * F + 1e-6) / F;
    let mt = null;
    if (lastFrameMediaTime != null) mt = lastFrameMediaTime - ptsOffset;
    else if (video && isFinite(video.currentTime)) mt = video.currentTime;
    return mt == null ? null : (mt - target);
  }
  // 录制指定区间（复用「从入点录制 → 到出点自动停止」流程），等录制与保存完成
  async function recordSegment(start, end, note, tc) {
    if (!video || start == null || end == null || !(end > start)) return false;
    // 上一段可能还在收尾（remux 异步）：等它结束再开录，避免「整段被跳过」
    if (recordingInternal && !(await waitRecorderIdle(6000))) {
      try { stopRecording(); } catch (e) { }
      if (!(await waitRecorderIdle(2000))) return false;
    }
    if (batchCancel) return false;
    // 跳转后先等缓冲到位再开录：大跨度跳转时立刻开录，开头几百毫秒会卡顿 / 掉帧
    if (!(await waitPlayable(6000))) {
      if (batchCancel) return false;
      try { mgpToast('画面加载较慢，仍继续录制', true); } catch (e) { }
    }
    if (batchCancel) return false;
    return new Promise(resolve => {
      const dur = Math.max(0, end - start);
      // 本段文件名按记录来：时间码 = 入点时间码，备注 = 该条记录备注
      fileOverride = { tc: tc || '', time: start, note: note || '' };
      let settled = false, guardStop = null, guardGiveUp = null;
      // 收尾统一清理兜底定时器：定时器若不清，会在几十秒后误杀后续片段的录制
      // （表现为批量录制中某一段「提前结束」，此前为偶发）
      const done = ok => {
        if (settled) return;
        settled = true;
        clearTimeout(guardStop); clearTimeout(guardGiveUp);
        fileOverride = null;   // 本段已结束，别再影响后续命名
        resolve(ok && !batchCancel);
      };
      state.inPoint = start; state.outPoint = end;
      recStopTarget = end;
      const waiter = waitRecFinished();
      waiter.then(ok => done(ok));
      // 兜底 1：区间时长 + 30s 仍在录制 → 强制停止（编码卡死等异常）
      guardStop = setTimeout(() => { if (recordingInternal && !settled) { try { stopRecording(); } catch (e) { } } }, dur * 1000 + 30000);
      // 兜底 2：再过 15s 仍未收到录制结束通知 → 放弃本段，避免整批卡死
      guardGiveUp = setTimeout(() => done(false), dur * 1000 + 45000);
      // atIn 成立 → 播放到出点自动停止。
      // toggleRecording 现在是 async（起录前要 await「H.264 能不能编」的探测），
      // 所以起录成功的判定必须等它 resolve 之后再做
      const afterStart = () => {
        if (settled || batchCancel) return;
        if (!recordingInternal) {
          // 起录失败（视频还在加载等）：稍等再试一次，仍失败才算这段失败
          setTimeout(() => {
            if (settled || batchCancel) return;
            Promise.resolve(toggleRecording()).then(() => {
              if (settled || batchCancel) return;
              if (!recordingInternal) { done(false); return; }
              recStopTarget = end; state.outPoint = end; recAutoStop = true;
            }).catch(() => { if (!settled) done(false); });
          }, 500);
          return;
        }
        // 强化自动停止目标：atIn 判定受帧对齐 / 播放器 seek 影响，未命中时会退回
        // 日志片段匹配（可能匹配到别的出点）或完全不自动停止；批量录制必须严格停在
        // 本段出点，因此启动后统一以本段 end 为准
        recStopTarget = end;
        state.outPoint = end;
        recAutoStop = true;
      };
      Promise.resolve(toggleRecording()).then(afterStart).catch(() => { if (!settled) done(false); });
    });
  }
  async function batchRun(items, mode) {
    if (batchRunning) { mgpToast('批量任务进行中，请稍候', true); return { ok: false, reason: 'busy' }; }
    if (!Array.isArray(items) || !items.length) return { ok: false, reason: 'empty' };
    batchRunning = true; batchCancel = false; recAbort = false;
    batchState = { busy: true, i: -1, total: items.length, mode: mode === 'shot' ? 'shot' : 'rec' };
    // 快照当前打点状态：批量录制会临时改写入点 / 出点，结束后恢复，避免污染用户状态
    const savedIn = state.inPoint, savedOut = state.outPoint, savedMark = state.markTime;
    let done = 0, failed = 0, cancelled = false;
    const kind = mode === 'shot' ? '截图' : '录制';
    // 批量录制：预热编码器探测（第一次开录不用再等探测完成），并让浏览器提前缓冲第一段
    if (mode !== 'shot' && video && video.videoWidth) {
      try { probeH264(video.videoWidth, video.videoHeight, FPS > 0 ? FPS : 25); } catch (e) { }
    }
    try {
      for (let i = 0; i < items.length; i++) {
        if (batchCancel) break;
        const it = items[i] || {};
        batchState.i = i;   // 面板轮询到这个值就高亮第 i 条
        const label = (i + 1) + '/' + items.length;
        // 单条失败不得中断整批：任何异常只记为失败，继续处理后续条目
        try {
          if (mode === 'shot') {
            // 批量截图只适用于标记点：取该标记点时刻
            const t = it.time != null ? it.time : it.start;
            if (t == null || !isFinite(t)) { failed++; continue; }
            mgpToast('批量截图 ' + label + ' · Esc 取消', true);
            const landed = await seekExact(t, { attempts: 4, toleranceFrames: 1.25 });
            if (batchCancel) break;
            if (!landed.ok) { failed++; await delay(150); continue; }   // 定位不准：不出图，记失败
            const okShot = await shotOnce(t, it.note, it.tc);
            if (batchCancel) break;   // 取消：本条不计入成功 / 失败
            okShot ? done++ : failed++;
            await delay(250);
          } else {
            // 批量录制只适用于片段：入点 → 出点
            const s = it.start, e2 = it.end;
            if (s == null || e2 == null || !isFinite(s) || !isFinite(e2) || !(e2 > s)) { failed++; continue; }
            mgpToast('批量录制 ' + label + ' · Esc 取消', true);
            // 录制只要求入点大致对上（容差 8 帧、多试两次）：录制的出点由 recStopTarget 精确停止，
            // 入点差一两帧不该把整段丢掉 —— 之前这里会「自动跳过片段」，是用户报的问题
            const landed = await batchSeekRecord(s);
            if (batchCancel) break;
            // 偏差小（一两帧 / 播放器吸附）→ 照录；偏差大到画面已经不是这一段（>3.6s）
            // → 才记失败，避免产出内容对不上的废文件
            if (!landed.ok && (landed.bestFrames || 0) > 90) {
              failed++;
              try { mgpToast('本条定位偏差过大，已跳过（' + Math.round(landed.bestFrames) + ' 帧）', true); } catch (e) { }
              await delay(150);
              continue;
            }
            if (!landed.ok && (landed.bestFrames || 0) > 0) {
              try { mgpToast('本条入点偏差约 ' + Math.round(landed.bestFrames || 0) + ' 帧，继续录制', true); } catch (e) { }
            }
            const okRec = await recordSegment(s, e2, it.note, it.tc);
            if (batchCancel) break;   // 取消：本段作废，不计入成功 / 失败
            okRec ? done++ : failed++;
            await delay(400);
          }
        } catch (e) {
          failed++;
          // 异常后确保录制停下，避免本条失败把后续条目全部拖垮
          if (recordingInternal) { try { stopRecording(); } catch (e2) { } }
          await delay(200);
        }
      }
    } finally {
      cancelled = batchCancel;
      batchCancel = false; recAbort = false;
      batchRunning = false;
      batchState = { busy: false, i: -1, total: 0, mode: '' };
      recStopTarget = null;
      state.inPoint = savedIn; state.outPoint = savedOut; state.markTime = savedMark;
      state.tcMode = 'live';
      saveState();
    }
    if (cancelled) {
      mgpToast('批量' + kind + '已取消 — 已完成 ' + done + ' 条'
        + (failed ? ' · 失败 ' + failed + ' 条' : ''), true);
      return { ok: false, reason: 'cancelled', done, failed };
    }
    mgpToast('批量' + kind + '完成 — 成功 ' + done + ' 条'
      + (failed ? ' · 失败 ' + failed + ' 条' : ''), true);
    return { ok: true, done, failed };
  }
  // ─── Log API (used by popup via executeScript) ───
  window.__mgpToast = mgpToast;
  // 记录定位：**优先用「指纹」（时间码 + 时刻）**，序号只作兜底。
  // 面板列表顺序可能与页面端不一致（导入 / 排序 / 其他窗口改过），按序号写会把备注写到
  // 别的记录上、或写到不存在的记录上（表现为「保存不了 / 保存了但没生效」）
  function resolveRecord(arr, type, idx, fp) {
    if (fp && typeof fp === 'object') {
      return arr.findIndex(r => {
        if (!r) return false;
        if (type === 'mk') {
          return r.tc === fp.tc && Math.abs((r.time || 0) - (fp.time || 0)) < 0.002;
        }
        return r.inTC === fp.inTC &&
          Math.abs((r.inTime || 0) - (fp.inTime || 0)) < 0.002 &&
          Math.abs((r.outTime || 0) - (fp.outTime || 0)) < 0.002;
      });
      // 给了指纹却找不到：说明这条记录已经不存在了，绝不退回序号乱写
    }
    return (idx != null && arr[idx]) ? idx : -1;
  }
  // 颜色保存：color = 单个 hex / hex 数组 / null；先校验记录与颜色，再压撤销栈
  function apiSetMarkColor(i, color, fp) {
    const at = resolveRecord(logs.marks, 'mk', i, fp);
    if (at < 0) { try { mgpToast('这条记录已不存在，请刷新面板', true); } catch (e) { } return false; }
    let list;
    if (color === null || color === undefined) list = [];
    else if (Array.isArray(color)) list = color.filter(x => typeof x === 'string' && x);
    else if (typeof color === 'string') list = [color];
    else return false;
    pushUndo('修改颜色');
    setMarkColorsOn(logs.marks[at], list);
    if (!saveLogs()) return false;
    const names = markColorsOf(logs.marks[at]).map(c => {
      const k = Object.keys(MARK_COLORS).find(k => MARK_COLORS[k] === c);
      return k ? MARK_COLOR_NAMES[k] : '自定义色';
    });
    try {
      mgpToast(names.length > 1 ? ('标记点颜色：' + names.join('、'))
        : (names.length === 1 ? ('标记点已设为 ' + names[0] + '色') : '已清除标记颜色'));
    } catch (e) { }
    return true;
  }
  window.__mgpAPI = {
    getRealtime() { return rtOn(); },
    setRealtime(on) { return setRtTime(on); },
    getLogs() { return JSON.parse(JSON.stringify(logs)); },
    logVersion() { return logSession + ':' + logRevision; },
    discardDrafts,
    hasUnsavedLogs() { return pendingLogs.has(logsKey); },
    getAutoTitle() { try { return autoTitle(); } catch (e) { return ''; } },
    getAutoGroup() { try { return autoGroup(); } catch (e) { return ''; } },
    jumpTo(t) {
      if (rtOn()) { try { mgpToast('直播模式：已停用按时间码跳转', true); } catch (e) { } return false; }
      if (!video) return false;
      // 提示在落点确定后再读：dispTime() 才是校正后的真实画面时间
      jumpAligned(t, { onDone: () => { try { mgpToast('已跳转 ' + fmtTC(dispTime())); } catch (e) { } } });
      return true;
    },
    // 撤销（Ctrl+Z / z）：面板与页面共用同一栈
    undo() { return doUndo(); },
    canUndo() { return undoStack.length; },
    // 面板导入「其他视频」的记录时，在页面撤销栈压一个标记：Z 能按顺序撤销到这次导入
    pushUndoMark(reason) { pushUndo(reason || '导入记录', true); return true; },
    removeLogs(selObj) {
      pushUndo('删除记录');
      let removed = 0;
      if (selObj && Array.isArray(selObj.inOut)) {
        [...selObj.inOut].sort((a, b) => b - a).forEach(i => {
          if (i >= 0 && i < logs.inOut.length) { logs.inOut.splice(i, 1); removed++; }
        });
      }
      if (selObj && Array.isArray(selObj.marks)) {
        [...selObj.marks].sort((a, b) => b - a).forEach(i => {
          if (i >= 0 && i < logs.marks.length) { logs.marks.splice(i, 1); removed++; }
        });
      }
      if (!saveLogs()) return 0;
      try { mgpToast('已清除 ' + removed + ' 条记录', true); } catch (e) { }
      return removed;
    },
    // 日志导入合并：按时间码去重后有序插入，返回新增条数（不弹 toast，反馈由面板显示）
    importLogs(marks, inOut) {
      pushUndo('导入记录');
      let added = 0;
      (Array.isArray(marks) ? marks : []).forEach(m => {
        if (!m) return;
        // 记录表导入只带 time（由页面按校准帧率格式化时间码），本插件导出导入带 tc
        const hasTc = !!m.tc;
        const t = (m.time != null && isFinite(m.time)) ? Number(m.time) : null;
        if (!hasTc && t == null) return;
        const tc = hasTc ? m.tc : fmtTC(t);
        if (logs.marks.some(x => x.tc === tc)) return;
        const recNew = { time: t != null ? t : 0, tc: tc, note: m.note || null, url: location.href, title: titleForLog() };
        setMarkColorsOn(recNew, Array.isArray(m.colors) ? m.colors : (m.color ? [m.color] : []));
        insertSorted(logs.marks, recNew, x => x.time != null ? x.time : 0);
        added++;
      });
      (Array.isArray(inOut) ? inOut : []).forEach(u => {
        if (!u || !u.inTC || !u.outTC) return;
        if (logs.inOut.some(x => x.inTC === u.inTC && x.outTC === u.outTC)) return;
        insertSorted(logs.inOut, {
          inTime: u.inTime != null ? u.inTime : 0,
          inTC: u.inTC, outTime: u.outTime != null ? u.outTime : 0, outTC: u.outTC,
          dur: u.dur != null ? u.dur : Math.max(0, (u.outTime || 0) - (u.inTime || 0)),
          note: u.note || null, url: location.href, title: titleForLog()
        }, x => x.inTime != null ? x.inTime : 0);
        added++;
      });
      if (added) { if (!saveLogs()) return 0; }
      else undoStack.pop();   // 一条都没新增：不要留下空快照
      return added;
    },
    // fp（可选）= 记录指纹：优先用它定位，找不到就返回 false（不按序号乱写）
    // 颜色支持多个：color = 单个 hex / hex 数组 / null（清空）
    setMarkColor(i, color, fp) { return apiSetMarkColor(i, color, fp); },
    // 面板显式一次写多个颜色（旧页面没有这个方法时面板会走兼容兜底）
    setMarkColors(i, colors, fp) { return apiSetMarkColor(i, Array.isArray(colors) ? colors : (colors ? [colors] : []), fp); },
    // 打点备注：type 为 'mk'（标记点）或 'io'（入点到出点）；note 为空则删除备注。
    // fp（可选）= 记录指纹，优先用它定位（面板与页面顺序不一致时也不会写错记录）
    setNote(type, idx, note, fp) {
      const arr = type === 'io' ? logs.inOut : logs.marks;
      const at = resolveRecord(arr, type, idx, fp);
      if (at < 0) { try { mgpToast('这条记录已不存在，请刷新面板', true); } catch (e) { } return false; }
      pushUndo('修改备注');
      if (note === undefined || note === null || String(note).trim() === '') delete arr[at].note;
      else arr[at].note = String(note);
      if (!saveLogs()) return false;
      return true;
    },
    // v2.0 标题重命名：写入 mpp_titles（custom 标记），并同步更新已有记录的标题字段
    setTitle(t) {
      pushUndo('重命名');
      const clean = String(t || '').trim();
      let titles = {};
      try { titles = JSON.parse(localStorage.getItem('mpp_titles') || '{}') || {}; } catch (e) { }
      const key = videoKey();
      if (!clean) {
        const cur = titles[key];
        if (cur) { delete cur.custom; cur.title = autoTitle() || pageTitle(); cur.group = autoGroup() || cur.group || ''; }
        localStorage.setItem('mpp_titles', JSON.stringify(titles));
        const restored = autoTitle() || pageTitle();
        for (const row of [...logs.marks, ...logs.inOut]) row.title = restored;
        if (!saveLogs()) return false;
      } else {
        const prevT = titles[key] || {};
        titles[key] = { title: clean, url: location.href, custom: true, group: autoGroup() || prevT.group || '' };
        localStorage.setItem('mpp_titles', JSON.stringify(titles));
        logs.marks.forEach(m => { m.title = clean; });
        logs.inOut.forEach(u => { u.title = clean; });
        if (!saveLogs()) return false;
      }
      return true;
    },
    copyTC(t) {
      const c = fmtTC(t, true).replace(/:/g, '');
      navigator.clipboard.writeText(c).then(() => mgpToast('已复制时间码 ( ' + c + ' )')).catch(() => mgpToast('已复制时间码'));
      return true;
    },
    copyLink(link) {
      navigator.clipboard.writeText(link).then(() => mgpToast('已复制链接')).catch(() => mgpToast('已复制链接'));
      return true;
    },
    clearAll() {
      pushUndo('清空记录');
      try {
        localStorage.removeItem(LOGS_KEY);
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem('mpp_titles');
        discardDrafts();
        logsSavedAt = 0;
        logs = { inOut: [], marks: [] };
        logsSig = logsSignature();
        logRevision++;
        lastLogOutTime = null;
        state.inPoint = null; state.outPoint = null; state.markTime = null;
        window.__mgp_logs = logs;
        try { mgpToast('已清除所有记录', true); } catch (e) { }
        return true;
      } catch (e) { return false; }
    },
    // 网页全屏切换：进入返回 true，退出返回 false
    toggleWebFs() {
      return webFsActive ? exitWebFs() : enterWebFs();
    },
    // 面板用：当前播放时刻（{sec, tc}）——「把这条时间码改成当前播放的时间码」用。
    // 与打点记录完全同源：sec 是画面时间（用于定位），tc 是按当前模式显示的时间码
    nowTime() {
      const sec = dispTime();
      return { sec: sec, tc: recTC(sec), rt: rtOn() };
    },
    // 颜色查找表：Q 键同款入口（面板 / 自检脚本用）——调用一次 = 循环到下一档
    toggleLut() { return toggleLut(); },
    lutMode() { return lutMode; },
    setLutMode(mode) { return setLutMode(mode); },
    lutState() {
      if (!window.MPGLut) return { available: false, webFs: webFsActive, mode: lutMode };
      const d = window.MPGLut._debug();
      return { available: true, on: d.on, id: d.id, lutSize: d.lutSize, frames: d.frames,
        mode: lutMode, label: lutModeLabel(), modes: LUT_MODES.slice(),
        catalog: window.MPGLut.ids, webFs: webFsActive,
        layout: window.MPGLut.layoutInfo ? window.MPGLut.layoutInfo() : null };
    },
    // 诊断：时间码相关的实时读数（自检脚本用；面板不用）
    frameDebug() {
      return {
        dispTime: dispTime(),
        lastFrameMediaTime: lastFrameMediaTime,
        currentTime: video ? video.currentTime : 0,
        paused: video ? video.paused : true,
        rate: video ? (video.playbackRate || 1) : 1,
        fps: FPS,
        frameTime: frameTimeNow(),
        frameLag: frameLag,
        frameBasisExact: frameBasisExact,
        ptsOffset: ptsOffset,
        annTC: annTC,                       // 标注图右上角嵌入的时间码（校准后的最终值）
        lastCaptureTC: lastCaptureTC,       // 最近一次截图解析出的时间码
        calibrating: calibRunning,
        displayQuantum: displayQuantum,
        perfNow: performance.now()
      };
    },
    // 面板编辑记录时间码：type 'mk'|'io'，field 'time'|'in'|'out'，sec 为新秒数
    // fp（可选）= 记录指纹，优先用它定位（面板与页面顺序不一致时也不会改错记录）
    setTime(type, idx, field, sec, fp) {
      const arr = type === 'io' ? logs.inOut : logs.marks;
      const at = resolveRecord(arr, type, idx, fp);
      if (at < 0 || typeof sec !== 'number' || !isFinite(sec) || sec < 0) return false;
      pushUndo('编辑时间码');
      const rec = arr[at];
      const t = sec;
      if (type === 'mk') {
        // 直播模式下时间码显示的是系统时间，这里也按同一口径写，避免列表里口径不一致
        rec.time = t; rec.tc = rtOn() ? recTC(t) : fmtTC(t);
      } else if (field === 'in') {
        rec.inTime = t; rec.inTC = fmtTC(t);
        rec.dur = Math.max(0, (rec.outTime || 0) - t);
      } else if (field === 'out') {
        rec.outTime = t; rec.outTC = fmtTC(t);
        rec.dur = Math.max(0, t - (rec.inTime || 0));
      } else {
        return false;
      }
      // 时间码变化后按时间重新排序，保持列表先后顺序一致
      if (type === 'io') logs.inOut.sort((a, b) => (a.inTime != null ? a.inTime : 0) - (b.inTime != null ? b.inTime : 0));
      else logs.marks.sort((a, b) => (a.time != null ? a.time : 0) - (b.time != null ? b.time : 0));
      if (!saveLogs()) return false;
      try { mgpToast('已更新时间码 ( ' + fmtTC(t) + ' )'); } catch (e) { }
      return true;
    },
    // 批量截图 / 录制（面板勾选记录后按 S / R 调用；截图只传标记点，录制只传片段）
    batchRun(items, mode) {
      return batchRun(items, mode === 'rec' ? 'rec' : 'shot');
    },
    // 面板按 Esc 取消批量任务（焦点在面板窗口时页面收不到 Esc）
    batchCancel() { return cancelBatch(); },
    batchBusy() { return batchRunning; },
   // 批量进度（面板用于高亮 / 自动滚动）
   batchState() { return { busy: batchState.busy, i: batchState.i, total: batchState.total, mode: batchState.mode }; },
    // 录制编码器诊断：档位 / 实际 mime / 是否已降到 WebM
    encoderInfo() {
      const profile = recProfileSetting();
      return {
        profile: profile,
        mime: recChosenMime || '',
        actualProfile: recProfileOf(recChosenMime),
        webmForced: !!recWebmForced,
        retryStage: recRetryStage,
        safeMode: recSafeMode,
        bytes: recChunkBytes
      };
    }
  };
})();
