const { request } = require('../../lib/api');
const { apiBase, demo } = require('../../lib/config');

Page({
  data: { url: '', error: '', loading: true },

  onLoad({ id, preview }) {
    this.id = id;
    this.preview = preview === '1';
    this.load();
  },

  async load() {
    if (!/^[a-f0-9-]{36}$/.test(this.id || '')) {
      this.setData({ loading: false, error: '活动地址无效' });
      return;
    }
    this.setData({ loading: true, error: '', url: '' });
    try {
      const detail = '/api/jams/' + this.id;
      const response = this.preview
        ? await request(detail + '/page-preview', { method: 'POST' })
        : await request(detail, { publicPage: true });
      const url = this.preview ? response.url : response.pageUrl;
      if (typeof url !== 'string' || (!url.startsWith('https://') && !(demo && url.startsWith('/event-pages/')))) {
        throw new Error('活动专页暂不可用');
      }
      this.setData({ url: url.startsWith('/') ? apiBase + url : url });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  webError() { this.setData({ url: '', loading: false, error: '无法打开活动专页，请重试' }); }
});
