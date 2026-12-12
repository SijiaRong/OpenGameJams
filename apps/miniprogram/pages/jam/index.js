const { request, requireLogin } = require('../../lib/api');
const { chinaDateTime, displayJam } = require('../../lib/time');
const labels = require('../../lib/states');
const { stageName } = require('../../lib/stages');

const kindNames = { participant: '参赛', audience: '观众' };
function cell(value) {
  const text = String(value || '').replace(/[\t\r\n]+/g, ' ');
  return /^\s*[=+@-]/.test(text) ? "'" + text : text;
}

function timeline(jam, time) {
  const stages = jam.stages || [];
  const active = jam.publication !== 'canceled';
  let current = -1;
  stages.forEach((stage, index) => { if (stage.startsAt <= time) current = index; });
  const next = stages.findIndex((stage) => stage.startsAt > time);
  return stages.map((stage, index) => ({
    ...stage, key: index, name: stageName(stage), timeText: chinaDateTime(stage.startsAt),
    tag: !active ? '' : index === current && time < jam.endsAt ? '进行中' : index === next ? '下一步' : '',
    past: index < current || time >= jam.endsAt
  }));
}

Page({
  data: {
    jam: null, loading: true, busy: false, error: '',
    agentOpen: false, agentBusy: false, agentError: '', agentToken: '', agentExpiry: '',
    kind: 'notice', body: '', imageUrl: '', workUrl: '', reason: '',
    organization: '', contact: '', offer: '',
    staffUserId: '', checkinKind: 'participant', checkinQuery: '', checkinList: [], checkinStats: ''
  },

  onLoad({ id, target }) {
    this.id = id;
    this.target = target;
    wx.hideShareMenu();
  },

  onShow() { this.load(); },

  onHide() { this.closeAgentAccess(); },

  onUnload() { this.closeAgentAccess(); },

  async onPullDownRefresh() {
    try { await this.load(); }
    finally { wx.stopPullDownRefresh(); }
  },

  showJam(jam) {
    const shareable = ['published', 'canceled'].includes(jam.publication);
    const agentEditable = jam.isHost && ['draft', 'returned'].includes(jam.publication);
    if (!agentEditable) this.closeAgentAccess();
    if (shareable) wx.showShareMenu({ menus: ['shareAppMessage'] });
    else wx.hideShareMenu();
    const time = new Date().toISOString();
    const showcase = (jam.stages || []).find((stage) => stage.kind === 'showcase');
    const revealPending = Boolean(jam.themeRevealAt) && jam.themeRevealAt > time;
    const checkinOpensAt = new Date(Date.parse(jam.startsAt) - 24 * 3600000).toISOString();
    this.setData({
      jam: {
        ...displayJam(jam), shareable, agentEditable,
        timeline: timeline(jam, time),
        themeNote: jam.theme && revealPending ? '将于 ' + chinaDateTime(jam.themeRevealAt) + ' 公布，公布前仅发起人和审核员可见' : '',
        themeRevealText: jam.theme || !jam.themeRevealAt ? '' : revealPending
          ? '主题将于 ' + chinaDateTime(jam.themeRevealAt) + ' 公布' : '主题已公布，下拉刷新查看',
        scheduleUpdatedText: jam.scheduleUpdatedAt ? chinaDateTime(jam.scheduleUpdatedAt) : '',
        showcaseText: showcase ? chinaDateTime(showcase.startsAt) : '',
        showShowcase: shareable && jam.audience !== 'none' && Boolean(showcase),
        works: time >= jam.endsAt ? jam.updates.filter((item) => item.workUrl)
          .map((item) => ({ ...item, time: chinaDateTime(item.publishedAt) })) : [],
        canManageStaff: jam.isHost && ['draft', 'returned', 'pending', 'published'].includes(jam.publication) &&
          time < jam.endsAt,
        showCheckin: (jam.isHost || jam.isStaff) && shareable,
        checkinOpen: jam.publication === 'published' && time >= checkinOpensAt && time <= jam.endsAt,
        checkinRoster: (jam.checkinRoster || []).map((item) => ({
          ...item, key: item.userId + item.kind, time: item.checkedInAt ? chinaDateTime(item.checkedInAt) : ''
        })),
        contentBlocks: (jam.contentBlocks || []).map((block, editorKey) => ({ ...block, editorKey })),
        deadlineText: chinaDateTime(jam.signupDeadline),
        cutoffText: chinaDateTime(jam.submissionDeadline || jam.endsAt),
        accepting: time >= jam.startsAt && time < (jam.submissionDeadline || jam.endsAt),
        closed: time >= (jam.submissionDeadline || jam.endsAt),
        editedText: jam.editedAt ? chinaDateTime(jam.editedAt) : '',
        signupLabel: labels.registration[jam.signupState] || '',
        audienceLabel: labels.registration[jam.audienceState] || '',
        updates: jam.updates.map((item) => ({ ...item, time: chinaDateTime(item.publishedAt) })),
        registrations: jam.registrations.map((item) => ({ ...item, key: item.id + item.kind, label: labels.registration[item.state] })),
        sponsorships: jam.sponsorships.map((item) => ({ ...item, label: labels.sponsorship[item.state] })),
        sponsorLabel: labels.sponsorship[jam.sponsorIntent?.state] || '',
        reviews: jam.reviews.map((item, index) => ({
          ...item, key: index, label: labels.review[item.action], time: chinaDateTime(item.createdAt)
        }))
      }
    });
    this.filterCheckin();
  },

  filterCheckin() {
    const { jam, checkinKind, checkinQuery } = this.data;
    if (!jam?.showCheckin) return;
    const query = checkinQuery.trim().toLowerCase();
    const roster = jam.checkinRoster.filter((item) => item.kind === checkinKind);
    const checked = roster.filter((item) => item.checkedInAt).length;
    this.setData({
      checkinStats: '已签到 ' + checked + ' / 已确认 ' + roster.length,
      checkinList: query ? roster.filter((item) => item.nickname.toLowerCase().includes(query)) : roster
    });
  },

  chooseCheckinKind(event) {
    this.setData({ checkinKind: event.currentTarget.dataset.kind });
    this.filterCheckin();
  },

  searchCheckin(event) {
    this.setData({ checkinQuery: event.detail.value });
    this.filterCheckin();
  },

  checkIn(event) {
    const { userId, kind, checked } = event.currentTarget.dataset;
    return this.update('checkin', 'PUT', { userId, kind, checkedIn: !checked }, checked ? '已撤销签到' : '已签到');
  },

  async addStaff() {
    const userId = this.data.staffUserId.trim();
    if (!userId) {
      wx.showToast({ title: '请输入账号编号', icon: 'none' });
      return;
    }
    if (await this.update('staff', 'PUT', { userId, active: true }, '已添加签到员')) this.setData({ staffUserId: '' });
  },

  removeStaff(event) {
    return this.update('staff', 'PUT', { userId: event.currentTarget.dataset.userId, active: false }, '已移除签到员');
  },

  copyRoster() {
    const jam = this.data.jam;
    if (!jam?.isHost) return;
    const rows = [['昵称', '类型', '状态', '签到时间'], ...jam.registrations.map((item) => [
      item.nickname, kindNames[item.kind], item.label, item.checkedInAt ? chinaDateTime(item.checkedInAt) : ''
    ])];
    wx.setClipboardData({ data: rows.map((row) => row.map(cell).join('\t')).join('\n') });
  },

  showShowcase() { wx.pageScrollTo({ selector: '#audience', duration: 300 }); },

  async hideUpdate(event) {
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: '隐藏这条动态', content: '隐藏后所有人都不会再看到这条动态。',
        success: (result) => resolve(result.confirm), fail: () => resolve(false)
      });
    });
    if (confirmed) await this.update('updates/' + event.currentTarget.dataset.id, 'DELETE', undefined, '动态已隐藏');
  },

  async load() {
    const firstLoad = !this.data.jam;
    this.setData({ loading: true, error: '' });
    try {
      const jam = await request('/api/jams/' + this.id, { publicPage: true });
      this.showJam(jam);
      if (firstLoad && jam.sponsorIntent && jam.sponsorIntent.state === 'pending') {
        const { organization, contact, offer } = jam.sponsorIntent;
        this.setData({ organization, contact, offer });
      }
      if (firstLoad && ((this.target === 'sponsorship' && jam.sponsorBrief) ||
          (['participant', 'audience'].includes(this.target) && ['published', 'canceled'].includes(jam.publication)))) {
        wx.nextTick(() => wx.pageScrollTo({ selector: '#' + this.target, duration: 0 }));
      }
    } catch (error) {
      if (error.status === 404) {
        this.closeAgentAccess();
        this.setData({ jam: null });
      }
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  onShareAppMessage() {
    if (!this.data.jam?.shareable) return { title: 'OpenGameJams', path: '/pages/home/index' };
    return { title: this.data.jam.title, path: '/pages/jam/index?id=' + this.id };
  },

  copy(event) { wx.setClipboardData({ data: event.currentTarget.dataset.value }); },

  preview(event) { wx.previewImage({ urls: [event.currentTarget.dataset.url] }); },

  openCustomPage() {
    const jam = this.data.jam;
    if (!jam?.pageUrl && !jam?.canPreviewPage) return;
    wx.navigateTo({ url: '/pages/custom-page/index?id=' + this.id + (jam.canPreviewPage ? '&preview=1' : '') });
  },

  edit() { wx.navigateTo({ url: '/pages/edit/index?id=' + this.id }); },

  duplicate() { wx.navigateTo({ url: '/pages/edit/index?copy=' + this.id }); },

  closeAgentAccess() {
    if (this.data.agentOpen) this.setData({ agentOpen: false, agentToken: '', agentExpiry: '', agentError: '' });
  },

  toggleAgentAccess() {
    if (!this.data.jam?.agentEditable || this.data.agentBusy) return;
    if (this.data.agentOpen) {
      this.closeAgentAccess();
      return;
    }
    this.setData({ agentOpen: true });
    return this.refreshAgentAccess('GET');
  },

  manageAgentAccess(event) {
    return this.refreshAgentAccess(event.currentTarget.dataset.method);
  },

  async refreshAgentAccess(method) {
    if (!this.data.jam?.agentEditable || !this.data.agentOpen || this.data.agentBusy || !requireLogin()) return;
    this.setData({ agentBusy: true, agentError: '' });
    try {
      const result = await request('/api/jams/' + this.id + '/editor-token', {
        method, data: method === 'POST' ? {} : undefined
      });
      if (!this.data.agentOpen) return;
      this.setData({
        agentExpiry: result.expiresAt ? chinaDateTime(result.expiresAt) : '',
        agentToken: method === 'POST' ? result.token : ''
      });
    } catch (error) {
      if (this.data.agentOpen) this.setData({ agentError: error.message });
    } finally {
      this.setData({ agentBusy: false });
    }
  },

  copyAgentToken() {
    if (this.data.agentToken) wx.setClipboardData({ data: this.data.agentToken });
  },

  async update(action, method, data, success) {
    if (this.data.busy || !requireLogin()) return false;
    this.setData({ busy: true, error: '' });
    try {
      const jam = await request('/api/jams/' + this.id + '/' + action, { method, data });
      this.showJam(jam);
      wx.showToast({ title: success, icon: 'none' });
      return true;
    } catch (error) {
      this.setData({ error: error.message });
      wx.showToast({ title: error.message, icon: 'none' });
      return false;
    } finally {
      this.setData({ busy: false });
    }
  },

  async publication(event) {
    const action = event.currentTarget.dataset.action;
    const { reason } = this.data;
    const pageRevision = action === 'approve' ? this.data.jam.pageRevision : undefined;
    if (['approve', 'cancel', 'take_down'].includes(action)) {
      const title = { approve: '通过并公开发布活动', cancel: '取消活动', take_down: '下架活动' }[action];
      const confirmed = await new Promise((resolve) => {
        wx.showModal({ title, content: '确认后将立即更新活动的公开状态。', success: (r) => resolve(r.confirm), fail: () => resolve(false) });
      });
      if (!confirmed) return;
    }
    if (await this.update('publication', 'PUT', { action, reason, pageRevision }, '活动状态已更新')) {
      this.setData({ reason: '' });
    }
  },

  openFeature(event) {
    const page = event.currentTarget.dataset.page;
    if (['teams', 'signup', 'reminders'].includes(page) && !requireLogin()) return;
    wx.navigateTo({ url: '/pages/' + page + '/index?id=' + this.id });
  },

  register(event) {
    const { action, cancel } = event.currentTarget.dataset;
    if (action === 'registration' && !cancel && this.data.jam.hasSignupForm) {
      return this.openFeature({ currentTarget: { dataset: { page: 'signup' } } });
    }
    return this.update(action, cancel ? 'DELETE' : 'PUT', undefined, cancel ? '已取消' : '已提交');
  },

  decideRegistration(event) {
    const { userId, kind, state } = event.currentTarget.dataset;
    return this.update('registration-review', 'PUT', { userId, kind, state }, '报名状态已更新');
  },

  sponsor(event) {
    const { organization, contact, offer } = this.data;
    return this.update('sponsorship', 'PUT', { action: event.currentTarget.dataset.action, organization, contact, offer }, '合作意向已更新');
  },

  decideSponsorship(event) {
    const { userId, state } = event.currentTarget.dataset;
    return this.update('sponsorship-review', 'PUT', { userId, state }, '已更新合作状态');
  },

  chooseKind(event) { this.setData({ kind: event.currentTarget.dataset.kind }); },

  change(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); },

  async publish() {
    const { kind, body, imageUrl, workUrl } = this.data;
    if (await this.update('updates', 'POST', { kind, body, imageUrl, workUrl }, '动态已发布')) {
      this.setData({ kind: 'notice', body: '', imageUrl: '', workUrl: '' });
    }
  }
});
