'use strict';

const cloud = require('wx-server-sdk');
const { createHandler } = require('./service');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;
const handle = createHandler({ db, _, cloud });

exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID || (event && event._debugOpenid) || '';
  if (!openid) {
    return { ok: false, error: '无法识别微信身份，请重新打开小程序' };
  }
  return handle(event || {}, { openid, context });
};
