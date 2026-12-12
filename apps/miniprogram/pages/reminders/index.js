const { request, requireLogin } = require('../../lib/api');
const { chinaDateTime } = require('../../lib/time');

const labels = {
  pending: '已订阅', sending: '发送中', sent: '微信已受理', failed: '发送失败', expired: '已过期'
};

Page({
  data: { info: null, busy: false, error: '' },

  onLoad({ id }) {
    this.path = '/api/jams/' + id + '/reminders';
    wx.hideShareMenu();
  },

  onShow() { if (!this.data.busy) this.refresh(); },

  async refresh(data) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const info = await request(this.path, data ? { method: 'POST', data } : { publicPage: true });
      info.reminders = info.reminders.map(item => ({
        ...item, status: labels[item.state] || '未订阅', time: chinaDateTime(item.at),
        dueText: Date.parse(item.due) < Date.now() ? '尽快发送' : chinaDateTime(item.due) + ' 发送'
      }));
      this.setData({ info });
    } catch (err) {
      this.setData({ error: err.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  reload() { this.refresh(); },

  cancel(event) {
    this.refresh({ action: 'cancel', kind: event.currentTarget.dataset.kind });
  },

  subscribe(event) {
    if (this.data.busy || !requireLogin()) return;
    if (!wx.requestSubscribeMessage) {
      this.setData({ error: '当前微信不支持订阅消息，请升级微信。' });
      return;
    }
    const kind = event.currentTarget.dataset.kind;
    const templateId = this.data.info.templateId;
    this.setData({ busy: true, error: '' });
    wx.requestSubscribeMessage({
      tmplIds: [templateId],
      success: result => {
        this.setData({ busy: false });
        if (result[templateId] === 'accept') {
          this.refresh({ action: 'subscribe', kind, templateId, accepted: true });
        } else {
          this.setData({ error: '未授权此次提醒，仍可正常参赛。' });
        }
      },
      fail: () => this.setData({ busy: false, error: '无法订阅，请检查微信消息设置。' })
    });
  }
});
