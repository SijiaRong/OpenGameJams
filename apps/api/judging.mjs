import { HttpError } from './auth.mjs';
import { field } from './jams.mjs';

export function migrate(db) {
  db.exec(`
    CREATE TABLE judging (
      jam_id TEXT PRIMARY KEY REFERENCES jams(id),
      awards TEXT NOT NULL,
      criteria TEXT NOT NULL,
      voting INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('open', 'review', 'published')),
      winners TEXT NOT NULL DEFAULT '[]'
    ) STRICT;
    CREATE TABLE judging_tasks (
      jam_id TEXT NOT NULL REFERENCES judging(jam_id),
      work_id TEXT NOT NULL REFERENCES works(id),
      judge_id TEXT NOT NULL REFERENCES users(id),
      scores TEXT,
      PRIMARY KEY(jam_id, work_id, judge_id)
    ) STRICT;
    CREATE TABLE judging_votes (
      jam_id TEXT NOT NULL REFERENCES judging(jam_id),
      voter_id TEXT NOT NULL REFERENCES users(id),
      work_id TEXT NOT NULL REFERENCES works(id),
      PRIMARY KEY(jam_id, voter_id)
    ) STRICT;
  `);
}

function settings(db, id) {
  const row = db.prepare('SELECT * FROM judging WHERE jam_id = ?').get(id);
  if (!row) return { state: 'off' };
  return {
    state: row.state, voting: Boolean(row.voting),
    awards: JSON.parse(row.awards), criteria: JSON.parse(row.criteria), winners: JSON.parse(row.winners)
  };
}

function names(values, label) {
  if (!Array.isArray(values) || !values.length || values.length > 8) {
    throw new HttpError(400, label + '需填写 1 至 8 项');
  }
  const list = values.map(value => field(value, label, 30));
  if (new Set(list).size !== list.length) throw new HttpError(400, label + '不能重复');
  return JSON.stringify(list);
}

function gallery(db, id, userId) {
  return db.prepare(`
    SELECT w.id, w.title, w.authors, w.url, (t.captain_id = ? OR EXISTS (
      SELECT 1 FROM team_members m WHERE m.jam_id = w.jam_id AND m.team_id = w.team_id AND m.user_id = ?
    )) AS own
    FROM works w JOIN teams t ON t.id = w.team_id AND t.jam_id = w.jam_id
    WHERE w.jam_id = ? AND w.status = 'published' AND w.consent = 1
    ORDER BY w.title, w.id
  `).all(userId, userId, id);
}

export function view(db, jam, user) {
  const { state, voting, awards, criteria, winners } = settings(db, jam.id);
  const isHost = jam.isHost;
  if (state === 'off') return { state, isHost, works: [], results: [] };
  const userId = user?.id || '';
  const vote = db.prepare('SELECT work_id FROM judging_votes WHERE jam_id = ? AND voter_id = ?')
    .get(jam.id, userId)?.work_id;
  const works = gallery(db, jam.id, userId).map(({ own, ...work }) => ({
    ...work, voted: vote === work.id, canVote: voting && !vote && !own && state === 'open'
  }));
  const byId = new Map(works.map(work => [work.id, work]));
  const data = { state, isHost, voting, awards, criteria, works, results: [] };

  // Only the host receives the score sheets and vote totals during review.
  if (isHost || state === 'published') {
    const counts = db.prepare(`
      SELECT work_id, count(*) AS total FROM judging_votes WHERE jam_id = ? GROUP BY work_id
    `).all(jam.id);
    for (const work of works) {
      work.votes = 0;
      work.average = null;
      if (isHost) work.tasks = [];
    }
    for (const { work_id, total } of counts) {
      if (byId.has(work_id)) byId.get(work_id).votes = total;
    }
    const tasks = db.prepare(`
      SELECT t.work_id, t.judge_id AS judgeId, u.nickname, t.scores
      FROM judging_tasks t JOIN users u ON t.judge_id = u.id WHERE t.jam_id = ?
    `).all(jam.id);
    const totals = new Map();
    for (const task of tasks) {
      const work = byId.get(task.work_id);
      if (!work) continue;
      const scores = JSON.parse(task.scores);
      if (isHost) work.tasks.push({ judgeId: task.judgeId, nickname: task.nickname, scores });
      if (!scores) continue;
      const total = totals.get(work.id) || { sum: 0, count: 0 };
      total.sum += scores.reduce((sum, n) => sum + n, 0);
      total.count += scores.length;
      totals.set(work.id, total);
      work.average = Number((total.sum / total.count).toFixed(2));
    }
    data.results = winners.map((id, index) => {
      const work = byId.get(id);
      return work && { award: awards[index], workId: id, title: work.title, authors: work.authors, url: work.url };
    }).filter(Boolean);
  }
  if (state === 'open' && user) {
    for (const task of db.prepare('SELECT work_id, scores FROM judging_tasks WHERE jam_id = ? AND judge_id = ?')
      .all(jam.id, userId)) {
      const work = byId.get(task.work_id);
      if (work) work.myScores = JSON.parse(task.scores) || [];
    }
  }
  return data;
}

export function act(db, jam, user, body) {
  const id = jam.id;
  const { action } = body;
  if (!['vote', 'score'].includes(action) && !jam.isHost) throw new HttpError(403, '仅发起人可管理评奖');
  const { state, criteria, voting, awards, winners } = settings(db, id);
  if (state === 'published') throw new HttpError(409, '结果已公布，不能修改');
  if (state === 'review') {
    if (action === 'publish') {
      // A stale confirmation must not publish a different shortlist after reopening.
      if (JSON.stringify(body.winners) !== JSON.stringify(winners)) throw new HttpError(409, '获奖名单已变，请刷新');
      db.prepare("UPDATE judging SET state = 'published' WHERE jam_id = ?").run(id);
    } else if (action === 'reopen') {
      db.prepare("UPDATE judging SET state = 'open', winners = '[]' WHERE jam_id = ?").run(id);
    } else throw new HttpError(409, '复核期间已暂停评分与投票');
    return;
  }

  if (action === 'configure') {
    if (state !== 'off') throw new HttpError(409, '已开启评奖');
    if (typeof body.voting !== 'boolean') throw new HttpError(400, '请选择是否开启投票');
    db.prepare("INSERT INTO judging(jam_id, awards, criteria, voting, state) VALUES (?, ?, ?, ?, 'open')")
      .run(id, names(body.awards, '奖项'), names(body.criteria, '评分维度'), Number(body.voting));
    return;
  }
  if (state === 'off') throw new HttpError(409, '尚未开启评奖');
  if (action === 'review') {
    const { works } = view(db, jam, user);
    if (works.some(work => work.tasks.some(task => !task.scores))) {
      throw new HttpError(409, '请先完成评分或移除待评任务');
    }
    if (!Array.isArray(body.winners) || body.winners.length !== awards.length ||
        !body.winners.every(key => works.some(work => work.id === key && (work.average !== null || work.votes)))) {
      throw new HttpError(400, '每项奖需选择一件已有评分或得票的展厅作品');
    }
    db.prepare("UPDATE judging SET state = 'review', winners = ? WHERE jam_id = ?")
      .run(JSON.stringify(body.winners), id);
    return;
  }

  const workId = field(body.workId, '作品编号', 36);
  const judgeId = ['assign', 'unassign'].includes(action) ? field(body.judgeId, '评委账号', 36) : user.id;
  const work = gallery(db, id, judgeId).find(item => item.id === workId);
  if (!work) throw new HttpError(404, '未找到本场已公开作品');
  if (action === 'unassign') {
    const deleted = db.prepare(`
      DELETE FROM judging_tasks WHERE jam_id = ? AND work_id = ? AND judge_id = ? AND scores IS NULL
    `).run(id, workId, judgeId);
    if (!deleted.changes) throw new HttpError(409, '只能移除待评任务');
    return;
  }
  if (work.own) throw new HttpError(403, '请回避自己队伍的作品');
  if (action === 'vote') {
    if (!voting) throw new HttpError(409, '本场未开启投票');
    const inserted = db.prepare('INSERT INTO judging_votes VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
      .run(id, user.id, workId);
    if (!inserted.changes) throw new HttpError(409, '每人每场限投一票');
  } else if (action === 'assign') {
    if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(judgeId)) throw new HttpError(404, '找不到评委账号');
    const assigned = db.prepare('INSERT INTO judging_tasks VALUES (?, ?, ?, NULL) ON CONFLICT DO NOTHING')
      .run(id, workId, judgeId);
    if (!assigned.changes) throw new HttpError(409, '该评委已分配此作品');
  } else if (action === 'score') {
    const { scores } = body;
    if (!Array.isArray(scores) || scores.length !== criteria.length ||
        !scores.every(n => Number.isInteger(n) && n >= 1 && n <= 10)) {
      throw new HttpError(400, '每项需填写 1 至 10 的整数分数');
    }
    const updated = db.prepare('UPDATE judging_tasks SET scores = ? WHERE jam_id = ? AND work_id = ? AND judge_id = ?')
      .run(JSON.stringify(scores), id, workId, user.id);
    if (!updated.changes) throw new HttpError(403, '未分配该作品的评分权限');
  } else throw new HttpError(400, '无效的评奖操作');
}
