const { request, requireLogin } = require('../../lib/api');
const { registration } = require('../../lib/states');

Page({
  data: { form: null, busy: false, error: '', registration },

  onLoad({ id }) {
    this.id = id;
    this.nextKey = 0;
    this.path = '/api/jams/' + id;
    wx.hideShareMenu();
  },

  onShow() { this.load(); },

  async onPullDownRefresh() {
    try { await this.load(); }
    finally { wx.stopPullDownRefresh(); }
  },

  display(form) {
    const { profiles, responses, ...summary } = form;
    this.rows = form.isHost ? responses : profiles;
    this.setData({
      form: summary, questions: form.questions.map(q => ({ ...q, key: ++this.nextKey })),
      answers: form.questions.map((q, index) => form.answers[index] || ''),
      skills: form.skills.join('、'), looking: form.looking
    });
    this.paginate(0);
  },

  paginate(start) {
    const rows = this.rows.slice(start, start + 20);
    this.setData({ start, rows, total: this.rows.length });
  },

  turn(event) {
    this.paginate(this.data.start + Number(event.currentTarget.dataset.step));
  },

  async load() {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '', form: null });
    try {
      this.display(await request(this.path + '/signup', { publicPage: true }));
    } catch (error) {
      this.setData({ error: error.message });
    } finally { this.setData({ busy: false }); }
  },

  add() {
    this.setData({ questions: this.data.questions.concat({ key: ++this.nextKey, label: '', required: true }) });
  },

  remove(event) {
    const questions = this.data.questions.slice();
    questions.splice(event.currentTarget.dataset.index, 1);
    this.setData({ questions });
  },

  change(event) {
    const { field, index } = event.currentTarget.dataset;
    let path = field;
    if (field === 'answer') path = 'answers[' + index + ']';
    if (field === 'label' || field === 'required') path = 'questions[' + index + '].' + field;
    this.setData({ [path]: event.detail.value });
  },

  async save(event) {
    if (this.data.busy || !requireLogin()) return;
    const { action } = event.currentTarget.dataset;
    const { form, questions, answers, skills, looking } = this.data;
    const post = data => request(this.path + '/signup', { method: 'POST', data });
    this.setData({ busy: true, error: '' });
    try {
      if (action === 'configure') {
        this.display(await post({ action, revision: form.revision, questions }));
      } else if (action === 'profile') {
        this.display(await post({ action, skills: skills.split(/[,，、]+/).map(s => s.trim()).filter(Boolean), looking }));
      } else {
        if (questions.length) await post({ action: 'answer', revision: form.revision, answers });
        await request(this.path + '/registration', { method: 'PUT', data: {} });
        this.display(await request(this.path + '/signup'));
      }
      wx.showToast({ title: action === 'register' ? '报名已提交' : '已保存' });
    } catch (error) {
      this.setData({ error: error.message });
      wx.showToast({ title: error.message, icon: 'none' });
    } finally { this.setData({ busy: false }); }
  },

  copy(event) { wx.setClipboardData({ data: event.currentTarget.dataset.id }); },

  teams() { wx.navigateTo({ url: '/pages/teams/index?id=' + this.id }); }
});
