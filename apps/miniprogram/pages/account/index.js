const { request, token, storeToken } = require('../../lib/api');
const { demo } = require('../../lib/config');
const { displayJam } = require('../../lib/time');

const groups = [['hosted', '我发起的'], ['joined', '我参与的'], ['staff', '签到员'], ['judge', '我的评审']];

function groupJams(jams) {
  const role = (jam) => (jam.isHost ? 'hosted' : jam.isJudge ? 'judge' : jam.isStaff ? 'staff' : 'joined');
  return groups.map(([key, title]) => ({ key, title, jams: jams.filter((jam) => role(jam) === key).map(displayJam) }))
    .filter((group) => group.jams.length);
}

Page({
  data: { user: null, nickname: '', jams: [], demo, busy: false, error: '' },

  onLoad(query) { this.returnOnLogin = query.return === '1'; },

  onShow() { this.load(); },

  async load() {
    this.setData({ error: '' });
    if (!token()) {
      this.setData({ user: null, nickname: '', jams: [] });
      return;
    }
    try {
      const user = await request('/api/me');
      this.setData({ user, nickname: user.nickname });
      const jams = await request('/api/jams?mine=1');
      this.setData({ jams: groupJams(jams) });
    } catch (error) {
      if (!token()) this.setData({ user: null, nickname: '', jams: [] });
      else this.setData({ error: error.message });
    }
  },

  async login(event) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      let result;
      if (demo) {
        result = await request('/api/auth/demo', {
          method: 'POST',
          data: { preset: event.currentTarget.dataset.preset }
        });
      } else {
        const code = await new Promise((resolve, reject) => {
          wx.login({
            success(value) {
              if (value.code) resolve(value.code);
              else reject(new Error('微信未返回登录凭证'));
            },
            fail() { reject(new Error('无法发起微信登录')); }
          });
        });
        result = await request('/api/auth/wechat', { method: 'POST', data: { code } });
      }
      storeToken(result.token);
      if (this.returnOnLogin) wx.navigateBack();
      else await this.load();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  copyAccountId() { wx.setClipboardData({ data: this.data.user.id }); },

  openReview() { wx.navigateTo({ url: '/pages/review/index' }); },

  createJam() { wx.navigateTo({ url: '/pages/edit/index' }); },

  editNickname(event) { this.setData({ nickname: event.detail.value }); },

  async save() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const user = await request('/api/me', { method: 'PUT', data: { nickname: this.data.nickname } });
      this.setData({ user, nickname: user.nickname });
      wx.showToast({ title: '昵称已保存' });
    } catch (error) {
      if (!token()) this.setData({ user: null, jams: [] });
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  async logout() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      await request('/api/auth/logout', { method: 'POST' });
      storeToken('');
      await this.load();
    } catch (error) {
      if (error.status === 401) {
        storeToken('');
        await this.load();
      } else {
        this.setData({ error: error.message });
      }
    } finally {
      this.setData({ busy: false });
    }
  }
});
