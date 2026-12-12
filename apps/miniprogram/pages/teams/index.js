const { request, requireLogin } = require('../../lib/api');
const { chinaDateTime } = require('../../lib/time');

const memberRows = members => members.map((member, key) => ({ ...member, key }));

Page({
  data: { info: null, busy: false, error: '', name: '', account: '' },

  onLoad({ id }) { this.id = id; this.setData({ jamId: id }); },
  onShow() { this.refresh(); },
  retry() { this.refresh(); },
  async onPullDownRefresh() {
    try { await this.refresh(); }
    finally { wx.stopPullDownRefresh(); }
  },

  async refresh(data) {
    if (this.data.busy || !requireLogin()) return;
    this.setData({ busy: true, error: '' });
    try {
      const info = await request('/api/jams/' + this.id + '/teams', data ? { method: 'POST', data } : {});
      if (info.isHost) {
        info.unassigned = info.unassigned.map((nickname, key) => ({ key, nickname }));
        info.teams.forEach(team => { team.members = memberRows(team.members); });
      } else if (info.team) {
        info.team.members = memberRows(info.team.members);
      }
      this.setData({
        info, starts: chinaDateTime(info.startsAt), deadline: chinaDateTime(info.deadline),
        ...(data ? { name: '', account: '' } : {})
      });
    } catch (err) {
      this.setData({ error: err.message, ...(data ? {} : { info: null }) });
    } finally {
      this.setData({ busy: false });
    }
  },

  edit(e) { this.setData({ [e.currentTarget.dataset.key]: e.detail.value }); },
  copy() { wx.setClipboardData({ data: this.data.info.userId }); },
  submit(e) {
    const { action, teamId, userId } = e.currentTarget.dataset;
    if (action === 'dissolve' || action === 'leave') {
      const dissolve = action === 'dissolve';
      wx.showModal({
        title: dissolve ? '确定解散队伍？' : '确定退出队伍？',
        content: dissolve ? '所有成员都将恢复为未组队，已发邀请也会失效。' : '再次加入需要队长重新邀请。',
        success: res => { if (res.confirm) this.refresh({ action }); }
      });
    } else if (action === 'create') this.refresh({ action, name: this.data.name });
    else if (action === 'invite') this.refresh({ action, userId: this.data.account });
    else if (action === 'revoke') this.refresh({ action, userId });
    else this.refresh({ action, teamId });
  }
});
