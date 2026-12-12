const stageKinds = ['checkin', 'theme', 'team', 'submit', 'showcase', 'custom'];
const stageNames = {
  checkin: '签到', theme: '揭题', team: '组队', submit: '作品提交截止', showcase: '公开展示', custom: '自定义'
};

function stageName(stage) {
  return stage.kind === 'custom' ? stage.label : stageNames[stage.kind];
}

module.exports = { stageKinds, stageNames, stageName };
