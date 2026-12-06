const registration = {
  pending: '待确认',
  confirmed: '已确认',
  declined: '未通过',
  canceled: '已取消'
};
const sponsorship = {
  pending: '待回应',
  accepted: '双方已确认',
  declined: '未达成',
  delivered: '已交付',
  withdrawn: '已撤回'
};
const review = {
  submit: '已送审',
  withdraw: '已撤回审核',
  approve: '审核通过并发布',
  return: '审核退回',
  cancel: '活动已取消',
  take_down: '平台已下架'
};
module.exports = { registration, sponsorship, review };
