/* 芒着拉片 · 侧边栏（上下堆叠 + 自动刷新） */
'use strict';

(async function setup() {
  MPP.init({
    mkList: '#mk-list',
    ioList: '#io-list',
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

  MPP.load(true);
  setInterval(() => { if (!document.hidden) MPP.load(false); }, 1000);
})();
