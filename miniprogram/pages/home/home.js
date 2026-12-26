'use strict';

const Party = require('../../utils/game');
const cloud = require('../../utils/cloud');
const { cat, ears } = require('../../utils/example');

const { PACKS, RANDOM_NAMES } = Party;

const AVATARS = ['🐱', '🐶', '🦊', '🐼', '🐸', '🐧', '🐰', '🐷', '🐻', '🦄'];

function pickRandomName() {
  return RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)];
}

function avatarForName(name) {
  let hash = 0;
  for (const ch of String(name || 'A')) hash = (hash * 31 + ch.charCodeAt(0)) % AVATARS.length;
  return AVATARS[Math.abs(hash) % AVATARS.length];
}

Page({
  data: {
    cloudReady: false,
    joining: false,
    practiceOpen: false,
    guideOpen: false,
    cat, ears,
    revealed: true,
    modes: [{ id: 'flash', text: '快闪局' }, { id: 'standard', text: '加长局' }],
    jumps: ['传画接龙', '三步淘金', '表情急电', '配梗决赛'],
    nickname: '',
    avatarEmoji: '🐱',
    roomCode: '',
    gameMode: 'flash',
    pack: 'classic',
    packList: Object.values(PACKS),
    sizeOptions: Array.from({ length: 21 }, (_, i) => (i + 4) + ' 人桌'),
    sizeIndex: 6,
    busy: '',
    lastRoom: null
  },

  onLoad() {
    const app = getApp();
    let nickname = (app && app.globalData && app.globalData.nickname) || '';
    if (!nickname) {
      nickname = pickRandomName();
      this.saveNickname(nickname);
    }
    this.setData({
      cloudReady: cloud.isCloudReady(),
      nickname,
      avatarEmoji: avatarForName(nickname)
    });
  },

  onShow() {
    this.setData({ cloudReady: cloud.isCloudReady() });
    this.loadLastRoom();
  },

  loadLastRoom() {
    try {
      const saved = wx.getStorageSync('bxtz_last_room');
      if (saved && saved.roomId && saved.ts && Date.now() - saved.ts < 2 * 60 * 60 * 1000) {
        this.setData({ lastRoom: saved });
      } else {
        this.setData({ lastRoom: null });
      }
    } catch (_) {
      this.setData({ lastRoom: null });
    }
  },

  saveNickname(name) {
    const app = getApp();
    if (app && app.globalData) app.globalData.nickname = name;
    try {
      wx.setStorageSync('bxtz_nickname', name);
    } catch (_) {}
  },

  onToggleJoin() {
    if (!this.data.busy) this.setData({ joining: !this.data.joining });
  },

  onFlip() {
    this.setData({ revealed: !this.data.revealed });
  },

  onTogglePractice() {
    this.setData({ practiceOpen: !this.data.practiceOpen });
  },

  onToggleGuide() {
    this.setData({ guideOpen: !this.data.guideOpen });
  },

  onNameInput(e) {
    const val = (e.detail.value || '').slice(0, 10);
    this.setData({ nickname: val, avatarEmoji: avatarForName(val) });
    this.saveNickname(val);
  },

  onRandomName() {
    const next = pickRandomName();
    this.setData({ nickname: next, avatarEmoji: avatarForName(next) });
    this.saveNickname(next);
  },

  onCodeInput(e) {
    this.setData({ roomCode: (e.detail.value || '').replace(/\D/g, '').slice(0, 6) });
  },

  onSelectMode(e) {
    this.setData({ gameMode: e.currentTarget.dataset.mode });
  },

  onSelectPack(e) {
    this.setData({ pack: e.currentTarget.dataset.pack });
  },

  onSizeChange(e) {
    this.setData({ sizeIndex: Number(e.detail.value) || 0 });
  },

  async onCreateRoom() {
    if (this.data.busy) return;
    const name = (this.data.nickname || '').trim() || pickRandomName();
    this.saveNickname(name);
    this.setData({ busy: 'create', nickname: name, avatarEmoji: avatarForName(name) });

    const res = await cloud.callRoom('create', {
      name,
      mode: 'flash',
      pack: 'classic'
    });

    this.setData({ busy: '' });
    if (!res.ok) {
      wx.showModal({
        title: res.notConfigured ? '需要开通微信云开发' : '开桌失败',
        content: res.error || '请稍后再试',
        showCancel: false
      });
      return;
    }

    try {
      wx.setStorageSync('bxtz_last_room', {
        roomId: res.roomId,
        code: res.code,
        viewId: res.viewId,
        ts: Date.now()
      });
    } catch (_) {}

    wx.navigateTo({
      url:
        '/pages/room/room?mode=cloud&roomId=' +
        encodeURIComponent(res.roomId) +
        '&code=' +
        encodeURIComponent(res.code) +
        '&viewId=' +
        encodeURIComponent(res.viewId || '')
    });
  },

  async onJoinRoom() {
    if (this.data.busy) return;
    const code = (this.data.roomCode || '').trim();
    if (!/^\d{6}$/.test(code)) {
      wx.showToast({ title: '请输入 6 位数字房号', icon: 'none' });
      return;
    }
    const name = (this.data.nickname || '').trim() || pickRandomName();
    this.saveNickname(name);
    this.setData({ busy: 'join', nickname: name, avatarEmoji: avatarForName(name) });

    const res = await cloud.callRoom('join', { code, name });
    this.setData({ busy: '' });

    if (!res.ok) {
      wx.showModal({
        title: res.notConfigured ? '需要开通微信云开发' : '加入失败',
        content: res.error || '请检查房号',
        showCancel: false
      });
      return;
    }

    try {
      wx.setStorageSync('bxtz_last_room', {
        roomId: res.roomId,
        code: res.code,
        viewId: res.viewId,
        ts: Date.now()
      });
    } catch (_) {}

    wx.navigateTo({
      url:
        '/pages/room/room?mode=cloud&roomId=' +
        encodeURIComponent(res.roomId) +
        '&code=' +
        encodeURIComponent(res.code) +
        '&viewId=' +
        encodeURIComponent(res.viewId || '')
    });
  },

  onRejoin() {
    const saved = this.data.lastRoom;
    if (!saved || !saved.roomId) return;
    wx.navigateTo({
      url:
        '/pages/room/room?mode=cloud&roomId=' +
        encodeURIComponent(saved.roomId) +
        '&code=' +
        encodeURIComponent(saved.code || '') +
        '&viewId=' +
        encodeURIComponent(saved.viewId || '')
    });
  },

  onStartDemo(e) {
    const jump = Number(e.currentTarget.dataset.jump) || 0;
    const size = this.data.sizeIndex + 4;
    wx.navigateTo({
      url:
        '/pages/room/room?mode=demo&size=' +
        size +
        '&jump=' +
        jump +
        '&gameMode=' +
        this.data.gameMode +
        '&pack=' +
        this.data.pack
    });
  },

  onShareAppMessage() {
    return {
      title: '别信同桌｜画得离谱，梗更离谱！来开一桌静音派对赛',
      path: '/pages/home/home'
    };
  }
});
