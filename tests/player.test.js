const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const src = fs.readFileSync('content/control-bar.js', 'utf8');
const panel = fs.readFileSync('panel-core.js', 'utf8');

function fixture() {
  const disk = new Map(), messages = [], timers = new Map();
  let serial = 0;
  const noop = () => {};
  const element = () => ({ style: {}, appendChild: noop, addEventListener: noop });
  const vi = { video: { vid: '11', partName: '节目 第1期' }, clip: { clipName: '节目' } };
  const document = {
    title: '节目 第1期 - 芒果TV', addEventListener: noop, createElement: element,
    head: element(), body: element(), getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [{ textContent: JSON.stringify({ '@type': 'VideoObject', name: '节目 第1期' }) }]
  };
  const ctx = vm.createContext({
    document, URL, AbortController, location: new URL('https://www.mgtv.com/b/9/11.html'),
    history: { pushState: noop, replaceState: noop }, addEventListener: noop,
    __NUXT__: { state: { todos: { VIDEOINFO: vi } } }, postMessage: d => messages.push(d),
    localStorage: { getItem: k => disk.get(k) ?? null, setItem: (k,v) => disk.set(k,v), removeItem: k => disk.delete(k) },
    sessionStorage: { getItem: k => disk.get('session:'+k), setItem: (k,v) => disk.set('session:'+k,v), removeItem: k => disk.delete('session:'+k) },
    performance: { now: () => 100 }, setInterval: noop, clearInterval: noop,
    setTimeout(fn, delay) { timers.set(++serial, {fn, delay}); return serial; },
    clearTimeout: id => timers.delete(id)
  });
  ctx.window = ctx;
  const run = code => vm.runInContext(code,ctx);
  run(src.replace(/\}\)\(\);\s*$/, 'window.evaluate = code => eval(code); })();'));
  run(panel.slice(panel.indexOf('  function fnGetLogs('),panel.indexOf('  function fnRemove(')));
  const tick = delay => {
    const job = [...timers].find(([,x]) => x.delay === delay);
    assert.ok(job, 'missing timer ' + delay);
    timers.delete(job[0]); job[1].fn();
  };
  return {ctx, disk, messages, tick, vi, api: ctx.__mgpAPI, exec: ctx.evaluate};
}

test('SPA navigation ignores stale JSON-LD and repairs early marks', () => {
  const {ctx, api, exec, tick, disk} = fixture();
  assert.match(api.getAutoTitle(), /第1期/);
  ctx.location.pathname = '/b/9/22.html';
  ctx.history.pushState();
  assert.doesNotMatch(api.getAutoTitle(), /第1期/);
  exec("logs.marks.push({tc:'00000100',time:1,title:titleForLog()}); saveLogs()");
  ctx.document.title = '节目 第2期 - 芒果TV';
  tick(120);
  assert.match(api.getLogs().marks[0].title, /第2期/);
  assert.match(JSON.parse(disk.get('mpp_titles'))['id:9_22'].title, /第2期/);
  api.setTitle('自定义');
  tick(300);
  assert.equal(ctx.fnGetLogs().title, '自定义');
});

test('quota failure retains draft, suppresses history and retries', () => {
  const {ctx, api, exec, tick, disk, messages} = fixture();
  const write = ctx.localStorage.setItem;
  ctx.localStorage.setItem = () => { throw Error('quota'); };
  assert.equal(exec("logs.marks.push({tc:'00000100',time:1}); saveLogs()"), false);
  assert.equal(api.hasUnsavedLogs(), true);
  assert.equal(messages.length, 0);
  exec('loadLogs()');
  assert.equal(api.getLogs().marks.length, 1);
  ctx.localStorage.setItem = write;
  tick(2500);
  assert.equal(api.hasUnsavedLogs(), false);
  assert.equal(JSON.parse(disk.get('mpp_logs'))['id:9_11'].marks.length, 1);
  assert.equal(messages.length, 1);
});

test('corrupt storage and concurrent edits are never overwritten', () => {
  for (const raw of ['{', '{"id:9_11":{"marks":[],"inOut":[],"savedAt":123}}']) {
    const {disk, exec} = fixture();
    disk.set('mpp_logs', raw);
    assert.equal(exec("logs.marks.push({tc:'00000001'}); saveLogs()"), false);
    assert.equal(disk.get('mpp_logs'), raw);
  }
});

test('unchanged panel poll skips log copy but refreshes title', () => {
  const {ctx, exec} = fixture();
  const res = ctx.fnGetLogs();
  assert.equal(ctx.fnGetLogs(res.version).unchanged, true);
  exec("logs.marks.push({tc:'00000001'}); saveLogs()");
  assert.equal(ctx.fnGetLogs(res.version).logs.marks.length, 1);
});

test('first seek rejects old frame and corrects a one-frame miss', () => {
  const {ctx, exec, tick} = fixture();
  ctx.v = new EventTarget();
  Object.assign(ctx.v, { duration: 80, readyState: 4, pause(){this.paused=true;}, currentTime: 2 });
  exec('video=v; lastFrameInfo={mediaTime:2,submittedAt:99}; jumpAligned(10,{noUndo:true})');
  ctx.v.dispatchEvent(new Event('seeked'));
  tick(20);
  assert.equal(ctx.v.currentTime,10.018);
  exec('lastFrameInfo={mediaTime:9.96,submittedAt:101}');
  tick(30);
  assert.ok(Math.abs(ctx.v.currentTime - 10.058) < 1e-6);
  ctx.v.dispatchEvent(new Event('seeked'));
  exec('lastFrameInfo={mediaTime:10,submittedAt:102}');
  tick(20); tick(220);
  assert.equal(exec('dispTime()'),10);
});

test('rapid episode changes ignore stale metadata and isolate undo', () => {
  const {ctx, vi, exec, api, tick} = fixture();
  api.setTitle('自定义第一集');
  ctx.location.pathname = '/b/9/22.html';
  ctx.history.pushState();
  ctx.location.pathname = '/b/9/33.html';
  ctx.history.replaceState();
  vi.video = {vid:'33',partName:'第3期'};
  tick(120);
  assert.equal(api.getAutoTitle(), '节目 第3期');
  assert.equal(exec('undoStack.length'), 0);
  ctx.location.pathname = '/b/9/11.html';
  ctx.history.pushState();
  assert.equal(ctx.fnGetLogs().title, '自定义第一集');
});

test('a superseded seek cannot run after loading finishes', () => {
  const {ctx, exec} = fixture();
  ctx.v = new EventTarget();
  Object.assign(ctx.v, {readyState:0,duration:60,currentTime:0,pause(){this.paused=true;}});
  exec('video=v; jumpAligned(3,{noUndo:true}); jumpAligned(7,{noUndo:true})');
  assert.equal(ctx.v.currentTime, 0);
  ctx.v.readyState = 4;
  ctx.v.dispatchEvent(new Event('loadeddata'));
  assert.ok(Math.abs(ctx.v.currentTime - 7.018) < 1e-6);
});

test('known PTS bias is applied once and reset on episode change', () => {
  const {ctx,exec,tick} = fixture();
  ctx.v = new EventTarget();
  Object.assign(ctx.v, {readyState:4,duration:60,currentTime:0,pause(){this.paused=true;}});
  exec('video=v; ptsOffset=0.08; ptsHist.push(2,2,2); jumpAligned(3,{noUndo:true})');
  assert.ok(Math.abs(ctx.v.currentTime - 3.018) < 1e-6);
  ctx.v.dispatchEvent(new Event('seeked'));
  exec('lastFrameInfo={mediaTime:3.08,submittedAt:110}');
  tick(20); tick(220);
  assert.equal(exec('dispTime()'),3);
  exec('resetFrameTracking()');
  assert.equal(exec('ptsOffset'),0);
  assert.equal(exec('lastFrameInfo'),null);
});
