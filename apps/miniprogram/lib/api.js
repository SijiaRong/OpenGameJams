const { apiBase } = require('./config');
const SESSION_KEY = 'game-jam-session:' + apiBase;

function token() {
  return wx.getStorageSync(SESSION_KEY) || '';
}

function storeToken(value) {
  if (value) wx.setStorageSync(SESSION_KEY, value);
  else wx.removeStorageSync(SESSION_KEY);
}

function request(path, { method = 'GET', data, publicPage = false } = {}) {
  const session = token();
  return new Promise((resolve, reject) => {
    const header = { 'content-type': 'application/json' };
    if (session) header.Authorization = 'Bearer ' + session;
    wx.request({
      url: apiBase + path,
      method,
      data,
      header,
      timeout: 12000,
      success(response) {
        const status = response.statusCode;
        if (status >= 200 && status < 300) return resolve(response.data);
        if (status === 401 && session && !path.startsWith('/api/auth/')) {
          const current = token();
          if (current === session) storeToken('');
          if (publicPage && current === session) return resolve(request(path));
        }
        const error = new Error(response.data?.message || '请求失败，请重试');
        error.status = status;
        reject(error);
      },
      fail() { reject(new Error('无法连接服务，请检查网络或 API 地址')); }
    });
  });
}

function requireLogin() {
  if (token()) return true;
  wx.navigateTo({ url: '/pages/account/index?return=1' });
  return false;
}

module.exports = { request, token, storeToken, requireLogin };
