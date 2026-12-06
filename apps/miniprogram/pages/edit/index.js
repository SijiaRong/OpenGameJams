const { request, requireLogin } = require('../../lib/api');
const { chinaParts, fromChina } = require('../../lib/time');

Page({
  data: {
    id: '', title: '', description: '', venue: '',
    startDate: '', startTime: '', endDate: '', endTime: '',
    loading: false, blocked: false, saving: false, error: ''
  },

  async onLoad({ id }) {
    if (!id) return;
    this.setData({ id, loading: true });
    wx.setNavigationBarTitle({ title: '编辑活动' });
    try {
      const jam = await request('/api/jams/' + id);
      if (!jam.isHost) throw new Error('仅发起人可编辑活动');
      const start = chinaParts(jam.startsAt);
      const end = chinaParts(jam.endsAt);
      this.setData({
        title: jam.title, description: jam.description, venue: jam.venue,
        startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time
      });
    } catch (error) {
      this.setData({ error: error.message, blocked: true });
    } finally {
      this.setData({ loading: false });
    }
  },

  change(event) {
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value });
  },

  async save() {
    if (this.data.saving || !requireLogin()) return;
    this.setData({ saving: true, error: '' });
    try {
      const { id, title, description, venue, startDate, startTime, endDate, endTime } = this.data;
      const jam = await request('/api/jams' + (id ? '/' + id : ''), {
        method: id ? 'PUT' : 'POST',
        data: {
          title, description, venue,
          startsAt: fromChina(startDate, startTime),
          endsAt: fromChina(endDate, endTime)
        }
      });
      if (id) wx.navigateBack();
      else wx.redirectTo({ url: '/pages/jam/index?id=' + jam.id });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ saving: false });
    }
  }
});
