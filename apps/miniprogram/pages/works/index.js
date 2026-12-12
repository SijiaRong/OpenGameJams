const { request, requireLogin } = require('../../lib/api');
const { chinaDateTime } = require('../../lib/time');

const labels = { submitted: '待审核', returned: '已退回', approved: '已通过', published: '已公开' };

Page({
  data: { busy: false, ready: false, error: '', teams: [], selected: null, gallery: [], form: {} },

  onLoad({ id }) {
    this.path = '/api/jams/' + id + '/works';
    this.load();
  },

  async onPullDownRefresh() {
    try { await this.load(); }
    finally { wx.stopPullDownRefresh(); }
  },

  async load(data) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await request(this.path, data ? { method: 'POST', data } : { publicPage: true });
      this.entries = result.teams;
      const teams = result.teams.map(({ teamId, name, work }) => ({
        teamId, name, state: work ? labels[work.status] : '未交', title: work?.title || ''
      }));
      const id = this.data.selected?.teamId;
      const selected = this.entries.find(t => t.teamId === id) || (!result.isHost && this.entries[0]);
      this.setData({
        ready: true, title: result.title, teams, isHost: result.isHost,
        count: result.teams.filter(t => t.work).length,
        deadline: chinaDateTime(result.deadline), showcase: chinaDateTime(result.showcaseAt),
        closed: result.closed, showReady: result.showReady, gallery: result.gallery
      });
      this.selectTeam(selected);
      if (data) wx.showToast({ title: data.action === 'submit' ? '已收到作品' : '已更新' });
    } catch (error) {
      this.setData({ error: error.message });
      if (this.data.ready) wx.showModal({ title: '操作未完成', content: error.message, showCancel: false });
    } finally {
      this.setData({ busy: false });
    }
  },

  selectTeam(team) {
    if (!team) return this.setData({ selected: null, form: {} });
    const { history, work, ...fields } = team;
    const versions = history.map(v => ({ ...v, date: chinaDateTime(v.submittedAt) }));
    this.setData({
      selected: { ...fields, work, history: versions, state: work ? labels[work.status] : '未交' },
      form: work ? { ...work } : { consent: false }, reason: '', expanded: false
    });
  },

  choose(e) {
    if (this.data.busy) return;
    const id = e.currentTarget.dataset.id;
    this.selectTeam(this.data.selected?.teamId === id ? null : this.entries.find(t => t.teamId === id));
  },

  change(e) { this.setData({ ['form.' + e.currentTarget.dataset.field]: e.detail.value }); },
  reason(e) { this.setData({ reason: e.detail.value }); },
  toggle() { this.setData({ expanded: !this.data.expanded }); },
  copy(e) { wx.setClipboardData({ data: e.currentTarget.dataset.url }); },

  act(e) {
    if (this.data.busy || !requireLogin()) return;
    const action = e.currentTarget.dataset.action;
    const { selected, form, reason } = this.data;
    const data = { action, teamId: selected.teamId, revision: selected.work?.revision || 0 };
    if (action === 'publish') {
      wx.showModal({
        title: '公开并锁定此版本？',
        content: selected.work.title + ' 将公开展示。发布后不可再改稿或补交。',
        success: res => { if (res.confirm) this.load(data); }
      });
    } else if (action === 'submit') {
      const { title, authors, description, instructions, url, consent } = form;
      this.load({ ...data, title, authors, description, instructions, url, consent });
    } else this.load({ ...data, reason });
  }
});
