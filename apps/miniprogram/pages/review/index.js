const { request } = require('../../lib/api');
const { displayJam } = require('../../lib/time');

Page({
  data: { items: [], loading: true, error: '' },
  async onShow() {
    this.setData({ loading: true, error: '' });
    try {
      const items = await request('/api/jams?mode=review');
      this.setData({ items: items.map(displayJam) });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  }
});
