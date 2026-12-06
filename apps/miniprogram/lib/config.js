const localApi = 'http://127.0.0.1:8787';
const apiBase = localApi;
const demo = apiBase === localApi && wx.getAccountInfoSync().miniProgram.envVersion === 'develop';

module.exports = { apiBase, demo };
