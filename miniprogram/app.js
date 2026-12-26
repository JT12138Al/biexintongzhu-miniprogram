'use strict';

// 如果你创建了多个云开发环境，在这里填入对应的环境 ID；留空则使用默认环境
const CLOUD_ENV_ID = '';

App({
  globalData: {
    cloudReady: false,
    cloudEnvId: CLOUD_ENV_ID,
    openid: '',
    nickname: ''
  },

  onLaunch() {
    this.initCloud();
    try {
      const savedName = wx.getStorageSync('bxtz_nickname');
      if (savedName) this.globalData.nickname = savedName;
    } catch (_) {}
  },

  initCloud() {
    if (!wx.cloud) {
      this.globalData.cloudReady = false;
      return;
    }
    try {
      const opts = { traceUser: true };
      if (CLOUD_ENV_ID) opts.env = CLOUD_ENV_ID;
      wx.cloud.init(opts);
      this.globalData.cloudReady = true;
    } catch (err) {
      console.warn('[别信同桌] 云开发初始化失败，将仅开放单人试玩:', err);
      this.globalData.cloudReady = false;
    }
  }
});
