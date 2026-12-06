import { randomUUID } from 'node:crypto';
import { editorTokenStatus, HttpError, requireEditorToken, revokeEditorToken, startEditorToken } from './auth.mjs';
import { transaction } from './db.mjs';

const columns = `
  id, host_id AS hostId, title, description, venue, starts_at AS startsAt, ends_at AS endsAt,
  publication, schedule, submission_url AS submissionUrl,
  COALESCE(NULLIF(signup_deadline, ''), starts_at) AS signupDeadline,
  signup_deadline != '' AS hasCustomDeadline,
  signup_mode AS signupMode, capacity, audience, audience_capacity AS audienceCapacity,
  sponsor_brief AS sponsorBrief, edited_at AS editedAt
`;
const publicStates = ['published', 'canceled'];
const draftStates = ['draft', 'returned'];
const uuid = () => randomUUID();
const now = () => new Date().toISOString();

export function field(input, label, max, required = true) {
  const value = typeof input === 'string' ? input.trim() : '';
  if ((required && !value) || value.length > max) {
    throw new HttpError(400, `${label}${required ? '必填，' : ''}最多 ${max} 字`);
  }
  return value;
}

export function httpsLink(input, label) {
  const value = field(input, label, 2048, false);
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // Give all invalid links the same message.
  }
  throw new HttpError(400, `${label}需要有效的 HTTPS 地址`);
}

function iso(input) {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input)) {
    const date = new Date(input);
    if (Number.isFinite(date.valueOf()) && date.toISOString() === input) return input;
  }
  throw new HttpError(400, '请选择有效的活动时间');
}

function choice(value, allowed, label) {
  if (!allowed.includes(value)) throw new HttpError(400, `${label}无效`);
  return value;
}

function limit(value) {
  if (!Number.isInteger(value) || value < 0 || value > 5000) {
    throw new HttpError(400, '名额必须是 0 至 5000 的整数');
  }
  return value;
}

function rowFor(db, id) {
  const row = db.prepare(`
    SELECT ${columns}, cover_url AS coverUrl, content_blocks AS contentBlocks, content_revision AS contentRevision
    FROM jams WHERE id = ?
  `).get(id);
  if (!row) throw new HttpError(404, '找不到这个活动');
  return row;
}

function articleBlocks(input) {
  if (!Array.isArray(input) || input.length > 16) throw new HttpError(400, '活动详情最多 16 个内容区块');
  return input.map((block, index) => {
    const label = `第 ${index + 1} 个区块`;
    if (block?.type === 'heading') return { type: 'heading', text: field(block.text, label + '标题', 100) };
    if (block?.type === 'text') return { type: 'text', text: field(block.text, label + '正文', 1500) };
    if (block?.type === 'image') {
      const url = httpsLink(field(block.url, label + '图片地址', 2048), label + '图片地址');
      return { type: 'image', url, caption: field(block.caption, label + '图片说明', 150, false) };
    }
    if (block?.type === 'faq') {
      return {
        type: 'faq', question: field(block.question, label + '问题', 120),
        answer: field(block.answer, label + '答案', 800)
      };
    }
    throw new HttpError(400, label + '类型无效');
  });
}

function readArticle(row) {
  return { coverUrl: row.coverUrl, contentBlocks: JSON.parse(row.contentBlocks), contentRevision: row.contentRevision };
}

function updatedArticle(body, old) {
  const changesCover = Object.hasOwn(body, 'coverUrl');
  const changesBlocks = Object.hasOwn(body, 'contentBlocks');
  if (old && (changesCover || changesBlocks) && body.contentRevision !== old.contentRevision) {
    throw new HttpError(409, '活动详情已更新，请重新读取后再保存');
  }
  if (changesCover && typeof body.coverUrl !== 'string') throw new HttpError(400, '封面图片地址格式无效');
  const coverUrl = changesCover ? httpsLink(body.coverUrl, '封面图片地址') : old?.coverUrl || '';
  const contentBlocks = changesBlocks ? JSON.stringify(articleBlocks(body.contentBlocks)) : old?.contentBlocks || '[]';
  const changed = old && (old.coverUrl !== coverUrl || old.contentBlocks !== contentBlocks);
  if (changed && old.publication === 'published') throw new HttpError(409, '活动已发布，图文详情已锁定');
  return { coverUrl, contentBlocks, contentRevision: (old?.contentRevision ?? 0) + Number(Boolean(changed)) };
}

export function jamEditorRow(db, id, user, authorization) {
  if (!user) requireEditorToken(db, id, authorization);
  const row = user ? ownJam(db, id, user) : rowFor(db, id);
  if (!draftStates.includes(row.publication)) throw new HttpError(409, '只有草稿或已退回活动可以编辑图文');
  return row;
}

function editorDocument(row) {
  return { id: row.id, title: row.title, description: row.description, publication: row.publication, ...readArticle(row) };
}

export function getJamEditor(db, id, user, authorization) {
  return editorDocument(jamEditorRow(db, id, user, authorization));
}

export function saveJamEditor(db, id, user, authorization, body) {
  return transaction(db, () => {
    const row = jamEditorRow(db, id, user, authorization);
    if (!Object.keys(body).every((key) => ['coverUrl', 'contentBlocks', 'contentRevision'].includes(key)) ||
        (!Object.hasOwn(body, 'coverUrl') && !Object.hasOwn(body, 'contentBlocks'))) {
      throw new HttpError(400, '只可提交封面和图文区块，以及读取时的内容版本');
    }
    const article = updatedArticle(body, row);
    if (article.contentRevision !== row.contentRevision) {
      db.prepare('UPDATE jams SET cover_url = ?, content_blocks = ?, content_revision = ?, edited_at = ? WHERE id = ?')
        .run(article.coverUrl, article.contentBlocks, article.contentRevision, now(), id);
    }
    return editorDocument({ ...row, ...article });
  });
}

export function manageJamEditorToken(db, id, user, method) {
  return transaction(db, () => {
    const jam = ownJam(db, id, user);
    if (method === 'GET') return editorTokenStatus(db, id);
    if (method === 'DELETE') return revokeEditorToken(db, id);
    if (!draftStates.includes(jam.publication)) throw new HttpError(409, '只有草稿或已退回活动可以生成编辑令牌');
    return startEditorToken(db, id);
  });
}

function ownJam(db, id, user) {
  const row = rowFor(db, id);
  if (row.hostId !== user.id) throw new HttpError(403, '仅发起人可以进行此操作');
  return row;
}

function confirmedCount(db, id, kind) {
  return db.prepare(`
    SELECT count(*) AS count FROM registrations WHERE jam_id = ? AND kind = ? AND state = 'confirmed'
  `).get(id, kind).count;
}

function registrationState(db, id, userId, kind) {
  return db.prepare('SELECT state FROM registrations WHERE jam_id = ? AND user_id = ? AND kind = ?')
    .get(id, userId, kind)?.state;
}

function card(row, user) {
  const time = now();
  const { hostId, ...summary } = row;
  let status = '报名中';
  if (row.publication === 'canceled') status = '已取消';
  else if (row.publication !== 'published') {
    status = { draft: '草稿', pending: '待审核', returned: '已退回', taken_down: '已下架' }[row.publication];
  } else if (time >= row.endsAt) status = '已结束';
  else if (time >= row.startsAt) status = '进行中';
  else if (time >= row.signupDeadline) status = '报名结束';
  return {
    ...summary, hasCustomDeadline: Boolean(row.hasCustomDeadline), isHost: hostId === user?.id, status,
    participantOpen: status === '报名中',
    audienceOpen: row.publication === 'published' && time < row.startsAt && row.audience === 'reservation',
    sponsorshipOpen: row.publication === 'published' && time < row.startsAt && Boolean(row.sponsorBrief)
  };
}

function visible(row, user) {
  if (publicStates.includes(row.publication)) return;
  if (row.hostId === user?.id || user?.isReviewer) return;
  throw new HttpError(404, '找不到这个活动');
}

export function listJams(db, user, mode) {
  let rows;
  if (mode === 'review') {
    if (!user?.isReviewer) throw new HttpError(403, '仅平台审核员可访问');
    rows = db.prepare(`SELECT ${columns} FROM jams WHERE publication = 'pending' ORDER BY edited_at LIMIT 100`).all();
  } else if (mode === 'mine') {
    rows = db.prepare(`
      SELECT ${columns} FROM jams j
      WHERE j.host_id = ? OR (
        j.publication IN ('published', 'canceled') AND (
          EXISTS (SELECT 1 FROM registrations WHERE jam_id = j.id AND user_id = ? AND state != 'canceled')
          OR EXISTS (SELECT 1 FROM sponsorships WHERE jam_id = j.id AND user_id = ? AND state != 'withdrawn')
        )
      )
      ORDER BY j.starts_at DESC LIMIT 100
    `).all(user.id, user.id, user.id);
  } else if (mode === 'sponsors') {
    rows = db.prepare(`
      SELECT ${columns} FROM jams WHERE publication = 'published' AND sponsor_brief != '' AND starts_at > ?
      ORDER BY starts_at LIMIT 100
    `).all(now());
  } else {
    const time = now();
    rows = db.prepare(`
      SELECT ${columns} FROM jams WHERE publication = 'published'
      ORDER BY ends_at <= ?, CASE WHEN ends_at > ? THEN starts_at END, ends_at DESC LIMIT 100
    `).all(time, time);
  }
  return rows.map((row) => card(row, user));
}

export function getJam(db, id, user) {
  const row = rowFor(db, id);
  visible(row, user);
  const jam = card(row, user);
  const updates = db.prepare(`
    SELECT id, kind, body, image_url AS imageUrl, work_url AS workUrl, published_at AS publishedAt
    FROM updates WHERE jam_id = ? ORDER BY published_at DESC, rowid DESC LIMIT 100
  `).all(id);
  const registrations = jam.isHost ? db.prepare(`
    SELECT users.id, users.nickname, r.kind, r.state FROM registrations r
    JOIN users ON users.id = r.user_id
    WHERE r.jam_id = ? AND r.state != 'canceled'
    ORDER BY r.kind, r.state, users.nickname, users.id
  `).all(id) : [];
  const reviews = jam.isHost || user?.isReviewer ? db.prepare(`
    SELECT action, reason, created_at AS createdAt FROM reviews
    WHERE jam_id = ? ORDER BY rowid DESC LIMIT 20
  `).all(id) : [];
  const sponsorships = jam.isHost ? db.prepare(`
    SELECT user_id AS userId, organization, contact, offer, state FROM sponsorships
    WHERE jam_id = ? AND state != 'withdrawn' ORDER BY organization
  `).all(id) : [];
  const sponsorIntent = user && db.prepare(`
    SELECT organization, contact, offer, state FROM sponsorships WHERE jam_id = ? AND user_id = ?
  `).get(id, user.id);
  return {
    ...jam, ...readArticle(row), updates, registrations, reviews, sponsorships, sponsorIntent: sponsorIntent || null,
    canReview: Boolean(user?.isReviewer && !jam.isHost),
    signupState: registrationState(db, id, user?.id || '', 'participant') || '',
    audienceState: registrationState(db, id, user?.id || '', 'audience') || '',
    registrationCount: confirmedCount(db, id, 'participant'),
    audienceCount: confirmedCount(db, id, 'audience')
  };
}

export function saveJam(db, user, body, id) {
  const jamId = id || uuid();
  transaction(db, () => {
    const old = id ? ownJam(db, id, user) : null;
    if (old && ![...draftStates, 'published'].includes(old.publication)) {
      throw new HttpError(409, '当前状态无法编辑');
    }
    const title = field(body.title, '活动名称', 60);
    const description = field(body.description, '活动介绍', 2000);
    const venue = field(body.venue, '地点或线上入口', 300);
    const schedule = field(body.schedule, '关键日程', 2000, false);
    const submissionUrl = httpsLink(body.submissionUrl, '作品提交入口');
    const sponsorBrief = field(body.sponsorBrief, '合作需求', 1000, false);
    const startsAt = iso(body.startsAt);
    const endsAt = iso(body.endsAt);
    const signupDeadline = body.signupDeadline ? iso(body.signupDeadline) : '';
    const editedAt = now();
    if (endsAt <= startsAt) throw new HttpError(400, '结束时间需晚于开始时间');
    if (signupDeadline && signupDeadline > startsAt) throw new HttpError(400, '报名截止不能晚于活动开始');
    if (!old && startsAt <= editedAt) throw new HttpError(400, '新活动需在未来开始');
    const signupMode = choice(body.signupMode ?? 'instant', ['instant', 'review'], '报名确认方式');
    const audience = choice(body.audience ?? 'none', ['none', 'public', 'reservation'], '观众开放方式');
    const capacity = limit(body.capacity ?? 0);
    const audienceCapacity = limit(body.audienceCapacity ?? 0);
    const { coverUrl, contentBlocks, contentRevision } = updatedArticle(body, old);
    if (old) {
      if (old.publication === 'published' && (title !== old.title || description !== old.description ||
          sponsorBrief !== old.sponsorBrief)) {
        throw new HttpError(409, '活动已发布，名称、介绍和赞助需求已锁定，可用动态补充公开说明');
      }
      if (old.publication === 'published' && old.startsAt <= editedAt && startsAt !== old.startsAt) {
        throw new HttpError(409, '活动开始后无法修改开始时间');
      }
      if (old.publication === 'published' && old.endsAt <= editedAt && endsAt !== old.endsAt) {
        throw new HttpError(409, '活动结束后无法修改结束时间');
      }
      if ((capacity && capacity < confirmedCount(db, id, 'participant')) ||
          (audienceCapacity && audienceCapacity < confirmedCount(db, id, 'audience'))) {
        throw new HttpError(409, '可用名额不得少于已确认的报名人数');
      }
      db.prepare(`
        UPDATE jams SET title = ?, description = ?, venue = ?, schedule = ?, submission_url = ?,
        starts_at = ?, ends_at = ?, signup_deadline = ?, signup_mode = ?, capacity = ?,
          audience = ?, audience_capacity = ?, sponsor_brief = ?, edited_at = ?,
          cover_url = ?, content_blocks = ?, content_revision = ? WHERE id = ?
      `).run(title, description, venue, schedule, submissionUrl, startsAt, endsAt, signupDeadline, signupMode,
        capacity, audience, audienceCapacity, sponsorBrief, editedAt, coverUrl, contentBlocks, contentRevision, id);
    } else {
      db.prepare(`
        INSERT INTO jams (id, host_id, title, description, venue, schedule, submission_url, starts_at,
          ends_at, signup_deadline, signup_mode, capacity, audience, audience_capacity, sponsor_brief, edited_at,
          cover_url, content_blocks, content_revision, publication)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')
      `).run(jamId, user.id, title, description, venue, schedule, submissionUrl, startsAt, endsAt, signupDeadline,
        signupMode, capacity, audience, audienceCapacity, sponsorBrief, editedAt, coverUrl, contentBlocks, contentRevision);
    }
  });
  return getJam(db, jamId, user);
}

export function changePublication(db, id, user, input) {
  const action = choice(input.action, ['submit', 'withdraw', 'approve', 'return', 'cancel', 'take_down'], '发布操作');
  const reason = field(input.reason, '审核或取消说明', 500, ['return', 'cancel', 'take_down'].includes(action));
  const reviewerAction = ['approve', 'return', 'take_down'].includes(action);
  const rules = {
    submit: { from: ['draft', 'returned'], to: 'pending' },
    withdraw: { from: ['pending'], to: 'draft' },
    approve: { from: ['pending'], to: 'published' },
    return: { from: ['pending'], to: 'returned' },
    cancel: { from: ['published'], to: 'canceled' },
    take_down: { from: ['published', 'canceled'], to: 'taken_down' }
  };
  transaction(db, () => {
    if (reviewerAction && !user.isReviewer) throw new HttpError(403, '仅平台审核员可操作');
    const row = reviewerAction ? rowFor(db, id) : ownJam(db, id, user);
    if (reviewerAction && row.hostId === user.id) throw new HttpError(403, '请由其他审核员处理自己的活动');
    const rule = rules[action];
    if (!rule.from.includes(row.publication)) throw new HttpError(409, '当前状态无法进行此操作');
    if (action === 'approve') {
      const page = db.prepare('SELECT revision FROM jam_page_packages WHERE jam_id = ?').get(id);
      if (page && page.revision !== input.pageRevision) throw new HttpError(409, '专页版本已变化，请刷新并重新核对');
    }
    if (action === 'cancel' && row.endsAt <= now()) throw new HttpError(409, '活动已结束');
    if (['submit', 'approve'].includes(action) && row.signupDeadline <= now()) {
      throw new HttpError(409, '报名已截止，请先更新时间');
    }
    const time = now();
    db.prepare('UPDATE jams SET publication = ?, edited_at = ? WHERE id = ?').run(rule.to, time, id);
    if (action === 'submit') revokeEditorToken(db, id);
    db.prepare('INSERT INTO reviews VALUES (?, ?, ?, ?, ?)').run(id, user.id, action, reason, time);
    if (action === 'cancel') {
      db.prepare("INSERT INTO updates VALUES (?, ?, 'notice', ?, '', '', ?)").run(uuid(), id, '活动取消。' + reason, time);
    }
  });
  return getJam(db, id, user);
}

export function setRegistration(db, id, user, kind, join) {
  choice(kind, ['participant', 'audience'], '报名类型');
  transaction(db, () => {
    const row = rowFor(db, id);
    visible(row, user);
    if (row.publication !== 'published' || row.hostId === user.id) {
      throw new HttpError(409, '当前无法报名或预约');
    }
    const previous = registrationState(db, id, user.id, kind);
    if (!join) {
      if (!previous || previous === 'canceled') return;
      if (row.startsAt <= now()) throw new HttpError(409, '活动开始后无法取消');
      db.prepare("UPDATE registrations SET state = 'canceled' WHERE jam_id = ? AND user_id = ? AND kind = ?")
        .run(id, user.id, kind);
      return;
    }
    if (previous === 'pending' || previous === 'confirmed') return;
    if (previous === 'declined') throw new HttpError(409, '报名未通过，请联系发起人');
    const info = card(row, user);
    const open = kind === 'participant' ? info.participantOpen : info.audienceOpen;
    if (!open) throw new HttpError(409, '当前报名入口已关闭');
    const capacity = kind === 'participant' ? row.capacity : row.audienceCapacity;
    if (capacity && confirmedCount(db, id, kind) >= capacity) throw new HttpError(409, '名额已满');
    const state = kind === 'participant' && row.signupMode === 'review' ? 'pending' : 'confirmed';
    db.prepare(`
      INSERT INTO registrations VALUES (?, ?, ?, ?)
      ON CONFLICT(jam_id, user_id, kind) DO UPDATE SET state = excluded.state
    `).run(id, user.id, kind, state);
  });
  return getJam(db, id, user);
}

export function decideRegistration(db, id, user, data) {
  const kind = choice(data.kind, ['participant', 'audience'], '报名类型');
  const state = choice(data.state, ['confirmed', 'declined'], '确认操作');
  const applicantId = field(data.userId, '报名账号', 36);
  transaction(db, () => {
    const row = ownJam(db, id, user);
    if (row.publication !== 'published' || row.startsAt <= now()) throw new HttpError(409, '当前无法处理报名');
    const previous = registrationState(db, id, applicantId, kind);
    if (previous === state) return;
    if (previous !== 'pending') throw new HttpError(409, '只能处理待确认报名');
    const capacity = kind === 'participant' ? row.capacity : row.audienceCapacity;
    if (state === 'confirmed' && capacity && confirmedCount(db, id, kind) >= capacity) throw new HttpError(409, '名额已满');
    db.prepare('UPDATE registrations SET state = ? WHERE jam_id = ? AND user_id = ? AND kind = ?')
      .run(state, id, applicantId, kind);
  });
  return getJam(db, id, user);
}

export function publishUpdate(db, id, user, input) {
  const jam = ownJam(db, id, user);
  if (jam.publication !== 'published') throw new HttpError(409, '活动发布后可更新动态');
  const kind = choice(input.kind, ['notice', 'recap'], '动态类型');
  if (kind === 'recap' && jam.endsAt > now()) throw new HttpError(409, '活动结束后即可发布回顾');
  const body = field(input.body, '动态内容', 2000);
  const imageUrl = httpsLink(input.imageUrl, '照片链接');
  const workUrl = httpsLink(input.workUrl, '作品或相册链接');
  db.prepare('INSERT INTO updates VALUES (?, ?, ?, ?, ?, ?, ?)').run(uuid(), id, kind, body, imageUrl, workUrl, now());
  return getJam(db, id, user);
}

export function setSponsorship(db, id, user, input) {
  transaction(db, () => {
    const row = rowFor(db, id);
    visible(row, user);
    const prior = db.prepare('SELECT state FROM sponsorships WHERE jam_id = ? AND user_id = ?').get(id, user.id)?.state;
    if (input.action === 'withdraw') {
      if (prior === 'pending') {
        db.prepare("UPDATE sponsorships SET state = 'withdrawn' WHERE jam_id = ? AND user_id = ?").run(id, user.id);
      }
      return;
    }
    if (!card(row, user).sponsorshipOpen || row.hostId === user.id) throw new HttpError(409, '当前未开放合作意向');
    if (prior && !['withdrawn', 'pending'].includes(prior)) throw new HttpError(409, '意向已处理，请联系发起人');
    const organization = field(input.organization, '机构或团队', 60);
    const contact = field(input.contact, '联系方式', 120);
    const offer = field(input.offer, '合作意向', 500);
    db.prepare(`
      INSERT INTO sponsorships VALUES (?, ?, ?, ?, ?, 'pending')
      ON CONFLICT(jam_id, user_id) DO UPDATE SET organization = excluded.organization,
        contact = excluded.contact, offer = excluded.offer, state = 'pending'
    `).run(id, user.id, organization, contact, offer);
  });
  return getJam(db, id, user);
}

export function decideSponsorship(db, id, user, input) {
  const state = choice(input.state, ['accepted', 'declined', 'delivered'], '合作状态');
  const sponsorId = field(input.userId, '合作账号', 36);
  transaction(db, () => {
    const row = ownJam(db, id, user);
    if (row.publication !== 'published') throw new HttpError(409, '当前无法处理合作');
    const prior = db.prepare('SELECT state FROM sponsorships WHERE jam_id = ? AND user_id = ?').get(id, sponsorId)?.state;
    if (prior === state) return;
    if (prior !== (state === 'delivered' ? 'accepted' : 'pending')) throw new HttpError(409, '当前状态不能更新');
    db.prepare('UPDATE sponsorships SET state = ? WHERE jam_id = ? AND user_id = ?').run(state, id, sponsorId);
  });
  return getJam(db, id, user);
}
