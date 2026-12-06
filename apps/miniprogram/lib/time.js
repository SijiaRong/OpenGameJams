const UTC_PLUS_EIGHT = 8 * 60 * 60 * 1000;

function chinaParts(iso) {
  const adjusted = new Date(new Date(iso).valueOf() + UTC_PLUS_EIGHT).toISOString();
  return { date: adjusted.slice(0, 10), time: adjusted.slice(11, 16) };
}

function chinaDateTime(iso) {
  const { date, time } = chinaParts(iso);
  return date + ' ' + time;
}

function fromChina(date, time) {
  if (!date || !time) throw new Error('请选择开始和结束日期及时间');
  return new Date(date + 'T' + time + ':00+08:00').toISOString();
}

function displayJam(jam) {
  return {
    ...jam,
    scheduleText: chinaDateTime(jam.startsAt) + ' 至 ' + chinaDateTime(jam.endsAt)
  };
}

module.exports = { chinaParts, chinaDateTime, fromChina, displayJam };
