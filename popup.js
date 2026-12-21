/* 芒着拉片 · 日志面板（左右选项卡模式） */
'use strict';

const $ = s => document.querySelector(s);
const TAB_KEY = 'mpp_popup_tab';

MPP.init({
  mkList: '#mk-list',
  ioList: '#mk-list',      // 单列表：入点到出点复用同一列表
  cntMk: '#cnt-mk',
  cntIo: '#cnt-io',
  sumIo: '#sum-io',
  selCount: '#sel-count',
  btnSearch: '#btn-search',
  searchBar: '#search-bar',
  searchIn: '#search-in',
  searchHit: '#search-hit',
  searchClear: '#search-clear',
  searchColors: '#search-colors',
  btnAll: '#btn-all',
  btnClear: '#btn-clear',
  btnExport: '#btn-export',
  btnShortcuts: '#btn-shortcuts',
  btnSettings: '#btn-settings',
  settingsMenu: '#settings-menu',
  btnMode: '#btn-mode',
  modeMenu: '#mode-menu',
  togAvoid: '#tog-avoid',
  togPip: '#tog-pip',
  togBar: '#tog-bar',
  togRt: '#tog-rt',
  togDanmu: '#tog-danmu',
  togAll: '#tog-all',
    togAds: '#tog-ads',
  setRowAll: '#set-row-all',
  btnWebFs: '#btn-webfs',
  btnHelp: '#btn-help',
  sumSep: '#sum-sep',
  err: '#err',
  wrap: '#wrap',
  footer: 'footer',
  pageTitle: '#page-title',
  btnHistory: '#btn-history',
  historyMenu: '#history-menu',
  histList: '#hist-list',
  histImport: '#hist-import',
  histAll: '#hist-all',
  histExport: '#hist-export',
  histClear: '#hist-clear',
    histGroup: '#hist-group'
});

// ─── 选项卡切换 ─────────────────────────────
function setTab(t) {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  MPP.setTab(t);
  localStorage.setItem(TAB_KEY, t);
}

$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('.tab');
  if (b) setTab(b.dataset.tab);
});

// ─── 启动 ───────────────────────────────────
setTab(localStorage.getItem(TAB_KEY) === 'io' ? 'io' : 'mk');
MPP.load(true);
// 弹窗打开期间也保持同步（不可见时跳过）
setInterval(() => { if (!document.hidden) MPP.load(false); }, 1000);
