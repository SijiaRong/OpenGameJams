const { request, requireLogin } = require('../../lib/api');

function lines(value) {
  return value.split('\n').map(item => item.trim()).filter(Boolean);
}

Page({
  data: { info: null, busy: false, error: '', choices: [], options: [] },
  onLoad({ id }) {
    this.path = '/api/jams/' + id + '/judging';
  },
  onShow() {
    this.setData({ info: null, choices: [] });
    this.load();
  },
  async load(data) {
    if (this.data.busy || (data && !requireLogin())) return;
    this.setData({ busy: true, error: '' });
    try {
      const info = await request(this.path, data ? { method: 'POST', data } : { publicPage: true });
      const options = ['请选择', ...info.works.map((work, index) => (index + 1) + '. ' + work.title + ' · ' + work.authors)];
      for (const work of info.works) {
        if (work.tasks) {
          for (const task of work.tasks) task.label = task.scores ? task.scores.join(' / ') : '待评';
        }
      }
      this.setData({
        info, options, choices: info.awards ? info.awards.map(() => 0) : [],
        criteriaText: (info.criteria || []).join(' / '), awardsText: (info.awards || []).join(' · ')
      });
      if (data) wx.showToast({ title: '已保存' });
    } catch (error) {
      this.setData({ error: error.message });
      wx.showToast({ title: error.message, icon: 'none' });
    } finally {
      this.setData({ busy: false });
    }
  },
  confirm(content, payload) {
    wx.showModal({
      title: '请确认', content,
      success: ({ confirm }) => { if (confirm) this.load(payload); }
    });
  },
  configure(event) {
    const { awards, criteria, voting } = event.detail.value;
    this.confirm('开启后奖项和评分维度将锁定。', {
      action: 'configure', awards: lines(awards), criteria: lines(criteria), voting: !!voting
    });
  },
  assign(event) {
    this.load({ action: 'assign', workId: event.currentTarget.dataset.id, judgeId: event.detail.value.judgeId });
  },
  unassign(event) {
    const { id, judge } = event.currentTarget.dataset;
    this.load({ action: 'unassign', workId: id, judgeId: judge });
  },
  score(event) {
    const scores = this.data.info.criteria.map((_, i) => Number(event.detail.value['score' + i]));
    this.load({ action: 'score', workId: event.currentTarget.dataset.id, scores });
  },
  vote(event) {
    if (!requireLogin()) return;
    const { id, title } = event.currentTarget.dataset;
    this.confirm('投给《' + title + '》？每场仅一票，投出后不可修改。', { action: 'vote', workId: id });
  },
  choose(event) {
    this.setData({ ['choices[' + event.currentTarget.dataset.index + ']']: Number(event.detail.value) });
  },
  review() {
    const { info, choices } = this.data;
    if (choices.includes(0)) return wx.showToast({ title: '请选齐获奖作品', icon: 'none' });
    this.load({ action: 'review', winners: choices.map(i => info.works[i - 1].id) });
  },
  reopen() {
    this.load({ action: 'reopen' });
  },
  publish() {
    this.confirm('公布后将公开获奖名单、作品均分和票数，不能再修改。', {
      action: 'publish', winners: this.data.info.results.map(result => result.workId)
    });
  },
  copy(event) {
    wx.setClipboardData({ data: event.currentTarget.dataset.url });
  },
  refresh() {
    this.load();
  }
});
