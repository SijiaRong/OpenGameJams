const { request, requireLogin } = require('../../lib/api');
const { displayJam } = require('../../lib/time');

Page({
  data: { jams: [], loading: true, error: '' },

  onShow() { this.load(); },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const jams = await request('/api/jams', { publicPage: true });
      this.setData({ jams: jams.map(displayJam) });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  openSponsors() { wx.navigateTo({ url: '/pages/sponsors/index' }); },

  openAccount() { wx.navigateTo({ url: '/pages/account/index' }); },

  createJam() {
    if (requireLogin()) wx.navigateTo({ url: '/pages/edit/index' });
  }
});
