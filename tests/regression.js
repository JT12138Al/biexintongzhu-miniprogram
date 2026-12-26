'use strict';

const assert = require('node:assert/strict');
const { Match } = require('../miniprogram/utils/game');
const { createHandler } = require('../cloudfunctions/roomService/service');
const cloud = require('../miniprogram/utils/cloud');
const turn = () => new Promise(resolve => setImmediate(resolve));

async function testHome() {
  const saved = new Map();
  const nav = [];
  const app = { globalData: { nickname: '小明' } };
  const original = cloud.callRoom;
  let home;
  global.getApp = () => app;
  global.Page = def => {
    home = def;
    home.setData = patch => Object.assign(home.data, patch);
  };
  global.wx = {
    cloud: {},
    setStorageSync: (key, value) => saved.set(key, value),
    getStorageSync: key => saved.get(key),
    navigateTo: ({ url }) => nav.push(url)
  };
  try {
    require('../miniprogram/pages/home/home');
    home.onLoad();
    assert(!home.data.cloudReady);
    assert.equal(home.data.gameMode, 'flash', '首页试玩默认应为快闪局');
    home.onFlip();
    assert(!home.data.revealed);
    const tap = dataset => ({ currentTarget: { dataset } });
    home.onTogglePractice();
    home.onSelectMode(tap({ mode: 'standard' }));
    home.onSelectPack(tap({ pack: 'office' }));
    home.onSizeChange({ detail: { value: 20 } });
    home.onStartDemo(tap({ jump: '4' }));
    assert.match(nav.pop(), /mode=demo&size=24&jump=4&gameMode=standard&pack=office/);
    app.globalData.cloudReady = true;
    home.onShow();
    assert(home.data.cloudReady);
    const calls = [];
    cloud.callRoom = async (action, payload) => {
      calls.push({ action, ...payload });
      return { ok: true, roomId: 'R_Test', code: '123456', viewId: 'V_Test' };
    };
    await home.onCreateRoom();
    assert.deepEqual(calls[0], { action: 'create', name: '小明', mode: 'flash', pack: 'classic' });
    home.onShow();
    home.onRejoin();
    assert.equal(nav.length, 2);
    assert.equal(nav[1], nav[0]);
    home.onToggleJoin();
    home.onCodeInput({ detail: { value: '12a34567' } });
    await home.onJoinRoom();
    assert.deepEqual(calls[1], { action: 'join', name: '小明', code: '123456' });
    assert.match(nav.pop(), /mode=cloud&roomId=R_Test/);
    console.log('[PASS] 首页离线练习、联机默认快闪配置、回座与六位房号加入');
  } finally {
    cloud.callRoom = original;
    delete global.wx;
    delete global.getApp;
    delete global.Page;
  }
}

async function testRoomPage(createMockDb) {
  const db = createMockDb();
  const handle = createHandler({ db });
  const room = await handle({ action: 'create', name: '甲' }, { openid: 'a' });
  const original = { ...cloud };
  let page, push, pushPub;
  const calls = [];
  const app = { globalData: { nickname: '乙' } };
  global.getApp = () => app;
  global.wx = { setStorageSync() {}, showToast() {}, vibrateShort() {} };
  global.Page = def => {
    page = def;
    page.setData = patch => Object.assign(page.data, patch);
  };
  try {
    require('../miniprogram/pages/room/room');
    cloud.callRoom = (action, payload) => {
      calls.push(action);
      return handle({ action, ...payload }, { openid: 'b' });
    };
    cloud.watchView = (_, cb) => {
      push = cb.onState;
      return { close() {} };
    };
    cloud.watchRoomPublic = (_, cb) => {
      pushPub = cb.onPublic;
      return { close() {} };
    };
    page.onLoad({ mode: 'cloud', roomId: room.roomId, code: room.code });
    page.onShow();
    await turn();
    assert.deepEqual(calls, ['getState']);
    assert(page.data.needJoin && !page.data.fatalError);
    await page.onConfirmJoin();
    assert(page._clockTimer && page.data.vm.lobby);
    assert.equal(page.data.vm.mode, 'flash');
    const clock = page._clockTimer;
    page.onShow();
    await turn();
    assert.equal(page._clockTimer, clock);

    // 模拟传画接龙阶段：连点拼词、公屏鼓声催促、全员交棒提前推进
    const sent = [];
    const replies = [];
    cloud.callRoom = (action, payload) => new Promise(resolve => {
      assert.equal(action, 'act');
      sent.push({ op: payload.op, value: payload.value });
      replies.push(resolve);
    });

    const game = new Match(['a', 'b', 'c', 'd']);
    game.advance(); // draw
    const stage = (rev, user) => ({ version: 1, rev, state: game.view(user) });
    push(stage(4, 1));
    assert.equal(page.data.vm.k, 'draw');
    page.onCommitInk({ detail: { ink: [[10, 10, 120, 120]] } });
    assert.equal(page.data.vm.drawSavedCount, 1, '落笔应立即本地更新并解锁交棒按钮');
    page.onTogglePass();
    assert.equal(page.data.vm.passed, true);
    game.play(1, 'ink', [[10, 10, 120, 120]]);
    replies.shift()({ ok: true, ...stage(4, 1) });
    await turn();
    // 模拟这一棒恰好触发全员交棒提前推进到 guess1
    game.advance(); // guess1
    replies.shift()({ ok: true, advanced: true, ...stage(5, 1) });
    await turn();
    assert.equal(page.data.vm.k, 'guess1', '交棒回包带 advanced 时应立即切换下一棒');

    // 在 guess1 测试连点「谁 + 干嘛」以及公屏监听鼓声催促压缩倒计时
    const tapVal = val => ({ currentTarget: { dataset: { val } } });
    page.onPickGuessSub(tapVal(2));
    page.onPickGuessAct(tapVal(5));
    assert.equal(page.data.vm.guessComplete, true);
    assert.equal(page.data.vm.guessSub, 2);
    assert.equal(page.data.vm.guessAct, 5);
    const rushedUntil = game.until - 10000;
    pushPub({ readyAt: game.at, readyCount: 3, humanCount: 4, hurried: true, until: rushedUntil });
    assert.equal(page.data.vm.hurried, true);
    assert.equal(page._confirmed.until, rushedUntil);

    // 推进到第二关（rev 升高后应自动丢弃旧阶段待发动作）
    while (game.key !== 'signal') game.advance();
    const id = game.p.find(p => p.team === 1).id;
    const tap = val => ({ currentTarget: { dataset: { val, op: 'walk' } } });
    sent.length = 0;
    replies.length = 0;
    push(stage(8, id));
    page.onPickIcon(tap(5));
    page.onPickIcon(tap(6));
    assert.equal(page.data.vm.sendCodeCount, 2);
    assert.deepEqual(sent.map(x => x.value), [[5]]);
    game.play(id, 'code', [5]);
    replies.shift()({ ok: true, ...stage(8, id) });
    await turn();
    assert.deepEqual(sent.map(x => x.value), [[5], [5, 6]]);
    assert.equal(page.data.vm.sendCodeCount, 2);
    game.play(id, 'code', [5, 6]);
    replies.shift()({ ok: true, ...stage(8, id) });
    await turn();
    page.onUndoIcon();
    page.onPickIcon(tap(8));
    page.onUndoIcon();
    assert.deepEqual(page._rawState.send.code, [5]);
    const old = stage(8, id);
    game.advance();
    const walker = game.p.find(p => p.team === 0).id;
    push(stage(9, walker));
    replies.shift()({ ok: true, ...old });
    push(old);
    await turn();
    assert.equal(page.data.vm.k, 'lock');
    assert.equal(sent.length, 3, '旧阶段待发动作已丢弃');
    const start = game.board.start;
    page.onTapArena(tap(start + 1));
    page.onTapArena(tap(start + 5));
    assert.deepEqual(page._rawState.board.steps, [start + 1, start + 5]);
    page.onUndoStep();
    assert.equal(page.data.vm.stepsCount, 1);
    replies.shift()({ ok: false, error: '连接中断' });
    await turn();
    replies.shift()({ ok: false, error: '连接中断' });
    await turn();
    assert.equal(page.data.vm.stepsCount, 0, '请求失败后回退到云端已确认的路径');
    while (game.key !== 'show') game.advance();
    push(stage(12, id));
    assert.equal(page.data.vm.nextCard, 0);
    game.play(id, 'line', [0, '好眼熟']);
    page.acceptCloudState(stage(12, id), true);
    assert.equal(page.data.vm.nextCard, 1);
    game.play(id, 'line', [1, '再看一眼']);
    page.acceptCloudState(stage(12, id), true);
    assert.equal(page.data.vm.nextCard, -1);
    assert(page.data.vm.boostNeeded);
    game.advance();
    push(stage(13, id));
    game.play(id, 'ballot', [0, 0]);
    page.acceptCloudState(stage(13, id), true);
    assert.equal(page.data.vm.progressLabel, '已投 1 / 2');
    assert.equal(page.data.vm.nextCard, 1);
    console.log('[PASS] 分享首次入座、传画交棒推进、鼓声加速、连续点选、撤回、旧阶段回包和失败回退');
  } finally {
    if (page) page.onUnload();
    Object.assign(cloud, original);
    delete global.Page;
    delete global.wx;
    delete global.getApp;
  }
}

async function testSnapshots(createMockDb) {
  let now = 1700000000000;
  let checkDelay = 0;
  const db = createMockDb();
  const mockCloud = { openapi: { security: { async msgSecCheck() {
    now += checkDelay;
    return { result: { suggest: 'pass' } };
  } } } };
  const handle = createHandler({ db, cloud: mockCloud, nowFn: () => now });
  const { roomId } = await handle({ action: 'create', name: '玩家0', mode: 'standard' }, { openid: 'p0' });
  const call = (action, i = 0, data = {}) => handle({ action, roomId, ...data }, { openid: 'p' + i });
  const players = Array.from({ length: 24 }, (_, i) => i);
  for (const i of players.slice(1)) assert((await call('join', i, { name: '玩家' + i })).ok);
  const started = await call('start');
  let state = started.state;
  const act = (i, op, value) => call('act', i, { at: state.at, version: started.version, op, value });
  const stroke = (id, tag) => Array.from({ length: 10 }, (_, j) =>
    Array.from({ length: 80 }, (_, k) => 100 + ((k + j * 5) * 9 + id + 24 * tag) % 900));
  let peak = 0;
  let images = 0;
  const getSnapshot = () => db._store.get('room_secrets').get(roomId).matchState;
  const view = async i => {
    const res = await call('getState', i);
    assert(res.ok);
    assert(!JSON.stringify(res.state).includes('inkId'));
    return res.state;
  };

  while (state.k !== 'end') {
    const snapshot = getSnapshot();
    peak = Math.max(peak, Buffer.byteLength(JSON.stringify(snapshot)));
    if (state.k === 'draw') {
      await Promise.all(players.map(async i => assert((await act(i, 'ink', stroke(i, state.r * 2))).ok)));
      now = state.until;
      for (const delta of [0, 1000]) {
        now = state.until + delta;
        const late = await act(0, 'ink', []);
        assert(!late.ok && late.stale, '截止时刻及之后即使未 tick 也不能改画');
      }
    }
    if (state.k === 'guess1') {
      const g = state.relayGuess;
      assert.deepEqual(g.ink, stroke(g.fromUser, state.r * 2));
      assert.deepEqual((await view(0)).relayGuess.ink, g.ink);
      await Promise.all(players.map(async i => assert((await act(i, 'guess', [i % 8, (i + 1) % 8])).ok)));
    }
    if (state.k === 'redraw') {
      await Promise.all(players.map(async i => assert((await act(i, 'ink', stroke(i, state.r * 2 + 1))).ok)));
    }
    if (state.k === 'guess2') {
      const g = state.relayGuess;
      assert.deepEqual(g.ink, stroke(g.fromUser, state.r * 2 + 1));
      await Promise.all(players.map(async i => assert((await act(i, 'guess', [i % 8, (i + 2) % 8])).ok)));
    }
    if (state.k === 'art') {
      assert.equal(state.art.length, 4);
      assert(state.art.every(c => Array.isArray(c.ink1) && c.ink1.length === 10 && Array.isArray(c.ink2) && c.ink2.length === 10));
      assert.deepEqual(state.art[0].ink1, stroke(0, state.r * 2));
    }
    if (state.k === 'show') {
      assert(state.writes.every(w => Array.isArray(w.ink) && w.ink.length >= 10));
      assert((await act(0, 'line', [0, '这画眼熟'])).ok);
      now = state.until - 1;
      checkDelay = 2;
      const late = await act(0, 'line', [0, '审核超时']);
      assert(!late.ok && late.stale);
      checkDelay = 0;
    }
    if (state.k === 'hide') assert((await view(1)).ballots.every(b => b.ink.length >= 10));
    if (state.k === 'stop') {
      assert(state.writes[0].lines.includes('这画眼熟'));
      images += state.writes.length;
    }
    now = Math.max(now, state.until);
    const res = await call('tick');
    assert(res.ok && res.advanced);
    state = res.state;
  }
  assert.equal(images, 12);
  assert.equal(getSnapshot().gallery.length, 96); // 24人 × 2轮 × 2棒作画
  assert.equal(state.highlights.length, 3);
  assert(state.highlights.every(h => Array.isArray(h.ink) && h.ink.length >= 10));
  assert.deepEqual((await view(0)).highlights, state.highlights);
  assert(peak < 200000, '加长局快照应与笔迹点数解耦');
  console.log('[PASS] 截止边界、审核跨期、24 人加长局完整云端模拟、96 幅接龙画作还原与海报，快照峰值 ' + peak + ' 字节');
}

async function runRegression(createMockDb) {
  await testHome();
  await testRoomPage(createMockDb);
  await testSnapshots(createMockDb);
}
module.exports = { runRegression };
