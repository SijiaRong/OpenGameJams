const { request, requireLogin } = require('../../lib/api');
const { chinaParts, fromChina } = require('../../lib/time');

const modes = ['instant', 'review'];
const audienceModes = ['none', 'public', 'reservation'];
const jamTemplate = '签到 · \n主题揭晓 · \n组队 · \n作品提交 · \n公开展示 · ';
const blockLabels = { heading: '标题', text: '正文', image: '图片', faq: '问答' };
const blockFields = {
  heading: ['text'], text: ['text'], image: ['url', 'caption'], faq: ['question', 'answer']
};

Page({
  data: {
    id: '', title: '', description: '', venue: '', schedule: '', submissionUrl: '', sponsorBrief: '',
    startDate: '', startTime: '', endDate: '', endTime: '', cutoffDate: '', cutoffTime: '',
    signupMode: 0, audienceMode: 0, capacity: '0', audienceCapacity: '0',
    signupOptions: ['立即确认', '发起人确认'],
    audienceOptions: ['仅参赛者', '开放观众展示', '展示需观众预约'],
    coverUrl: '', contentBlocks: [], contentRevision: 0,
    contentOptions: Object.keys(blockLabels),
    contentBlockLabels: blockLabels,
    showPreview: false, reloadAvailable: false,
    loading: false, blocked: false, saving: false, published: false, error: ''
  },

  async onLoad({ id, copy }) {
    if (!id && !copy) return;
    wx.setNavigationBarTitle({ title: id ? '编辑活动' : '复办活动' });
    await this.loadDraft(id, copy);
  },

  async loadDraft(id, copy) {
    this.setData({ id: id || '', loading: true, error: '', blocked: false, reloadAvailable: false });
    try {
      const jam = await request('/api/jams/' + (id || copy));
      if (!jam.isHost) throw new Error('仅发起人可以编辑或复办活动');
      const start = chinaParts(jam.startsAt);
      const end = chinaParts(jam.endsAt);
      const deadline = chinaParts(jam.signupDeadline);
      const settings = {
        title: jam.title, description: jam.description, venue: jam.venue,
        schedule: jam.schedule, submissionUrl: jam.submissionUrl, sponsorBrief: jam.sponsorBrief,
        coverUrl: jam.coverUrl || '',
        contentBlocks: (jam.contentBlocks || []).map((block) => this.identifyBlock(block)),
        contentRevision: id ? (jam.contentRevision || 0) : 0,
        signupMode: modes.indexOf(jam.signupMode),
        audienceMode: audienceModes.indexOf(jam.audience),
        capacity: String(jam.capacity), audienceCapacity: String(jam.audienceCapacity),
        published: Boolean(id && jam.publication === 'published')
      };
      if (id) Object.assign(settings, {
        startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time,
        cutoffDate: jam.hasCustomDeadline ? deadline.date : '',
        cutoffTime: jam.hasCustomDeadline ? deadline.time : ''
      });
      this.setData(settings);
    } catch (error) {
      this.setData({ error: error.message, blocked: true });
    } finally {
      this.setData({ loading: false });
    }
  },

  template() {
    if (this.data.schedule.trim()) return;
    this.setData({ schedule: jamTemplate });
  },

  resetCutoff() { this.setData({ cutoffDate: '', cutoffTime: '' }); },

  change(event) {
    this.setData({ [event.currentTarget.dataset.field]: event.detail.value });
  },

  select(event) {
    this.setData({ [event.currentTarget.dataset.field]: Number(event.detail.value) });
  },

  identifyBlock(block) {
    this.nextBlockKey = (this.nextBlockKey || 0) + 1;
    return { ...block, editorKey: this.nextBlockKey };
  },

  addBlock(event) {
    const { type } = event.currentTarget.dataset;
    if (this.data.saving || !this.data.contentOptions.includes(type) || this.data.contentBlocks.length >= 16) return;
    const block = { type };
    for (const field of blockFields[type]) block[field] = '';
    this.setData({ contentBlocks: [...this.data.contentBlocks, this.identifyBlock(block)] });
  },

  editBlock(event) {
    const { index, field } = event.currentTarget.dataset;
    const block = this.data.contentBlocks[index];
    if (this.data.saving || !blockFields[block?.type]?.includes(field)) return;
    this.setData({ [`contentBlocks[${index}].${field}`]: event.detail.value });
  },

  moveBlock(event) {
    const index = Number(event.currentTarget.dataset.index);
    const target = index + Number(event.currentTarget.dataset.step);
    const blocks = [...this.data.contentBlocks];
    if (this.data.saving || !blocks[index] || !blocks[target]) return;
    [blocks[index], blocks[target]] = [blocks[target], blocks[index]];
    this.setData({ contentBlocks: blocks });
  },

  removeBlock(event) {
    const index = Number(event.currentTarget.dataset.index);
    if (this.data.saving) return;
    this.setData({ contentBlocks: this.data.contentBlocks.filter((_, current) => current !== index) });
  },

  togglePreview() { this.setData({ showPreview: !this.data.showPreview }); },

  async reloadDraft() {
    if (this.data.saving || this.data.loading) return;
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: '重新加载最新草稿',
        content: '重新加载会清除本页未保存的改动。',
        success: (result) => resolve(result.confirm),
        fail: () => resolve(false)
      });
    });
    if (confirmed) await this.loadDraft(this.data.id);
  },

  async save() {
    if (this.data.saving || !requireLogin()) return;
    this.setData({ saving: true, error: '', reloadAvailable: false });
    try {
      const {
        id, title, description, venue, schedule, submissionUrl, sponsorBrief,
        startDate, startTime, endDate, endTime, cutoffDate, cutoffTime,
        signupMode, audienceMode, capacity, audienceCapacity,
        published, coverUrl, contentBlocks, contentRevision
      } = this.data;
      const data = {
        title, description, venue, schedule, submissionUrl, sponsorBrief,
        startsAt: fromChina(startDate, startTime),
        endsAt: fromChina(endDate, endTime),
        signupDeadline: cutoffDate || cutoffTime ? fromChina(cutoffDate, cutoffTime) : '',
        signupMode: modes[signupMode], audience: audienceModes[audienceMode],
        capacity: Number(capacity), audienceCapacity: Number(audienceCapacity)
      };
      if (!published) {
        data.coverUrl = coverUrl;
        data.contentBlocks = contentBlocks.map(({ editorKey, ...block }) => block);
        if (id) data.contentRevision = contentRevision;
      }
      const jam = await request('/api/jams' + (id ? '/' + id : ''), {
        method: id ? 'PUT' : 'POST', data
      });
      if (id) wx.navigateBack();
      else wx.redirectTo({ url: '/pages/jam/index?id=' + jam.id });
    } catch (error) {
      this.setData({ error: error.message, reloadAvailable: Boolean(this.data.id && error.status === 409) });
    } finally {
      this.setData({ saving: false });
    }
  }
});
