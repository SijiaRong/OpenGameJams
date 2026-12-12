const { request, requireLogin } = require('../../lib/api');
const { chinaParts, fromChina } = require('../../lib/time');
const { stageKinds, stageNames } = require('../../lib/stages');

const modes = ['instant', 'review'];
const audienceModes = ['none', 'public', 'reservation'];
const MINUTE = 60000;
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
    stages: [], stageOptions: stageKinds.map((kind) => stageNames[kind]), customIndex: stageKinds.indexOf('custom'),
    pendingStages: false,
    theme: '', themeLocked: false, externalSignupUrl: '', externalSignupNote: '',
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
        published: Boolean(id && jam.publication === 'published'),
        externalSignupUrl: jam.externalSignupUrl || '', externalSignupNote: jam.externalSignupNote || ''
      };
      const time = new Date().toISOString();
      if (id) Object.assign(settings, {
        startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time,
        cutoffDate: jam.hasCustomDeadline ? deadline.date : '',
        cutoffTime: jam.hasCustomDeadline ? deadline.time : '',
        theme: jam.theme || '',
        themeLocked: settings.published && Boolean(jam.themeRevealAt) && jam.themeRevealAt <= time,
        stages: (jam.stages || []).map((stage) => this.identifyStage({
          ...stage, locked: settings.published && stage.startsAt <= time
        }))
      });
      else {
        // 复办：阶段按相对原开始时间的偏移暂存，选定新的开始时间后再换算。
        this.stageOffsets = (jam.stages || []).map((stage) => ({
          ...stage, offset: Date.parse(stage.startsAt) - Date.parse(jam.startsAt)
        }));
        settings.pendingStages = this.stageOffsets.length > 0;
      }
      this.setData(settings);
    } catch (error) {
      this.setData({ error: error.message, blocked: true });
    } finally {
      this.setData({ loading: false });
    }
  },

  template() {
    const { startDate, startTime, endDate, endTime, stages, pendingStages, saving } = this.data;
    if (saving || stages.length || pendingStages) return;
    if (!startDate || !startTime || !endDate || !endTime) {
      wx.showToast({ title: '请先选择开始和结束时间', icon: 'none' });
      return;
    }
    const start = Date.parse(fromChina(startDate, startTime));
    const end = Date.parse(fromChina(endDate, endTime));
    if (end <= start) {
      wx.showToast({ title: '结束时间需晚于开始时间', icon: 'none' });
      return;
    }
    const plan = [['checkin', start], ['theme', start + 30 * MINUTE], ['team', start + 60 * MINUTE]];
    const long = end - start >= 180 * MINUTE;
    if (long) plan.push(['submit', end - 120 * MINUTE], ['showcase', end - 60 * MINUTE]);
    this.setData({
      stages: plan.filter(([, at]) => at <= end)
        .map(([kind, at]) => this.identifyStage({ kind, startsAt: new Date(at).toISOString() }))
    });
    if (!long) {
      wx.showModal({
        title: '已生成部分阶段', content: '活动不足 3 小时，未生成作品提交截止和公开展示，请按需手动添加。', showCancel: false
      });
    }
  },

  identifyStage({ kind, startsAt = '', label = '', note = '', locked = false }) {
    this.nextStageKey = (this.nextStageKey || 0) + 1;
    const parts = startsAt ? chinaParts(startsAt) : { date: '', time: '' };
    return {
      editorKey: this.nextStageKey, kindIndex: Math.max(stageKinds.indexOf(kind), 0),
      startsAt, date: parts.date, time: parts.time, label, note, locked
    };
  },

  applyStageOffsets() {
    const { startDate, startTime } = this.data;
    if (!this.stageOffsets || !startDate || !startTime) return;
    const start = Date.parse(fromChina(startDate, startTime));
    const stages = this.stageOffsets.map((stage) => this.identifyStage({
      ...stage, startsAt: new Date(start + stage.offset).toISOString()
    }));
    this.stageOffsets = null;
    this.setData({ stages, pendingStages: false });
  },

  addStage() {
    if (this.data.saving || this.data.pendingStages || this.data.stages.length >= 12) return;
    this.setData({ stages: [...this.data.stages, this.identifyStage({ kind: 'custom' })] });
  },

  editStage(event) {
    const { index, field } = event.currentTarget.dataset;
    const stage = this.data.stages[index];
    if (this.data.saving || !stage || stage.locked || !['kindIndex', 'date', 'time', 'label', 'note'].includes(field)) return;
    const value = field === 'kindIndex' ? Number(event.detail.value) : event.detail.value;
    this.setData({ [`stages[${index}].${field}`]: value });
  },

  removeStage(event) {
    const index = Number(event.currentTarget.dataset.index);
    if (this.data.saving || this.data.stages[index]?.locked) return;
    this.setData({ stages: this.data.stages.filter((_, current) => current !== index) });
  },

  stagePayload() {
    return this.data.stages.map((stage, index) => {
      if (!stage.date || !stage.time) throw new Error('请选择第 ' + (index + 1) + ' 个阶段的日期和时间');
      const kind = stageKinds[stage.kindIndex];
      const parts = stage.startsAt ? chinaParts(stage.startsAt) : null;
      const unchanged = parts && parts.date === stage.date && parts.time === stage.time;
      return {
        kind, startsAt: unchanged ? stage.startsAt : fromChina(stage.date, stage.time),
        label: kind === 'custom' ? stage.label : '', note: stage.note
      };
    });
  },

  resetCutoff() { this.setData({ cutoffDate: '', cutoffTime: '' }); },

  change(event) {
    const { field } = event.currentTarget.dataset;
    this.setData({ [field]: event.detail.value });
    if (field === 'startDate' || field === 'startTime') this.applyStageOffsets();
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
        published, coverUrl, contentBlocks, contentRevision,
        pendingStages, theme, themeLocked, externalSignupUrl, externalSignupNote
      } = this.data;
      const data = {
        title, description, venue, schedule, submissionUrl, sponsorBrief,
        startsAt: fromChina(startDate, startTime),
        endsAt: fromChina(endDate, endTime),
        signupDeadline: cutoffDate || cutoffTime ? fromChina(cutoffDate, cutoffTime) : '',
        signupMode: modes[signupMode], audience: audienceModes[audienceMode],
        capacity: Number(capacity), audienceCapacity: Number(audienceCapacity),
        externalSignupUrl, externalSignupNote
      };
      if (!pendingStages) data.stages = this.stagePayload();
      if (!themeLocked) data.theme = theme;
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
