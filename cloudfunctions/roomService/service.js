'use strict';

const crypto = require('crypto');
const Party = require('./game');
const { createInkStore } = require('./ink-store');

const { Match, DEFAULT_MODE, MODES, PACKS, PASS_STAGES, HURRY_SECONDS, REACTIONS, RANDOM_NAMES } = Party;

const ROOM_TTL_MS = 4 * 60 * 60 * 1000;
const BOT_POOL = ['阿橙(AI)', '小鱼(AI)', '丸子(AI)', '小白(AI)'];
const MAX_REACTIONS = 15;

function shortHash(str) {
  return crypto.createHash('sha1').update(String(str)).digest('hex').slice(0, 12);
}

function viewDocId(roomId, openid) {
  return roomId + '_' + shortHash(openid);
}

function randomCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function cleanName(raw) {
  return String(raw || '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .slice(0, 10);
}

function pickUniqueRandomName(existingNames) {
  const used = new Set(existingNames);
  const available = RANDOM_NAMES.filter(n => !used.has(n));
  if (available.length) {
    return available[Math.floor(Math.random() * available.length)];
  }
  return '玩家' + Math.floor(100 + Math.random() * 900);
}

function actionSlotKey(op, value) {
  if (op === 'vote' && Array.isArray(value)) return 'vote_' + value[0];
  if (op === 'line' && Array.isArray(value)) return 'line_' + value[0];
  if (op === 'ballot' && Array.isArray(value)) return 'ballot_' + value[0];
  return String(op);
}

function makeLobbyState(secret, seatId, now) {
  return {
    lobby: true,
    roomId: secret._id,
    code: secret.code,
    id: seatId,
    isHost: seatId === 0,
    mode: secret.mode,
    pack: secret.pack,
    fillBots: Boolean(secret.fillBots),
    users: secret.seats.map((s, idx) => ({
      id: idx,
      name: s.name,
      isHost: idx === 0
    })),
    now
  };
}

function makePublicRoomDoc(secret, match, now, reactions, readyCountOverride) {
  const publicSeats = secret.seats.map((s, idx) => ({
    id: idx,
    name: s.name,
    isHost: idx === 0
  }));
  const readyCount =
    typeof readyCountOverride === 'number'
      ? readyCountOverride
      : match
        ? match.passStats().readyCount
        : 0;
  return {
    code: secret.code,
    closed: Boolean(secret.closed),
    status: match ? (match.key === 'end' ? 'ended' : 'playing') : 'lobby',
    mode: secret.mode,
    pack: secret.pack,
    fillBots: Boolean(secret.fillBots),
    version: secret.version,
    rev: secret.rev,
    at: match ? match.at : -1,
    k: match ? match.key : 'lobby',
    r: match ? match.round : 0,
    ch: match ? match.chapter : 0,
    until: match ? match.until : 0,
    seatCount: secret.seats.length,
    humanCount: secret.seats.length,
    readyCount,
    readyAt: match ? match.at : -1,
    hurried: Boolean(match && match.hurried),
    seats: publicSeats,
    reactions: reactions || [],
    createdAt: secret.createdAt,
    updatedAt: now,
    expiresAt: secret.expiresAt
  };
}

function sortActions(list) {
  return list.slice().sort(
    (a, b) =>
      (a.op === 'pass' ? 1 : 0) - (b.op === 'pass' ? 1 : 0) ||
      (a.updatedAt || 0) - (b.updatedAt || 0)
  );
}

function attachPassStats(state, pub, humanCount) {
  if (state && state.passStats && pub && pub.readyAt === state.at) {
    if (typeof pub.readyCount === 'number') {
      state.passStats = { readyCount: pub.readyCount, humanCount };
    }
    if (pub.hurried && pub.until && pub.until < state.until) {
      state.until = pub.until;
      state.hurried = true;
    }
  }
  return state;
}

function createHandler({ db, _ = {}, cloud, nowFn = () => Date.now() }) {
  const roomsCol = db.collection('rooms');
  const secretsCol = db.collection('room_secrets');
  const viewsCol = db.collection('room_views');
  const actionsCol = db.collection('room_actions');
  const inkStore = createInkStore(actionsCol);

  async function checkTextSafe(text, openid) {
    const str = String(text || '').trim();
    if (!str) return true;
    if (!cloud || !cloud.openapi || !cloud.openapi.security || !cloud.openapi.security.msgSecCheck) {
      return true;
    }
    try {
      const res = await cloud.openapi.security.msgSecCheck({
        openid,
        scene: 2,
        version: 2,
        content: str
      });
      if (res && res.result && res.result.suggest === 'risky') {
        return false;
      }
      if (res && res.errCode === 87014) {
        return false;
      }
      return true;
    } catch (err) {
      if (err && (err.errCode === 87014 || err.code === 87014)) {
        return false;
      }
      // 本地模拟器或未配置开放能力时记录警告但不阻断开发测试
      console.warn('[msgSecCheck] skipped:', err && err.message ? err.message : err);
      return true;
    }
  }

  async function getSecret(roomId) {
    try {
      const res = await secretsCol.doc(roomId).get();
      return res && res.data ? res.data : null;
    } catch (_) {
      return null;
    }
  }

  async function getRoomPublic(roomId) {
    try {
      const res = await roomsCol.doc(roomId).get();
      return res && res.data ? res.data : null;
    } catch (_) {
      return null;
    }
  }

  async function writePlayerView(roomId, seat, seatId, version, rev, state, now, extraFlags = {}) {
    const id = viewDocId(roomId, seat.openid);
    await viewsCol.doc(id).set({
      data: {
        _openid: seat.openid,
        roomId,
        seatId,
        version,
        rev,
        kicked: Boolean(extraFlags.kicked),
        closed: Boolean(extraFlags.closed),
        state,
        updatedAt: now
      }
    });
    return id;
  }

  async function broadcastAllViews(secret, match, now, reactions) {
    const pub = makePublicRoomDoc(secret, match, now, reactions);
    await roomsCol.doc(secret._id).set({ data: pub });
    await Promise.all(
      secret.seats.map(async (seat, seatId) => {
        const st = match ? await inkStore.view(match, seatId, now) : makeLobbyState(secret, seatId, now);
        return writePlayerView(secret._id, seat, seatId, secret.version, secret.rev, st, now);
      })
    );
  }

  async function applyPlayerActions(match, roomId, version, at, seatId) {
    const res = await actionsCol
      .where({ roomId, version, at, seatId })
      .limit(20)
      .get();
    const list = sortActions((res && res.data) || []);
    for (const item of list) {
      match.play(item.seatId, item.op, item.value);
    }
  }

  async function applyAllStageActions(match, roomId, version, at) {
    const res = await actionsCol
      .where({ roomId, version, at })
      .limit(100)
      .get();
    const list = sortActions((res && res.data) || []);
    for (const item of list) {
      match.play(item.seatId, item.op, item.value);
    }
  }

  async function resolveRoomId(event) {
    if (event.roomId) return String(event.roomId).trim();
    const code = String(event.code || '').trim();
    if (!/^\d{6}$/.test(code)) return '';
    const res = await roomsCol
      .where({ code, closed: false })
      .orderBy('createdAt', 'desc')
      .limit(1)
      .get();
    const list = (res && res.data) || [];
    if (!list.length) return '';
    const now = nowFn();
    if (list[0].expiresAt && list[0].expiresAt <= now) return '';
    return list[0]._id;
  }

  async function createRoom(event, openid) {
    const now = nowFn();
    const rawName = cleanName(event.name);
    const name = rawName || pickUniqueRandomName([]);
    if (rawName && !(await checkTextSafe(rawName, openid))) {
      return { ok: false, error: '昵称包含敏感内容，请换一个' };
    }
    const mode = MODES[event.mode] ? event.mode : DEFAULT_MODE;
    const pack = PACKS[event.pack] ? event.pack : 'classic';
    const fillBots = Boolean(event.fillBots);

    let code = randomCode();
    for (let i = 0; i < 5; i++) {
      const exists = await roomsCol.where({ code, closed: false }).limit(1).get();
      if (!exists.data || !exists.data.length) break;
      code = randomCode();
    }

    const roomId = 'R_' + code + '_' + crypto.randomBytes(3).toString('hex');
    const secret = {
      _id: roomId,
      code,
      closed: false,
      mode,
      pack,
      fillBots,
      version: 0,
      rev: 1,
      seats: [{ openid, name }],
      matchState: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + ROOM_TTL_MS
    };

    await secretsCol.doc(roomId).set({
      data: {
        code: secret.code,
        closed: secret.closed,
        mode: secret.mode,
        pack: secret.pack,
        fillBots: secret.fillBots,
        version: secret.version,
        rev: secret.rev,
        seats: secret.seats,
        matchState: secret.matchState,
        createdAt: secret.createdAt,
        updatedAt: secret.updatedAt,
        expiresAt: secret.expiresAt
      }
    });

    await broadcastAllViews(secret, null, now, []);
    const state = makeLobbyState(secret, 0, now);
    return {
      ok: true,
      roomId,
      code,
      seatId: 0,
      viewId: viewDocId(roomId, openid),
      version: 0,
      rev: 1,
      state,
      reactions: []
    };
  }

  async function joinRoom(event, openid) {
    const now = nowFn();
    const roomId = await resolveRoomId(event);
    if (!roomId) {
      return { ok: false, error: '找不到这桌，请核对 6 位房号或重新开桌' };
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const secret = await getSecret(roomId);
      if (!secret || secret.closed || secret.expiresAt <= now) {
        return { ok: false, error: '这桌已结束或过期，请开新桌' };
      }

      // 断线重连：已在桌内直接恢复座位（即使已开局）
      const existingIdx = secret.seats.findIndex(s => s.openid === openid);
      if (existingIdx >= 0) {
        const pub = await getRoomPublic(roomId);
        const reactions = (pub && pub.reactions) || [];
        if (secret.matchState) {
          const match = Match.fromState(secret.matchState);
          await applyPlayerActions(match, roomId, secret.version, match.at, existingIdx);
          const state = attachPassStats(
            await inkStore.view(match, existingIdx, now),
            pub,
            secret.seats.length
          );
          return {
            ok: true,
            rejoined: true,
            roomId,
            code: secret.code,
            seatId: existingIdx,
            viewId: viewDocId(roomId, openid),
            version: secret.version,
            rev: secret.rev,
            state,
            reactions
          };
        }
        return {
          ok: true,
          rejoined: true,
          roomId,
          code: secret.code,
          seatId: existingIdx,
          viewId: viewDocId(roomId, openid),
          version: secret.version,
          rev: secret.rev,
          state: makeLobbyState(secret, existingIdx, now),
          reactions
        };
      }

      if (secret.matchState) {
        return { ok: false, error: '本桌已经开局，等他们打完这局再加入吧' };
      }
      if (secret.seats.length >= 24) {
        return { ok: false, error: '本桌已满 24 人' };
      }

      const rawName = cleanName(event.name);
      const name = rawName || pickUniqueRandomName(secret.seats.map(s => s.name));
      if (rawName && !(await checkTextSafe(rawName, openid))) {
        return { ok: false, error: '昵称包含敏感内容，请换一个' };
      }
      if (secret.seats.some(s => s.name === name)) {
        return { ok: false, error: '同桌已经有人叫这个名字了，换一个吧' };
      }

      const nextSeats = secret.seats.concat({ openid, name });
      const nextRev = secret.rev + 1;
      const upd = await secretsCol
        .where({ _id: roomId, rev: secret.rev })
        .update({
          data: {
            seats: nextSeats,
            rev: nextRev,
            updatedAt: now
          }
        });

      if (upd && upd.stats && upd.stats.updated === 1) {
        secret.seats = nextSeats;
        secret.rev = nextRev;
        secret.updatedAt = now;
        const pub = await getRoomPublic(roomId);
        const reactions = (pub && pub.reactions) || [];
        await broadcastAllViews(secret, null, now, reactions);
        const seatId = nextSeats.length - 1;
        return {
          ok: true,
          roomId,
          code: secret.code,
          seatId,
          viewId: viewDocId(roomId, openid),
          version: secret.version,
          rev: nextRev,
          state: makeLobbyState(secret, seatId, now),
          reactions
        };
      }
    }
    return { ok: false, error: '入座人数较多，请再点一次加入' };
  }

  async function updateConfig(event, openid) {
    const now = nowFn();
    const roomId = String(event.roomId || '');
    const secret = await getSecret(roomId);
    if (!secret || secret.closed) return { ok: false, error: '房间不存在或已关闭' };
    const seatId = secret.seats.findIndex(s => s.openid === openid);
    if (seatId !== 0) return { ok: false, error: '只有房主可以修改开局设置' };
    if (secret.matchState) return { ok: false, error: '开局后不能修改设置' };

    const mode = MODES[event.mode] ? event.mode : secret.mode;
    const pack = PACKS[event.pack] ? event.pack : secret.pack;
    const fillBots = typeof event.fillBots === 'boolean' ? event.fillBots : Boolean(secret.fillBots);
    const nextRev = secret.rev + 1;

    const upd = await secretsCol
      .where({ _id: roomId, rev: secret.rev })
      .update({
        data: { mode, pack, fillBots, rev: nextRev, updatedAt: now }
      });

    if (!upd || !upd.stats || upd.stats.updated !== 1) {
      return { ok: false, error: '状态已更新，请重试' };
    }
    secret.mode = mode;
    secret.pack = pack;
    secret.fillBots = fillBots;
    secret.rev = nextRev;
    secret.updatedAt = now;
    await broadcastAllViews(secret, null, now, []);
    return {
      ok: true,
      roomId,
      version: secret.version,
      rev: nextRev,
      state: makeLobbyState(secret, 0, now)
    };
  }

  async function kickSeat(event, openid) {
    const now = nowFn();
    const roomId = String(event.roomId || '');
    const target = Number(event.targetSeatId);
    const secret = await getSecret(roomId);
    if (!secret || secret.closed) return { ok: false, error: '房间不存在' };
    if (secret.seats.findIndex(s => s.openid === openid) !== 0) {
      return { ok: false, error: '只有房主可以移出座位' };
    }
    if (secret.matchState) return { ok: false, error: '开局后不能移出玩家' };
    if (!Number.isInteger(target) || target <= 0 || target >= secret.seats.length) {
      return { ok: false, error: '无效座位' };
    }

    const removed = secret.seats[target];
    const nextSeats = secret.seats.filter((_, i) => i !== target);
    const nextRev = secret.rev + 1;
    const upd = await secretsCol
      .where({ _id: roomId, rev: secret.rev })
      .update({ data: { seats: nextSeats, rev: nextRev, updatedAt: now } });

    if (!upd || !upd.stats || upd.stats.updated !== 1) {
      return { ok: false, error: '状态已变化，请重试' };
    }
    secret.seats = nextSeats;
    secret.rev = nextRev;
    secret.updatedAt = now;

    await writePlayerView(roomId, removed, -1, secret.version, nextRev, null, now, { kicked: true });
    await broadcastAllViews(secret, null, now, []);
    return { ok: true, version: secret.version, rev: nextRev, state: makeLobbyState(secret, 0, now) };
  }

  async function leaveRoom(event, openid) {
    const now = nowFn();
    const roomId = String(event.roomId || '');
    const secret = await getSecret(roomId);
    if (!secret || secret.closed) return { ok: true };
    const seatId = secret.seats.findIndex(s => s.openid === openid);
    if (seatId < 0) return { ok: true };
    if (secret.matchState) {
      return { ok: true, note: '本局进行中，退出页面将保留你的座位，随时可回来继续' };
    }

    const nextSeats = secret.seats.filter((_, i) => i !== seatId);
    const nextRev = secret.rev + 1;
    const closed = nextSeats.length === 0;
    const upd = await secretsCol
      .where({ _id: roomId, rev: secret.rev })
      .update({ data: { seats: nextSeats, closed, rev: nextRev, updatedAt: now } });

    if (upd && upd.stats && upd.stats.updated === 1) {
      secret.seats = nextSeats;
      secret.closed = closed;
      secret.rev = nextRev;
      if (closed) {
        await roomsCol.doc(roomId).set({
          data: makePublicRoomDoc(secret, null, now, [])
        });
      } else {
        await broadcastAllViews(secret, null, now, []);
      }
    }
    return { ok: true };
  }

  async function startMatch(event, openid) {
    const now = nowFn();
    const roomId = String(event.roomId || '');
    const secret = await getSecret(roomId);
    if (!secret || secret.closed) return { ok: false, error: '房间不存在或已关闭' };
    const seatId = secret.seats.findIndex(s => s.openid === openid);
    if (seatId !== 0) return { ok: false, error: '只有房主可以开始游戏' };
    if (secret.matchState) return { ok: false, error: '本桌已经开局' };

    const humanCount = secret.seats.length;
    if (humanCount < 4 && !secret.fillBots) {
      return { ok: false, error: '至少需要 4 位玩家（或打开「AI 补齐至 4 人」体验）' };
    }

    const names = secret.seats.map(s => s.name);
    const botIds = [];
    if (humanCount < 4 && secret.fillBots) {
      const used = new Set(names);
      let poolIdx = 0;
      while (names.length < 4) {
        let candidate = BOT_POOL[poolIdx % BOT_POOL.length];
        poolIdx++;
        if (used.has(candidate)) candidate = 'AI队友' + names.length;
        used.add(candidate);
        botIds.push(names.length);
        names.push(candidate);
      }
    }

    const match = new Match(names, {
      botIds,
      mode: secret.mode,
      pack: secret.pack,
      now
    });

    const nextVersion = secret.version + 1;
    const nextRev = secret.rev + 1;
    const matchState = match.toState();

    const upd = await secretsCol
      .where({ _id: roomId, rev: secret.rev })
      .update({
        data: {
          version: nextVersion,
          rev: nextRev,
          matchState: _.set ? _.set(matchState) : matchState,
          advancingUntil: 0,
          updatedAt: now
        }
      });

    if (!upd || !upd.stats || upd.stats.updated !== 1) {
      return { ok: false, error: '正在开局中，请稍候' };
    }

    secret.version = nextVersion;
    secret.rev = nextRev;
    secret.matchState = matchState;
    secret.updatedAt = now;

    await broadcastAllViews(secret, match, now, []);
    return {
      ok: true,
      roomId,
      version: nextVersion,
      rev: nextRev,
      state: await inkStore.view(match, 0, now)
    };
  }

  async function submitAction(event, openid) {
    const now = nowFn();
    const roomId = String(event.roomId || '');
    const secret = await getSecret(roomId);
    if (!secret || secret.closed) return { ok: false, error: '房间不存在或已关闭' };
    const seatId = secret.seats.findIndex(s => s.openid === openid);
    if (seatId < 0) return { ok: false, error: '你不在本桌中' };
    if (!secret.matchState) return { ok: false, error: '本桌尚未开局' };

    const version = Number(event.version);
    const at = Number(event.at);
    const op = event.op;
    const value = event.value;

    const expired = () => nowFn() >= secret.matchState.until;
    const tooLate = () => ({ ok: false, stale: true, error: '本阶段已结束' });
    if (expired()) return tooLate();
    if (version !== secret.version || at !== secret.matchState.at) {
      const curMatch = Match.fromState(secret.matchState);
      await applyPlayerActions(curMatch, roomId, secret.version, curMatch.at, seatId);
      return {
        ok: false,
        stale: true,
        rev: secret.rev,
        error: '本阶段已结束',
        version: secret.version,
        state: await inkStore.view(curMatch, seatId, now)
      };
    }

    // 第三关自定义配文接入微信内容安全校验
    if (op === 'line' && Array.isArray(value) && typeof value[1] === 'string') {
      const safe = await checkTextSafe(value[1], openid);
      if (!safe) {
        return { ok: false, error: '配文包含敏感内容，请换一句更有梗的' };
      }
    }

    const match = Match.fromState(secret.matchState);
    await applyPlayerActions(match, roomId, secret.version, match.at, seatId);
    const wasPassed = Boolean(match.p[seatId] && match.p[seatId].passed);
    const accepted = match.play(seatId, op, value);
    if (!accepted) {
      return { ok: false, error: '这次操作没有生效，请检查选择' };
    }
    const nowPassed = Boolean(match.p[seatId] && match.p[seatId].passed);
    const resetPassDoc = op !== 'pass' && PASS_STAGES.has(match.key) && wasPassed && !nowPassed;

    // 审核和数据库读取可能跨过截止时间，按服务端实际准入时间判断。
    if (expired()) return tooLate();
    const slotKey = actionSlotKey(op, value);
    const actionId = `${roomId}_${secret.version}_${at}_${seatId}_${slotKey}`;
    // 事务校验和 tick 的阶段锁共用同一份房间记录。提交与封盘冲突时重新判断。
    const committed = await db.runTransaction(async tx => {
      const { data: current } = await tx.collection('room_secrets').doc(roomId).get();
      const curUntil = current && current.matchState ? current.matchState.until : 0;
      if (!current || current.rev !== secret.rev || current.advancingUntil || nowFn() >= curUntil) return false;
      const ts = nowFn();
      await tx.collection('room_actions').doc(actionId).set({
        data: { roomId, version, at, seatId, op, value, expiresAt: secret.expiresAt, updatedAt: ts }
      });
      if (resetPassDoc) {
        const passId = `${roomId}_${secret.version}_${at}_${seatId}_pass`;
        await tx.collection('room_actions').doc(passId).set({
          data: { roomId, version, at, seatId, op: 'pass', value: false, expiresAt: secret.expiresAt, updatedAt: ts }
        });
      }
      return true;
    });
    if (!committed) return tooLate();

    // 击鼓传花传画阶段：统计全桌交棒进度；全员交棒立刻推进；过半交棒触发鼓声催促压缩倒计时
    if (PASS_STAGES.has(match.key) && (op === 'pass' || resetPassDoc)) {
      const passRes = await actionsCol
        .where({ roomId, version: secret.version, at, op: 'pass' })
        .limit(30)
        .get();
      const readySeats = new Set();
      for (const item of ((passRes && passRes.data) || [])) {
        if (item.value === true && item.seatId >= 0 && item.seatId < secret.seats.length) {
          readySeats.add(item.seatId);
        }
      }
      const readyCount = readySeats.size;
      const humanCount = secret.seats.length;
      if (readyCount >= humanCount) {
        return tryAdvanceStage({
          roomId,
          secret,
          match: Match.fromState(secret.matchState),
          openid,
          seatId,
          now: nowFn(),
          early: true
        });
      }

      const ts = nowFn();
      let effectiveUntil = match.until;
      let hurried = Boolean(match.hurried);
      const hurrySec = HURRY_SECONDS[match.key] || 0;
      if (humanCount >= 2 && hurrySec > 0 && readyCount > humanCount / 2) {
        const targetUntil = ts + hurrySec * 1000;
        const compressed = await db.runTransaction(async tx => {
          const { data: current } = await tx.collection('room_secrets').doc(roomId).get();
          if (!current || current.rev !== secret.rev || current.advancingUntil || !current.matchState) {
            return null;
          }
          if (current.matchState.until <= targetUntil) {
            return { until: current.matchState.until, hurried: Boolean(current.matchState.hurried) };
          }
          const nextState = { ...current.matchState, until: targetUntil, hurried: true };
          await tx.collection('room_secrets').doc(roomId).update({
            data: {
              matchState: _.set ? _.set(nextState) : nextState,
              updatedAt: ts
            }
          });
          return { until: targetUntil, hurried: true };
        });
        if (compressed) {
          effectiveUntil = compressed.until;
          hurried = compressed.hurried;
          match.until = effectiveUntil;
          match.hurried = hurried;
        }
      }

      await roomsCol.doc(roomId).update({
        data: {
          readyCount,
          humanCount,
          readyAt: at,
          until: effectiveUntil,
          hurried,
          updatedAt: ts
        }
      });
      const personalView = await inkStore.view(match, seatId, nowFn());
      personalView.passStats = { readyCount, humanCount };
      return {
        ok: true,
        roomId,
        version: secret.version,
        rev: secret.rev,
        state: personalView
      };
    }

    // 操作只回给提交者。阶段视图由广播写入，避免迟到的个人请求覆盖下一阶段。
    // 重连通过 applyPlayerActions 恢复，初次 watch 快照可能不包含本阶段已交的操作。
    const personalView = await inkStore.view(match, seatId, nowFn());
    if (PASS_STAGES.has(match.key)) {
      const pub = await getRoomPublic(roomId);
      attachPassStats(personalView, pub, secret.seats.length);
    }

    return {
      ok: true,
      roomId,
      version: secret.version,
      rev: secret.rev,
      state: personalView
    };
  }

  async function tryAdvanceStage({ roomId, secret, match, openid, seatId, now, early }) {
    // 先抢占短租约，避免 24 人同时合图、写入。执行异常时允许超时接管。
    const claim = { _id: roomId, rev: secret.rev };
    if (secret.advancingUntil !== undefined) claim.advancingUntil = secret.advancingUntil;
    else claim.advancingUntil = _.exists(false); // 兼容升级前已开局的房间
    const lease = now + 4000;
    if (secret.advancingUntil > now) return readAfterTick(roomId, openid);
    const lock = await secretsCol.where(claim).update({ data: { advancingUntil: lease } });
    if (!lock.stats || lock.stats.updated !== 1) return readAfterTick(roomId, openid);

    // 汇总截止前已提交的操作，推进一段或追上离线期间经过的阶段。
    await applyAllStageActions(match, roomId, secret.version, match.at);
    if (early) {
      if (!match.canEarlyAdvance()) {
        await secretsCol
          .where({ _id: roomId, rev: secret.rev, advancingUntil: lease })
          .update({ data: { advancingUntil: 0 } });
        const readyCount = match.passStats().readyCount;
        await roomsCol.doc(roomId).update({
          data: { readyCount, humanCount: secret.seats.length, readyAt: match.at, updatedAt: now }
        });
        const personalView = await inkStore.view(match, seatId, now);
        personalView.passStats = { readyCount, humanCount: secret.seats.length };
        return {
          ok: true,
          advanced: false,
          roomId,
          version: secret.version,
          rev: secret.rev,
          state: personalView
        };
      }
      await inkStore.beforeAdvance(match);
      match.advance(now);
    } else {
      do {
        await inkStore.beforeAdvance(match);
        match.advance(match.until);
      } while (match.key !== 'end' && match.until <= now);
    }

    const nextRev = secret.rev + 1;
    const nextMatchState = await inkStore.snapshot(match, secret);
    const upd = await secretsCol
      .where({ _id: roomId, rev: secret.rev, advancingUntil: lease })
      .update({
        data: {
          rev: nextRev,
          advancingUntil: 0,
          matchState: _.set ? _.set(nextMatchState) : nextMatchState,
          updatedAt: now
        }
      });

    if (upd && upd.stats && upd.stats.updated === 1) {
      secret.rev = nextRev;
      secret.matchState = nextMatchState;
      secret.updatedAt = now;
      const pub = await getRoomPublic(roomId);
      const reactions = (pub && pub.reactions) || [];
      await broadcastAllViews(secret, match, now, reactions);
      return {
        ok: true,
        advanced: true,
        roomId,
        version: secret.version,
        rev: nextRev,
        state: await inkStore.view(match, seatId, now)
      };
    }

    return readAfterTick(roomId, openid);
  }

  async function tickMatch(event, openid) {
    const now = nowFn();
    const roomId = String(event.roomId || '');
    const secret = await getSecret(roomId);
    if (!secret || secret.closed) return { ok: false, error: '房间不存在' };
    const seatId = secret.seats.findIndex(s => s.openid === openid);
    if (seatId < 0) return { ok: false, error: '你不在本桌中' };
    if (!secret.matchState) {
      return { ok: true, advanced: false, version: secret.version, rev: secret.rev, state: makeLobbyState(secret, seatId, now) };
    }

    const match = Match.fromState(secret.matchState);
    if (match.key === 'end' || match.until > now) {
      await applyPlayerActions(match, roomId, secret.version, match.at, seatId);
      const pub = PASS_STAGES.has(match.key) ? await getRoomPublic(roomId) : null;
      return {
        ok: true,
        advanced: false,
        version: secret.version,
        rev: secret.rev,
        state: attachPassStats(await inkStore.view(match, seatId, now), pub, secret.seats.length)
      };
    }

    return tryAdvanceStage({ roomId, secret, match, openid, seatId, now, early: false });
  }

  async function readAfterTick(roomId, openid) {
    // 正常由 watch 收到新阶段。锁仍在时短暂等待，客户端若仍在旧阶段会继续重试。
    await new Promise(resolve => setTimeout(resolve, 100));
    const fresh = await getSecret(roomId);
    const now = nowFn();
    if (!fresh || fresh.closed) return { ok: false, closed: true, error: '房间不存在' };
    const seatId = fresh.seats.findIndex(seat => seat.openid === openid);
    if (seatId < 0) return { ok: false, kicked: true, error: '你已不在本桌中' };
    if (!fresh.matchState) {
      return { ok: true, advanced: false, version: fresh.version, rev: fresh.rev, state: makeLobbyState(fresh, seatId, now) };
    }
    const freshMatch = Match.fromState(fresh.matchState);
    await applyPlayerActions(freshMatch, roomId, fresh.version, freshMatch.at, seatId);
    const pub = PASS_STAGES.has(freshMatch.key) ? await getRoomPublic(roomId) : null;
    return {
      ok: true,
      advanced: false,
      version: fresh.version,
      rev: fresh.rev,
      state: attachPassStats(await inkStore.view(freshMatch, seatId, now), pub, fresh.seats.length)
    };
  }

  async function sendReaction(event, openid) {
    const now = nowFn();
    const roomId = String(event.roomId || '');
    const reaction = REACTIONS.find(r => r.id === event.reactionId);
    if (!reaction) return { ok: false, error: '无效互动表情' };

    const secret = await getSecret(roomId);
    if (!secret || secret.closed) return { ok: false, error: '房间不存在' };
    const seatId = secret.seats.findIndex(s => s.openid === openid);
    if (seatId < 0) return { ok: false, error: '你不在本桌中' };

    const pub = await getRoomPublic(roomId);
    if (!pub) return { ok: false, error: '房间不存在' };
    const prev = Array.isArray(pub.reactions) ? pub.reactions : [];
    const item = {
      uid: now + '_' + Math.random().toString(36).slice(2, 6),
      id: reaction.id,
      emoji: reaction.emoji,
      text: reaction.text,
      from: secret.seats[seatId].name,
      ts: now
    };
    const next = prev.concat(item).slice(-MAX_REACTIONS);
    await roomsCol.doc(roomId).update({
      data: {
        reactions: next,
        updatedAt: now
      }
    });
    return { ok: true, reaction: item };
  }

  async function resetRoom(event, openid) {
    const now = nowFn();
    const roomId = String(event.roomId || '');
    const secret = await getSecret(roomId);
    if (!secret || secret.closed) return { ok: false, error: '房间不存在' };
    const seatId = secret.seats.findIndex(s => s.openid === openid);
    if (seatId !== 0) return { ok: false, error: '只有房主可以返回大厅' };
    if (!secret.matchState) {
      return { ok: true, state: makeLobbyState(secret, 0, now) };
    }

    const nextVersion = secret.version + 1;
    const nextRev = secret.rev + 1;
    const upd = await secretsCol
      .where({ _id: roomId, rev: secret.rev })
      .update({
        data: {
          version: nextVersion,
          rev: nextRev,
          matchState: null,
          updatedAt: now
        }
      });

    if (!upd || !upd.stats || upd.stats.updated !== 1) {
      return { ok: false, error: '状态已更新，请重试' };
    }
    secret.version = nextVersion;
    secret.rev = nextRev;
    secret.matchState = null;
    secret.updatedAt = now;

    await broadcastAllViews(secret, null, now, []);
    return {
      ok: true,
      roomId,
      version: nextVersion,
      rev: nextRev,
      state: makeLobbyState(secret, 0, now)
    };
  }

  async function getState(event, openid) {
    const now = nowFn();
    const roomId = String(event.roomId || '');
    const secret = await getSecret(roomId);
    if (!secret || secret.closed) return { ok: false, closed: true, error: '本桌已关闭' };
    const seatId = secret.seats.findIndex(s => s.openid === openid);
    if (seatId < 0) return { ok: false, kicked: true, error: '你已不在本桌中' };

    if (secret.matchState && secret.matchState.until <= now) {
      const m = Match.fromState(secret.matchState);
      if (m.key !== 'end') {
        const res = await tickMatch(event, openid);
        return { roomId, code: secret.code, seatId, viewId: viewDocId(roomId, openid), ...res };
      }
    }

    const pub = await getRoomPublic(roomId);
    const reactions = (pub && pub.reactions) || [];
    if (!secret.matchState) {
      return {
        ok: true,
        roomId,
        code: secret.code,
        seatId,
        viewId: viewDocId(roomId, openid),
        version: secret.version,
        rev: secret.rev,
        state: makeLobbyState(secret, seatId, now),
        reactions
      };
    }

    const match = Match.fromState(secret.matchState);
    await applyPlayerActions(match, roomId, secret.version, match.at, seatId);
    return {
      ok: true,
      roomId,
      code: secret.code,
      seatId,
      viewId: viewDocId(roomId, openid),
      version: secret.version,
      rev: secret.rev,
      state: attachPassStats(await inkStore.view(match, seatId, now), pub, secret.seats.length),
      reactions
    };
  }

  async function dispatch(event, ctx) {
    const openid = ctx && ctx.openid;
    const action = event && event.action;
    try {
      switch (action) {
        case 'create':
          return await createRoom(event, openid);
        case 'join':
          return await joinRoom(event, openid);
        case 'config':
          return await updateConfig(event, openid);
        case 'kick':
          return await kickSeat(event, openid);
        case 'leave':
          return await leaveRoom(event, openid);
        case 'start':
          return await startMatch(event, openid);
        case 'act':
          return await submitAction(event, openid);
        case 'tick':
          return await tickMatch(event, openid);
        case 'react':
          return await sendReaction(event, openid);
        case 'reset':
          return await resetRoom(event, openid);
        case 'getState':
          return await getState(event, openid);
        default:
          return { ok: false, error: '未知操作：' + String(action || '') };
      }
    } catch (err) {
      console.error('[roomService] error:', action, err);
      return { ok: false, error: '服务开小差了，请稍后再试' };
    }
  }

  return async function handle(event, ctx) {
    const result = await dispatch(event, ctx);
    // 响应时重新取时，避免把云函数读写数据库的耗时算进剩余时间。
    if (result.state) result.state.now = nowFn();
    return result;
  };
}

module.exports = {
  createHandler,
  viewDocId,
  actionSlotKey
};
