const { request, requireLogin } = require('../../lib/api');
const { chinaDateTime, displayJam } = require('../../lib/time');
const labels = require('../../lib/states');

Page({
  data: {
    jam: null, loading: true, busy: false, error: '',
    agentOpen: false, agentBusy: false, agentError: '', agentToken: '', agentExpiry: '',
    kind: 'notice', body: '', imageUrl: '', workUrl: '', reason: '',
    organization: '', contact: '', offer: ''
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
    this.setData({
      jam: {
        ...displayJam(jam), shareable, agentEditable,
        contentBlocks: (jam.contentBlocks || []).map((block, editorKey) => ({ ...block, editorKey })),
        deadlineText: chinaDateTime(jam.signupDeadline),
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

  register(event) {
    const { action, cancel } = event.currentTarget.dataset;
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
