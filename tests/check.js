'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const clientGamePath = path.join(__dirname, '..', 'miniprogram', 'utils', 'game.js');
const cloudGamePath = path.join(__dirname, '..', 'cloudfunctions', 'roomService', 'game.js');
const Party = require(clientGamePath);
const { createHandler } = require('../cloudfunctions/roomService/service');
const { runRegression } = require('./regression');

const { Match, DEFAULT_MODE, buildSchedule, stages, pathOK, validExtra } = Party;

// ====== 1. 校验小程序端与云函数端规则引擎完全一致 ======
assert.equal(
  fs.readFileSync(clientGamePath, 'utf8'),
  fs.readFileSync(cloudGamePath, 'utf8'),
  'miniprogram/utils/game.js 与 cloudfunctions/roomService/game.js 必须完全一致'
);
console.log('[PASS] 客户端与云函数 game.js 一致性校验通过');

// ====== 2. 校验默认快闪局与加长派对局时长 ======
const sumByChapter = plan => {
  const res = [0, 0, 0];
  for (const [k, , ch] of plan) res[ch - 1] += stages[k] || 0;
  return res;
};
assert.equal(DEFAULT_MODE, 'flash', '默认模式必须为快闪局');
assert.deepEqual(sumByChapter(buildSchedule()), [146, 69, 156]);            // 默认快闪局 6分11秒
assert.deepEqual(sumByChapter(buildSchedule('flash')), [146, 69, 156]);     // 6分11秒
assert.deepEqual(sumByChapter(buildSchedule('standard')), [272, 120, 444]); // 加长派对局 13分56秒
assert.equal(stages.draw, 40);
assert.equal(stages.redraw, 30);
assert(pathOK(5, [1, 2, 6]) && !pathOK(5, [4, 3]) && !pathOK(5, [1, 5]));
assert(!validExtra([[0, 0, 999, 999, 0, 0]]));
console.log('[PASS] 默认快闪局（6分11秒）与加长派对局（13分56秒）时长及基础校验通过');

// ====== 3. 4～24 人全规模 + 序列化往返 + 三词包 + 传画接龙防剧透与计分校验 ======
const names = n => Array.from({ length: n }, (_, i) => '小伙伴' + (i + 1));
const packs = ['classic', 'office', 'campus'];

for (let n = 4; n <= 24; n++) {
  const mode = n % 2 === 0 ? 'flash' : 'standard';
  const pack = packs[n % packs.length];
  const expectedStage1Rounds = mode === 'flash' ? 1 : 2;
  const expectedStage3Rounds = mode === 'flash' ? 2 : 6;

  let game = new Match(names(n), { bots: false, mode, pack, now: 0 });

  while (game.key !== 'end') {
    // 每阶段测试一次 JSON 序列化/反序列化，确保无状态云函数完全无损恢复
    game = Match.fromState(game.toState());
    const k = game.key;
    for (const a of game.p) {
      const v = game.view(a.id, 0);
      assert.equal(v.users.length, n);
      if (k === 'draw') {
        assert.equal(v.draw.leg, 1);
        assert.notEqual(v.draw.nextUser, a.id);
        assert(!game.play(a.id, 'pass', true), '未画之前不能提前交棒');
        assert(game.play(a.id, 'ink', [[20, 20, 121, 180]]));
        assert(game.play(a.id, 'pass', true));
      }
      if (k === 'guess1') {
        const c = game.chains[a.chainGuess1];
        assert.equal(v.relayGuess.leg, 2);
        assert.notEqual(v.relayGuess.fromUser, a.id);
        assert(!('truth' in v.relayGuess) && !('truthSub' in v.relayGuess));
        assert.equal(v.relayGuess.ink.length, 1);
        assert(!game.play(a.id, 'pass', true), '未选完谁和干嘛前不能提前交棒');
        assert(game.play(a.id, 'guess', [c.truthSub, -1]));
        assert(!game.play(a.id, 'pass', true));
        assert(game.play(a.id, 'guess', [c.truthSub, c.truthAct]));
        assert(game.play(a.id, 'pass', true));
      }
      if (k === 'redraw') {
        assert.equal(v.draw.leg, 3);
        assert(!('ink1' in v.draw) && !('truth' in v.draw));
        assert(game.play(a.id, 'ink', [[30, 40, 220, 280]]));
        assert(game.play(a.id, 'pass', true));
      }
      if (k === 'guess2') {
        const c = game.chains[a.chainGuess2];
        assert.equal(v.relayGuess.leg, 4);
        assert.equal(new Set([c.drawer1, c.guesser1, c.drawer2, c.guesser2]).size, 4);
        assert(!('truth' in v.relayGuess) && !('guess1' in v.relayGuess));
        assert.equal(v.relayGuess.ink.length, 1);
        assert(game.play(a.id, 'guess', [c.guess1Sub, c.guess1Act]));
        assert(game.play(a.id, 'pass', true));
      }
      if (k === 'art') {
        assert.equal(v.art.length, 4);
        assert.equal(new Set(v.art.map(item => item.cid)).size, 4);
        assert(v.art.every(item => item.intact && item.ink1.length === 1 && item.ink2.length === 1));
        assert.equal(a.delta, 12); // 两棒画猜共 8★ + 四条链原汁原味彩蛋 4★
        assert.equal(a.a, game.round * 12);
      }
      if (k === 'split') {
        assert.equal(game.p.filter(x => !x.team).length, Math.ceil(n / 2));
      }
      if (k === 'signal') {
        assert.notEqual(a.left, a.id);
        assert.notEqual(a.right, a.id);
        if (a.team) {
          assert(v.send.title);
          assert(game.play(a.id, 'code', [1]));
          assert(!game.play(a.id, 'code', [1, 2, 3]));
        } else {
          const b = v.board;
          assert(!game.play(a.id, 'trap', b.start));
          assert(game.play(a.id, 'trap', b.stars[0]));
        }
      }
      if (k === 'lock') {
        if (a.team) {
          const src = game.p[a.left];
          assert.deepEqual(v.read.code, [1]);
          assert.equal(new Set(v.read.options).size, 4);
          assert(game.play(a.id, 'answer', v.read.options.indexOf(src.puzzle[0])));
        } else {
          assert(!('mine' in v.board));
          assert(!game.play(a.id, 'steps', [v.board.start]));
          assert(game.play(a.id, 'steps', [v.board.stars[0]]));
        }
      }
      if (k === 'duel') {
        assert.equal(a.delta, a.team ? 4 : 2);
      }
      if (k === 'merge') {
        assert.equal(new Set(game.p.map(x => x.seed)).size, n);
        assert(a.seed > 0 && a.seed <= n && a.f >= 0 && a.f <= 3);
      }
      if (k === 'show') {
        assert.equal(v.writes.length, 2);
        assert(!game.play(a.id, 'line', [0, '超'.repeat(25)]));
        for (const i of [0, 1]) {
          assert(game.play(a.id, 'line', [i, '测试' + a.id]));
          assert(v.writes[i].ink.length > 0);
        }
        assert(game.play(a.id, 'boost', 0));
      }
      if (k === 'hide') {
        assert.equal(new Set([...a.writes, ...a.ballots]).size, 4);
        for (const i of [0, 1]) {
          assert(!('writers' in v.ballots[i]));
          assert(!v.ballots[i].lines.includes('测试' + a.id));
          const f = game.frames[a.ballots[i]];
          assert(game.play(a.id, 'ballot', [i, f.order.indexOf(f.judges.indexOf(a.id))]));
        }
      }
      if (k === 'stop') {
        assert.equal(a.delta, 3);
        for (const q of v.writes) assert.deepEqual(q.tally, [1, 1]);
      }
    }
    assert(!game.play(0, 'bogus', 0));
    game.tick(game.until);
  }

  for (const a of game.p) {
    assert.equal(a.a, expectedStage1Rounds * 12);
    assert.equal(a.f, a.start + expectedStage3Rounds * 3);
  }

  const endView = game.view(0, 0);
  assert(endView.awards.length >= 2, '终局应生成趣味奖项');
  assert(endView.highlights.length >= 1 && endView.highlights.length <= 3, '终局应提取高光名画');

  // 全员静默挂机至结束不报错
  const totalMs = mode === 'flash' ? 371000 : 836000;
  const silent = new Match(names(n), { bots: false, mode, pack, now: 0 });
  silent.tick(totalMs);
  assert.equal(silent.key, 'end');
  for (const a of silent.p) {
    assert.equal(a.a, 0);
    assert.equal(a.f, a.start);
  }
}

// 额外校验：传画半路跑偏时的部分命中计分与「带偏大师」统计
{
  const m = new Match(['甲', '乙', '丙', '丁'], { bots: false, mode: 'flash', now: 0 });
  m.advance(10000); // draw
  for (const a of m.p) assert(m.play(a.id, 'ink', [[10, 10, 200, 200]]));
  m.advance(50000); // guess1: 全部只猜对主体、动作故意跑偏
  for (const a of m.p) {
    const c = m.chains[a.chainGuess1];
    assert(m.play(a.id, 'guess', [c.truthSub, (c.truthAct + 1) % 8]));
  }
  m.advance(70000); // redraw
  for (const a of m.p) assert(m.play(a.id, 'ink', [[20, 20, 300, 300]]));
  m.advance(100000); // guess2: 全部照第 3 棒准确猜出
  for (const a of m.p) {
    const c = m.chains[a.chainGuess2];
    assert(m.play(a.id, 'guess', [c.guess1Sub, c.guess1Act]));
  }
  m.advance(118000); // art
  for (const a of m.p) {
    // leg1 主体各+1（draw1 +1, guess1 +1），leg2 全对各+2（draw2 +2, guess2 +2），首尾不一致无彩蛋 -> 6★
    assert.equal(a.delta, 6);
    assert.equal(a.stat.drifted, 1);
  }
  assert(m.chains.every(c => !c.intact && c.leg1Hits === 1 && c.leg2Hits === 2));
  assert(m.computeAwards().some(aw => aw.title === '带偏大师'));
}
console.log('[PASS] 4～24 人（快闪/加长双模式 + 三词包 + 传画接龙防剧透、跑偏计分与彩蛋）全部通过');

// ====== 4. 微信云开发 roomService 完整集成测试（模拟云数据库 + 鼓声加速 + 全员交棒提前推进） ======
function createMockDb() {
  const store = new Map();
  const getCol = name => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  };
  const clone = v => JSON.parse(JSON.stringify(v));

  const matchFilter = (doc, filter) =>
    Object.entries(filter).every(([k, v]) => doc[k] === v);

  return {
    _store: store,
    async runTransaction(fn) { return fn(this); },
    collection(name) {
      const col = getCol(name);
      return {
        doc(id) {
          return {
            async get() {
              const found = col.get(id);
              if (!found) throw new Error('document not found');
              return { data: clone(found) };
            },
            async set({ data }) {
              col.set(id, Object.assign({ _id: id }, clone(data)));
              return { stats: { updated: 1 } };
            },
            async update({ data }) {
              const cur = col.get(id);
              if (!cur) return { stats: { updated: 0 } };
              col.set(id, Object.assign(cur, clone(data)));
              return { stats: { updated: 1 } };
            }
          };
        },
        where(filter) {
          let orderField = null;
          let orderDir = 'asc';
          let maxLimit = 100;
          const query = {
            orderBy(field, dir = 'asc') {
              orderField = field;
              orderDir = dir;
              return query;
            },
            limit(n) {
              maxLimit = n;
              return query;
            },
            async get() {
              let list = [];
              for (const doc of col.values()) {
                if (matchFilter(doc, filter)) list.push(clone(doc));
              }
              if (orderField) {
                list.sort((a, b) =>
                  orderDir === 'desc' ? b[orderField] - a[orderField] : a[orderField] - b[orderField]
                );
              }
              return { data: list.slice(0, maxLimit) };
            },
            async update({ data }) {
              let updated = 0;
              for (const [id, doc] of col.entries()) {
                if (matchFilter(doc, filter)) {
                  col.set(id, Object.assign(doc, clone(data)));
                  updated++;
                }
              }
              return { stats: { updated } };
            }
          };
          return query;
        }
      };
    }
  };
}

async function testCloudService() {
  let fakeNow = 1700000000000;
  const mockDb = createMockDb();
  const mockCloud = {
    openapi: {
      security: {
        async msgSecCheck({ content }) {
          if (String(content).includes('违禁词')) {
            return { result: { suggest: 'risky' } };
          }
          return { result: { suggest: 'pass' } };
        }
      }
    }
  };
  const handle = createHandler({ db: mockDb, _: {}, cloud: mockCloud, nowFn: () => fakeNow });

  // 敏感昵称被拦截
  const badCreate = await handle({ action: 'create', name: '违禁词测试' }, { openid: 'u0' });
  assert.equal(badCreate.ok, false);

  // 1. 房主建房（不传 mode 时默认快闪局）
  const created = await handle({ action: 'create', name: '房主甲', pack: 'office' }, { openid: 'u0' });
  assert.equal(created.ok, true);
  assert.equal(created.state.mode, 'flash', '新建房间默认应为快闪局');
  assert.match(created.code, /^\d{6}$/);
  const { roomId, code } = created;

  // 2. 其他玩家加入 + 重复昵称拦截 + 踢人 + 新人补入
  const dupJoin = await handle({ action: 'join', code, name: '房主甲' }, { openid: 'u1' });
  assert.equal(dupJoin.ok, false);

  const j1 = await handle({ action: 'join', code, name: '乙' }, { openid: 'u1' });
  const j2 = await handle({ action: 'join', code, name: '丙' }, { openid: 'u2' });
  const jTemp = await handle({ action: 'join', code, name: '路人' }, { openid: 'u_kick' });
  assert(j1.ok && j2.ok && jTemp.ok);

  const kickRes = await handle({ action: 'kick', roomId, targetSeatId: 3 }, { openid: 'u0' });
  assert.equal(kickRes.ok, true);
  const kickedView = mockDb._store.get('room_views').get(jTemp.viewId);
  assert.equal(kickedView.kicked, true);

  const j3 = await handle({ action: 'join', code, name: '丁' }, { openid: 'u3' });
  assert.equal(j3.ok, true);
  assert.equal(j3.seatId, 3);

  // 校验公开 rooms 文档绝不泄露 openid
  const pubLobby = mockDb._store.get('rooms').get(roomId);
  assert(!JSON.stringify(pubLobby).includes('u0'), '公开 rooms 集合不得包含任何 openid');

  // 3. 开局
  const started = await handle({ action: 'start', roomId }, { openid: 'u0' });
  assert.equal(started.ok, true);
  assert.equal(started.state.k, 'open');

  // 4. 推进到 draw，测试 4 人并发提交画作无互相覆盖
  fakeNow = started.state.until + 10;
  const tickResults = await Promise.all(
    ['u0', 'u1', 'u2', 'u3'].map(openid => handle({ action: 'tick', roomId, version: started.version }, { openid }))
  );
  assert.equal(tickResults.filter(r => r.advanced).length, 1, '并发 tick 只能有且仅有一个请求真正推进阶段');
  for (const r of tickResults) assert.equal(r.state.k, 'draw');

  const drawAt = tickResults[0].state.at;
  const origDrawUntil = tickResults[0].state.until;
  const drawActs = await Promise.all(
    ['u0', 'u1', 'u2', 'u3'].map((openid, idx) =>
      handle(
        {
          action: 'act',
          roomId,
          version: started.version,
          at: drawAt,
          op: 'ink',
          value: [[10 + idx * 10, 20, 200, 300]]
        },
        { openid }
      )
    )
  );
  for (const r of drawActs) {
    assert.equal(r.ok, true);
    assert.equal(r.state.draw.ink.length, 1);
  }

  // 校验掉线重连能完整恢复刚才画的笔迹
  const rejoined = await handle({ action: 'join', roomId, name: '随便' }, { openid: 'u2' });
  assert.equal(rejoined.ok, true);
  assert.equal(rejoined.rejoined, true);
  assert.equal(rejoined.state.draw.ink[0][0], 30);

  // 5. 测试击鼓传花「过半交棒鼓声催促 + 全员交棒立刻推进」
  fakeNow += 5000; // 还剩 ~35 秒
  const p0 = await handle({ action: 'act', roomId, version: started.version, at: drawAt, op: 'pass', value: true }, { openid: 'u0' });
  const p1 = await handle({ action: 'act', roomId, version: started.version, at: drawAt, op: 'pass', value: true }, { openid: 'u1' });
  assert.equal(p0.ok, true);
  assert.equal(p1.ok, true);
  assert.equal(p1.state.passStats.readyCount, 2);
  assert.equal(p1.state.hurried, false, '刚到一半（2/4）尚未触发鼓声催促');
  assert.equal(p1.state.until, origDrawUntil);

  // 第 3 人交棒（3/4 过半）：触发鼓声加速，剩余时间压缩至 12 秒！
  const p2 = await handle({ action: 'act', roomId, version: started.version, at: drawAt, op: 'pass', value: true }, { openid: 'u2' });
  assert.equal(p2.ok, true);
  assert.equal(p2.state.passStats.readyCount, 3);
  assert.equal(p2.state.hurried, true, '超过一半（3/4）应触发鼓声催促');
  assert.equal(p2.state.until, fakeNow + 12000, '画画阶段鼓声催促应将剩余时间压至 12 秒');
  const pubHurried = mockDb._store.get('rooms').get(roomId);
  assert.equal(pubHurried.readyCount, 3);
  assert.equal(pubHurried.hurried, true);

  // 第 4 人交棒（4/4 全员交棒）：无需等倒计时结束，立刻推进至 guess1！
  fakeNow += 2000;
  const p3 = await handle({ action: 'act', roomId, version: started.version, at: drawAt, op: 'pass', value: true }, { openid: 'u3' });
  assert.equal(p3.ok, true);
  assert.equal(p3.advanced, true, '全员交棒后应立刻推进下一棒');
  assert.equal(p3.state.k, 'guess1');
  assert.equal(p3.state.until, fakeNow + stages.guess1 * 1000, '提前推进后新阶段应从当前时刻获得完整计时');

  for (const openid of ['u0', 'u1', 'u2', 'u3']) {
    const st = await handle({ action: 'getState', roomId }, { openid });
    assert.equal(st.state.k, 'guess1');
    assert.equal(st.state.relayGuess.ink.length, 1, '每个人的画作都必须在进入 guess1 后完整保留');
  }

  // 测试公开 rooms 不含私密内容
  const pubPlaying = mockDb._store.get('rooms').get(roomId);
  assert(!('chains' in pubPlaying) && !('matchState' in pubPlaying));

  // 测试实时弹幕
  const reactRes = await handle({ action: 'react', roomId, reactionId: 'lol' }, { openid: 'u3' });
  assert.equal(reactRes.ok, true);
  assert.equal(mockDb._store.get('rooms').get(roomId).reactions.length, 1);

  // 推进到第三关 show，校验自定义配文敏感词过滤
  let curState = p3.state;
  while (curState.k !== 'show') {
    fakeNow = curState.until + 10;
    const tr = await handle({ action: 'tick', roomId, version: started.version }, { openid: 'u0' });
    curState = tr.state;
  }
  const badCaption = await handle(
    { action: 'act', roomId, version: started.version, at: curState.at, op: 'line', value: [0, '包含违禁词的句子'] },
    { openid: 'u0' }
  );
  assert.equal(badCaption.ok, false);

  const okCaption = await handle(
    { action: 'act', roomId, version: started.version, at: curState.at, op: 'line', value: [0, '打工人精神状态良好'] },
    { openid: 'u0' }
  );
  assert.equal(okCaption.ok, true);
  assert.equal(okCaption.state.writes[0].line, '打工人精神状态良好');

  // 推进至终局并回大厅
  fakeNow += 1000 * 60 * 20;
  const endRes = await handle({ action: 'tick', roomId, version: started.version }, { openid: 'u2' });
  assert.equal(endRes.state.k, 'end');
  assert(endRes.state.highlights.length >= 1);

  const resetRes = await handle({ action: 'reset', roomId, version: started.version }, { openid: 'u0' });
  assert.equal(resetRes.ok, true);
  assert.equal(resetRes.state.lobby, true);
  assert.equal(resetRes.state.users.length, 4);

  // 6. 测试单人房主开启 fillBots：单人画完交棒立刻切下一棒 + 离线跨阶段恢复外置机器人画作
  const solo = await handle({ action: 'create', name: '独狼房主', mode: 'flash', fillBots: true }, { openid: 'solo0' });
  const soloStart = await handle({ action: 'start', roomId: solo.roomId }, { openid: 'solo0' });
  assert.equal(soloStart.ok, true);
  assert.equal(soloStart.state.users.length, 4);
  assert.equal(soloStart.state.users.filter(u => u.bot).length, 3);

  fakeNow = soloStart.state.until;
  const soloDraw = await handle({ action: 'tick', roomId: solo.roomId }, { openid: 'solo0' });
  assert.equal(soloDraw.state.k, 'draw');

  // 离线直接跨过 draw + guess1 + redraw -> 进入 guess2，检查机器人画作仍可正常读取
  fakeNow = soloDraw.state.until + (stages.guess1 + stages.redraw) * 1000 + 10;
  const caughtUp = await handle({ action: 'getState', roomId: solo.roomId }, { openid: 'solo0' });
  assert.equal(caughtUp.state.k, 'guess2');
  assert(Array.isArray(caughtUp.state.relayGuess.ink) && caughtUp.state.relayGuess.ink.length > 0);
  assert.equal(caughtUp.viewId, solo.viewId);

  // 单人补位场景下，房主在 guess2 猜完并点交棒应立刻推进到 art
  const sg = await handle(
    { action: 'act', roomId: solo.roomId, version: soloStart.version, at: caughtUp.state.at, op: 'guess', value: [0, 0] },
    { openid: 'solo0' }
  );
  assert.equal(sg.ok, true);
  const sp = await handle(
    { action: 'act', roomId: solo.roomId, version: soloStart.version, at: caughtUp.state.at, op: 'pass', value: true },
    { openid: 'solo0' }
  );
  assert.equal(sp.ok, true);
  assert.equal(sp.advanced, true);
  assert.equal(sp.state.k, 'art');

  console.log('[PASS] 云函数 roomService 全生命周期、过半鼓声加速、全员交棒推进、内容安全、断线重连与隐私隔离测试通过');
}

function validateProjectFiles() {
  const root = path.join(__dirname, '..');
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, out);
      else out.push(p);
    }
    return out;
  };
  let js = 0, json = 0, wxml = 0;
  for (const f of walk(root)) {
    if (f.endsWith('.json')) {
      JSON.parse(fs.readFileSync(f, 'utf8'));
      json++;
    } else if (f.endsWith('.js')) {
      new Function(fs.readFileSync(f, 'utf8'));
      js++;
    } else if (f.endsWith('.wxml')) {
      const s = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
      const stack = [];
      const re = /<(\/)?([a-zA-Z0-9-]+)(?:[^"'>]|"[^"]*"|'[^']*')*>/g;
      let m;
      while ((m = re.exec(s))) {
        const [full, closing, tag] = m;
        if (full.endsWith('/>')) continue;
        if (closing) {
          const top = stack.pop();
          assert.equal(top, tag, 'WXML 标签不匹配：' + f + ' 期望 </' + top + '> 实际 </' + tag + '>');
        } else {
          stack.push(tag);
        }
      }
      assert.equal(stack.length, 0, 'WXML 存在未闭合标签：' + f + ' -> ' + stack.join(', '));
      wxml++;
    }
  }
  console.log(`[PASS] 静态语法校验通过（${js} 个 JS、${json} 个 JSON、${wxml} 个 WXML）`);
}

validateProjectFiles();
testCloudService().then(() => runRegression(createMockDb)).catch(err => {
  console.error('[FAIL]', err);
  process.exitCode = 1;
});
