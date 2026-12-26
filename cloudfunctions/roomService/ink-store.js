'use strict';

const crypto = require('crypto');

// 笔迹和操作共用私有集合。笔迹没有 at / seatId，阶段汇总不会读到它。
// 以内容生成不可变引用，两个并发 tick 不会互相覆盖。
function createInkStore(actions) {
  const caches = new WeakMap();

  function cacheFor(match) {
    if (!caches.has(match)) caches.set(match, new Map());
    return caches.get(match);
  }

  async function snapshot(match, secret) {
    const cache = cacheFor(match);
    const writes = [];
    const refs = new Map();
    function pack(ink) {
      if (!Array.isArray(ink) || !ink.length) return ink;
      if (refs.has(ink)) return refs.get(ink);
      const strokes = JSON.stringify(ink);
      const hash = crypto.createHash('sha256')
        .update(secret._id + ':' + secret.version + ':' + strokes).digest('hex');
      const ref = { inkId: 'I' + hash.slice(0, 30), length: ink.length };
      refs.set(ink, ref);
      if (!cache.has(ref.inkId)) {
        cache.set(ref.inkId, ink);
        writes.push(actions.doc(ref.inkId).set({
          data: { kind: 'ink', roomId: secret._id, version: secret.version, expiresAt: secret.expiresAt, strokes }
        }));
      }
      return ref;
    }

    const picture = ({ ink, ...meta }) => ({ ...meta, ink: pack(ink) });
    const state = match.toState();
    state.chains = match.chapter === 1 ? (state.chains || []).map(c => ({
      ...c,
      ink1: pack(c.ink1),
      ink2: pack(c.ink2)
    })) : [];
    state.gallery = state.gallery.map(picture);
    state.reel = state.reel.map(picture);
    state.frames = state.frames.map(f => ({ ...f, pic: picture(f.pic) }));
    state.highlights = state.highlights.map(picture);
    await Promise.all(writes);
    return state;
  }

  async function unpack(match, ink) {
    if (!ink || !ink.inkId) return ink;
    const cache = cacheFor(match);
    const id = ink.inkId;
    if (!cache.has(id)) {
      cache.set(id, actions.doc(id).get().then(res => {
        const lines = JSON.parse(res.data.strokes);
        if (!Array.isArray(lines) || lines.length !== ink.length) throw Error('画作数据不完整');
        return lines;
      }));
    }
    return cache.get(id);
  }

  // 传画接龙阶段切换仅检查画作长度或复制引用，无需提前展开笔迹。
  async function beforeAdvance() {}

  // 先生成脱敏视图，再按需读取可见画作。广播时同一幅画只加载一次。
  async function view(match, seatId, now) {
    const state = match.view(seatId, now);
    const singlePictures = [
      state.draw,
      state.relayGuess,
      ...(state.writes || []),
      ...(state.ballots || []),
      ...(state.highlights || [])
    ];
    await Promise.all([
      ...singlePictures.filter(Boolean).map(async pic => {
        pic.ink = await unpack(match, pic.ink);
      }),
      ...(state.art || []).map(async chain => {
        chain.ink1 = await unpack(match, chain.ink1);
        chain.ink2 = await unpack(match, chain.ink2);
      })
    ]);
    return state;
  }
  return { snapshot, beforeAdvance, view };
}

module.exports = { createInkStore };
