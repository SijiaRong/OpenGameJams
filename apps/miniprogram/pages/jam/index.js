const { request, requireLogin } = require('../../lib/api');
const { chinaDateTime, displayJam } = require('../../lib/time');

Page({
  data: { jam: null, loading: true, busy: false, error: '', kind: 'notice', body: '', imageUrl: '', workUrl: '' },

  onLoad({ id }) { this.id = id; },
  onShow() { this.load(); },
  async onPullDownRefresh() {
    try { await this.load(); }
    finally { wx.stopPullDownRefresh(); }
  },

  showJam(jam) {
    const updates = jam.updates.map((item) => ({ ...item, time: chinaDateTime(item.publishedAt) }));
    this.setData({ jam: { ...displayJam(jam), updates } });
  },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      this.showJam(await request('/api/jams/' + this.id, { publicPage: true }));
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  onShareAppMessage() {
    return { title: this.data.jam?.title || 'Game Jam', path: '/pages/jam/index?id=' + this.id };
  },

  copy(event) { wx.setClipboardData({ data: event.currentTarget.dataset.value }); },

  preview(event) { wx.previewImage({ urls: [event.currentTarget.dataset.url] }); },

  edit() { wx.navigateTo({ url: '/pages/edit/index?id=' + this.id }); },

  async register() {
    if (this.data.busy || !requireLogin()) return;
    this.setData({ busy: true, error: '' });
    try {
      const method = this.data.jam.registered ? 'DELETE' : 'PUT';
      this.showJam(await request('/api/jams/' + this.id + '/registration', { method }));
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  chooseKind(event) { this.setData({ kind: event.currentTarget.dataset.kind }); },

  change(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); },

  async publish() {
    if (this.data.busy || !requireLogin()) return;
    this.setData({ busy: true, error: '' });
    try {
      const { kind, body, imageUrl, workUrl } = this.data;
      this.showJam(await request('/api/jams/' + this.id + '/updates', {
        method: 'POST',
        data: { kind, body, imageUrl, workUrl }
      }));
      this.setData({ kind: 'notice', body: '', imageUrl: '', workUrl: '' });
      wx.showToast({ title: '已发布' });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  }
});
