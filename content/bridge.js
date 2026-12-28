/* 芒着拉片 · 隔离世界桥（ISOLATED world）
   MAIN world 的 content script 拿不到 chrome.* API，历史索引桥必须在此运行。
   - 接收页面（MAIN world）postMessage 的 history 事件 → 写入扩展级存储
   - 站点白名单校验：仅默认白名单（芒果TV / 百度网盘）或用户「应用于当前网页」授权的站点
     才接受消息，防止任意站点页面脚本伪造历史索引污染扩展存储
   - 消息字段值校验：key / title / url / 计数长度与类型 */
(() => {
  const DEF_HOSTS = ['mgtv.com', 'pan.baidu.com'];
  function defHostOk() {
    const h = location.hostname;
    return DEF_HOSTS.some(d => h === d || h.endsWith('.' + d));
  }
  function activeHostOk(hosts) {
    return Array.isArray(hosts) && hosts.indexOf(location.hostname) !== -1;
  }
  window.addEventListener('message', e => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || !['history', 'lut', 'probeUrl', 'logWindow', 'settings'].includes(d.__mgp)) return;
    // 站点白名单校验（授权列表读扩展存储）
    chrome.storage.local.get('mpp_settings').then(({ mpp_settings }) => {
      const hosts = mpp_settings && Array.isArray(mpp_settings.activeHosts) ? mpp_settings.activeHosts : [];
      if (!defHostOk() && !activeHostOk(hosts)) return;
      if (d.__mgp === 'history') {
        if (!d.key) return;
        // 字段值校验：类型与长度限制，防伪造脏数据
        const key = String(d.key || '').slice(0, 300);
        if (!key) return;
        const title = String(d.title || '').slice(0, 200);
        const group = String(d.group || '').slice(0, 120);
        const url = String(d.url || '').slice(0, 2000);
        const marks = Number.isFinite(d.marks) ? Math.max(0, Math.min(9999, Math.floor(d.marks))) : 0;
        const inOut = Number.isFinite(d.inOut) ? Math.max(0, Math.min(9999, Math.floor(d.inOut))) : 0;
        const savedAt = Number.isFinite(d.savedAt) ? Math.min(Date.now() + 1000, Math.max(0, d.savedAt)) : 0;
        chrome.storage.local.get(['mpp_history', 'mpp_hist_gone']).then(({ mpp_history, mpp_hist_gone }) => {
          const map = (mpp_history && typeof mpp_history === 'object') ? mpp_history : {};
          const gone = (mpp_hist_gone && typeof mpp_hist_gone === 'object') ? mpp_hist_gone : {};
          const tGone = Number(gone[key] || 0);
          if (Number(map[key]?.savedAt) > savedAt) return;
          if (marks + inOut > 0) {
            // 记录是「删除之前」写的：忽略这次上报，避免被关不掉的旧标签页写回
            if (tGone && savedAt <= tGone) {
              // 这条记录是删除之前写的：拒绝，并让页面把它从本地缓存里也清掉
              try { window.postMessage({ __mgp: 'histRejected', key, savedAt }, '*'); } catch (e) { }
              return;
            }
            if (tGone && savedAt > tGone) delete gone[key];   // 删除之后又有新记录 → 解除墓碑
            const createdAt = Number.isFinite(d.createdAt) ? Math.min(Date.now() + 1000, Math.max(0, d.createdAt)) : savedAt;
            map[key] = { title, url, marks, inOut, savedAt, createdAt, group: group || (map[key] && map[key].group) || '' };
          } else {
            delete map[key];
          }
          chrome.storage.local.set({ mpp_history: map, mpp_hist_gone: gone }).catch(() => { });
        }).catch(() => { });
      } else if (d.__mgp === 'lut') {
        // 颜色查找表：MAIN world 拿不到 chrome.runtime，这里按 id 取扩展内的 .cube 文本送回去
        const LUT_FILES = {
          slog3: 'luts/slog3-sgamut3cine-to-lc709-typea.cube',
          clog3: 'luts/clog3-cinema-gamut-to-canon709.cube'
        };
        const id = String(d.name || '');
        const path = LUT_FILES[id];
        if (!path) return;
        fetch(chrome.runtime.getURL(path)).then(r => r.text()).then(text => {
          window.postMessage({ __mgp: 'lutData', name: id, text: text }, '*');
        }).catch(() => {
          window.postMessage({ __mgp: 'lutData', name: id, error: 'fetch-failed' }, '*');
        });
      } else if (d.__mgp === 'probeUrl') {
        // 页面端要一个「录制编码器安全探测页」的地址（隐藏 iframe 用，跨源 → 独立进程）
        try { window.postMessage({ __mgp: 'probeUrl', url: chrome.runtime.getURL('rec-probe.html') }, '*'); } catch (e) { }
      } else if (d.__mgp === 'logWindow') {
        // 页面端「打开日志记录」按钮：转给后台以独立窗口打开日志面板
        chrome.runtime.sendMessage({ type: 'openLogWindow' }).catch(() => { });
      } else if (d.__mgp === 'settings' && d.patch && typeof d.patch === 'object') {
        // 页面端（标注截图嵌入时间码开关等）经桥保存设置：
        // 仅接受白名单字段并强制布尔化，防页面脚本伪造设置污染扩展存储
        const ALLOWED = ['annotateTimecode'];
        const patch = {};
        ALLOWED.forEach(k => {
          if (k in d.patch) patch[k] = d.patch[k] === true;
        });
        // 录制编码器无输出时页面端自动关闭「高级录制编码/HiP」：只允许关闭，不允许页面打开
        if (d.patch.recHigh === false) patch.recHigh = false;
        if (!Object.keys(patch).length) return;
        const s = Object.assign({}, mpp_settings || {}, patch);
        chrome.storage.local.set({ mpp_settings: s }).catch(() => { });
      }
    }).catch(() => { });
  });
})();
