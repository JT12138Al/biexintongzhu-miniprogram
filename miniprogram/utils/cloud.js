'use strict';

/**
 * 微信云开发房间客户端封装
 * - 统一调用 roomService 云函数
 * - 监听 room_views/{viewId} 获取个人实时防剧透状态
 * - 监听 rooms/{roomId} 获取实时起哄弹幕
 */

function isCloudReady() {
  const app = getApp();
  return Boolean(app && app.globalData && app.globalData.cloudReady && wx.cloud);
}

async function callRoom(action, payload = {}) {
  if (!isCloudReady()) {
    return {
      ok: false,
      notConfigured: true,
      error: '尚未开通微信云开发，请先在微信开发者工具中配置 AppID 并开通云开发，或先体验单人试玩'
    };
  }
  try {
    const res = await wx.cloud.callFunction({
      name: 'roomService',
      data: Object.assign({ action }, payload)
    });
    const result = res && res.result ? res.result : { ok: false, error: '云函数未返回结果' };
    return result;
  } catch (err) {
    console.error('[cloud] callRoom failed:', action, err);
    const msg = (err && err.errMsg) || '';
    if (msg.includes('FunctionName') || msg.includes('not found') || msg.includes('-504002')) {
      return {
        ok: false,
        notConfigured: true,
        error: '云函数 roomService 尚未部署，请右键 cloudfunctions/roomService 上传并部署'
      };
    }
    if (msg.includes('collection') || msg.includes('-502005')) {
      return {
        ok: false,
        notConfigured: true,
        error: '请先在云开发控制台创建集合：rooms、room_secrets、room_views、room_actions'
      };
    }
    return { ok: false, error: '网络连接不稳定，请重试' };
  }
}

function watchView(viewId, { onState, onError }) {
  if (!isCloudReady() || !viewId) return null;
  const db = wx.cloud.database();
  return db.collection('room_views').doc(viewId).watch({
    onChange(snapshot) {
      const doc = snapshot && snapshot.docs && snapshot.docs[0];
      if (!doc) return;
      if (onState) onState(doc);
    },
    onError(err) {
      console.warn('[cloud] watchView error:', err);
      if (onError) onError(err);
    }
  });
}

function watchRoomPublic(roomId, { onPublic, onError }) {
  if (!isCloudReady() || !roomId) return null;
  const db = wx.cloud.database();
  return db.collection('rooms').doc(roomId).watch({
    onChange(snapshot) {
      const doc = snapshot && snapshot.docs && snapshot.docs[0];
      if (!doc) return;
      if (onPublic) onPublic(doc);
    },
    onError(err) {
      console.warn('[cloud] watchRoomPublic error:', err);
      if (onError) onError(err);
    }
  });
}

module.exports = {
  isCloudReady,
  callRoom,
  watchView,
  watchRoomPublic
};
