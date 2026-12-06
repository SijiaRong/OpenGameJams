const { request, requireLogin } = require('../../lib/api');
const { chinaParts, fromChina } = require('../../lib/time');

const modes = ['instant', 'review'];
const audienceModes = ['none', 'public', 'reservation'];
const jamTemplate = '签到 · \n主题揭晓 · \n组队 · \n作品提交 · \n公开展示 · ';

Page({
  data: {
    id: '', title: '', description: '', venue: '', schedule: '', submissionUrl: '', sponsorBrief: '',
    startDate: '', startTime: '', endDate: '', endTime: '', cutoffDate: '', cutoffTime: '',
    signupMode: 0, audienceMode: 0, capacity: '0', audienceCapacity: '0',
    signupOptions: ['立即确认', '发起人确认'],
    audienceOptions: ['仅参赛者', '开放观众展示', '展示需观众预约'],
    loading: false, blocked: false, saving: false, published: false, error: ''
  },

  async onLoad({ id, copy }) {
    if (!id && !copy) return;
    this.setData({ id: id || '', loading: true });
    wx.setNavigationBarTitle({ title: id ? '编辑活动' : '复办活动' });
    try {
      const jam = await request('/api/jams/' + (id || copy));
      if (!jam.isHost) throw new Error('仅发起人可以编辑或复办活动');
      const start = chinaParts(jam.startsAt);
      const end = chinaParts(jam.endsAt);
      const deadline = chinaParts(jam.signupDeadline);
      const settings = {
        title: jam.title, description: jam.description, venue: jam.venue,
        schedule: jam.schedule, submissionUrl: jam.submissionUrl, sponsorBrief: jam.sponsorBrief,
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

  async save() {
    if (this.data.saving || !requireLogin()) return;
    this.setData({ saving: true, error: '' });
    try {
      const {
        id, title, description, venue, schedule, submissionUrl, sponsorBrief,
        startDate, startTime, endDate, endTime, cutoffDate, cutoffTime,
        signupMode, audienceMode, capacity, audienceCapacity
      } = this.data;
      const jam = await request('/api/jams' + (id ? '/' + id : ''), {
        method: id ? 'PUT' : 'POST',
        data: {
          title, description, venue, schedule, submissionUrl, sponsorBrief,
          startsAt: fromChina(startDate, startTime),
          endsAt: fromChina(endDate, endTime),
          signupDeadline: cutoffDate || cutoffTime ? fromChina(cutoffDate, cutoffTime) : '',
          signupMode: modes[signupMode], audience: audienceModes[audienceMode],
          capacity: Number(capacity), audienceCapacity: Number(audienceCapacity)
        }
      });
      if (id) wx.navigateBack();
      else wx.redirectTo({ url: '/pages/jam/index?id=' + jam.id });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ saving: false });
    }
  }
});
