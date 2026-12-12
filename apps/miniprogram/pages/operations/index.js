const { request, requireLogin } = require('../../lib/api');
const { chinaDateTime, chinaParts, fromChina } = require('../../lib/time');

Page({
  data: { info: null, busy: false, error: '', order: [], remaining: [], dirty: false },

  onLoad({ id }) {
    this.path = '/api/jams/' + id + '/operations';
    this.refresh();
  },

  onUnload() { clearTimeout(this.expiry); },

  async onPullDownRefresh() {
    try { await this.refresh(); }
    finally { wx.stopPullDownRefresh(); }
  },

  async refresh(data) {
    if (this.data.busy || (data && !requireLogin())) return;
    this.setData({ busy: true, error: '' });
    try {
      const info = await request(this.path, data ? { method: 'POST', data } : { publicPage: true });
      info.program = info.program.map(slot => ({ ...slot, time: chinaDateTime(slot.startsAt) }));
      info.tickets = info.tickets.map(ticket => ({
        ...ticket, label: ticket.kind === 'participant' ? '参赛' : '观众',
        time: ticket.checkedInAt ? chinaDateTime(ticket.checkedInAt) : ''
      }));
      this.setData({ info });
      this.hideExpired();
      if (info.isHost && (!this.data.dirty || data?.action === 'schedule')) {
        this.setData({ ...chinaParts(info.startsAt), minutes: String(info.minutes), dirty: false });
        this.setOrder(info.program, false);
      }
      if (data) {
        const titles = { scan: '签到成功', issue: '已生成签到码', schedule: '排期已更新' };
        wx.showToast({ title: titles[data.action], icon: 'success' });
      }
    } catch (error) {
      this.setData({ error: error.message });
      wx.showToast({ title: error.message, icon: 'none' });
    } finally {
      this.setData({ busy: false });
    }
  },

  hideExpired() {
    clearTimeout(this.expiry);
    const now = Date.now();
    let next = Infinity;
    const tickets = this.data.info.tickets.map(ticket => {
      if (!ticket.image) return ticket;
      const left = Date.parse(ticket.expiresAt) - now;
      if (left <= 0) return { ...ticket, image: '' };
      next = Math.min(next, left);
      return ticket;
    });
    this.setData({ 'info.tickets': tickets });
    if (Number.isFinite(next)) this.expiry = setTimeout(() => this.hideExpired(), next);
  },

  issue(event) { this.refresh({ action: 'issue', kind: event.currentTarget.dataset.kind }); },

  scan() {
    wx.scanCode({
      onlyFromCamera: true, scanType: ['qrCode'],
      success: ({ result }) => this.refresh({ action: 'scan', code: result }),
      fail: ({ errMsg }) => {
        if (!errMsg.includes('cancel')) this.setData({ error: '扫码失败，请检查相机权限或返回活动页手动签到' });
      }
    });
  },

  edit(event) {
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value, dirty: true });
  },

  setOrder(order, dirty = true) {
    const used = new Set(order.map(work => work.id));
    const remaining = this.data.info.available.filter(work => !used.has(work.id));
    this.setData({ order, remaining, dirty });
  },

  add(event) {
    this.setOrder([...this.data.order, this.data.remaining[event.currentTarget.dataset.index]]);
  },

  move(event) {
    const { index, remove } = event.currentTarget.dataset;
    const order = this.data.order.slice();
    const [work] = order.splice(index, 1);
    if (!remove) order.splice(index - 1, 0, work);
    this.setOrder(order);
  },

  publish() {
    const { order, date, time, minutes } = this.data;
    wx.showModal({
      title: order.length ? '发布演示排期' : '撤下演示排期',
      content: '操作后将立即更新公开排期。是否继续？',
      success: ({ confirm }) => {
        if (confirm) this.refresh({
          action: 'schedule', workIds: order.map(work => work.id),
          startsAt: fromChina(date, time), minutes: Number(minutes)
        });
      }
    });
  }
});
