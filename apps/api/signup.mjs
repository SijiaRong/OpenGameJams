import { HttpError } from './auth.mjs';
import { field } from './jams.mjs';

export function migrate(db) {
  db.exec(`
    CREATE TABLE signup_forms (
      jam_id TEXT PRIMARY KEY REFERENCES jams(id),
      revision INTEGER NOT NULL,
      questions TEXT NOT NULL
    ) STRICT;
    CREATE TABLE signup_answers (
      jam_id TEXT NOT NULL REFERENCES signup_forms(jam_id),
      user_id TEXT NOT NULL REFERENCES users(id),
      answers TEXT NOT NULL,
      PRIMARY KEY (jam_id, user_id)
    ) STRICT;
    CREATE TABLE signup_profiles (
      jam_id TEXT NOT NULL REFERENCES jams(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      skills TEXT NOT NULL,
      PRIMARY KEY (jam_id, user_id)
    ) STRICT;
    CREATE TRIGGER signup_withdraw AFTER UPDATE OF state ON registrations
    WHEN NEW.kind = 'participant' AND NEW.state = 'canceled'
    BEGIN
      DELETE FROM signup_profiles WHERE jam_id = NEW.jam_id AND user_id = NEW.user_id;
      DELETE FROM signup_answers WHERE jam_id = NEW.jam_id AND user_id = NEW.user_id;
    END;
  `);
}

function form(db, id) {
  const row = db.prepare('SELECT revision, questions FROM signup_forms WHERE jam_id = ?').get(id);
  return row ? { revision: row.revision, questions: JSON.parse(row.questions) } : { revision: 0, questions: [] };
}

function answersFor(db, id, userId) {
  const row = db.prepare('SELECT answers FROM signup_answers WHERE jam_id = ? AND user_id = ?').get(id, userId);
  return row ? JSON.parse(row.answers) : [];
}

function complete(questions, answers) {
  return questions.every((q, i) => !q.required || answers[i]);
}

export function validateSignup(db, id, userId) {
  const { questions } = form(db, id);
  if (!complete(questions, answersFor(db, id, userId))) {
    throw new HttpError(409, '请先在报名表中填写必答问题');
  }
}

function canConfigure(db, jam) {
  return jam.isHost && jam.participantOpen && !db.prepare(`
    SELECT 1 FROM registrations WHERE jam_id = ? AND kind = 'participant' AND state != 'canceled'
  `).get(jam.id);
}

function canApply(jam) {
  return jam.participantOpen && !jam.isHost && (!jam.signupState || jam.signupState === 'canceled');
}

export function view(db, jam, user) {
  const { id, isHost, signupState } = jam;
  const { revision, questions } = form(db, id);
  const answers = user ? answersFor(db, id, user.id) : [];
  const confirmed = signupState === 'confirmed';
  const discoveryOpen = confirmed && new Date().toISOString() < jam.submissionDeadline;
  const own = confirmed && db.prepare('SELECT skills FROM signup_profiles WHERE jam_id = ? AND user_id = ?')
    .get(id, user.id);
  const profiles = discoveryOpen ? db.prepare(`
    SELECT p.user_id AS userId, u.nickname, p.skills FROM signup_profiles p
    JOIN users u ON u.id = p.user_id
    JOIN registrations r ON r.jam_id = p.jam_id AND r.user_id = p.user_id
    WHERE p.jam_id = ? AND r.kind = 'participant' AND r.state = 'confirmed'
      AND p.user_id != ? AND NOT EXISTS (
        SELECT 1 FROM team_members m WHERE m.jam_id = p.jam_id AND m.user_id = p.user_id
      )
    ORDER BY u.nickname, p.user_id
  `).all(id, user.id).map(row => ({ ...row, skills: JSON.parse(row.skills) })) : [];
  // An answer saved before a failed registration is a private draft.
  const responses = isHost ? db.prepare(`
    SELECT a.user_id AS userId, u.nickname, r.state, a.answers FROM signup_answers a
    JOIN users u ON u.id = a.user_id
    JOIN registrations r ON r.jam_id = a.jam_id AND r.user_id = a.user_id
    WHERE a.jam_id = ? AND r.kind = 'participant' AND r.state != 'canceled'
    ORDER BY u.nickname, a.user_id
  `).all(id).map(row => ({ ...row, answers: JSON.parse(row.answers) })) : [];
  return {
    isHost, signupState, canConfigure: canConfigure(db, jam), canApply: canApply(jam),
    revision, questions, answers, hasQuestions: questions.length > 0, ready: complete(questions, answers),
    responses, discoveryOpen, profiles, looking: Boolean(own), skills: own ? JSON.parse(own.skills) : []
  };
}

export function act(db, jam, user, body) {
  const { id } = jam;
  if (body.action === 'profile') {
    if (jam.signupState !== 'confirmed') throw new HttpError(403, '仅已确认的参赛者可以找队');
    if (body.looking === false) {
      db.prepare('DELETE FROM signup_profiles WHERE jam_id = ? AND user_id = ?').run(id, user.id);
      return;
    }
    if (new Date().toISOString() >= jam.submissionDeadline) throw new HttpError(409, '已过找队时间');
    if (body.looking !== true || !Array.isArray(body.skills) || !body.skills.length || body.skills.length > 6) {
      throw new HttpError(400, '请确认公开并填写 1 至 6 个技能标签');
    }
    const skills = [...new Set(body.skills.map(skill => field(skill, '技能', 16)))];
    db.prepare(`
      INSERT INTO signup_profiles VALUES (?, ?, ?)
      ON CONFLICT(jam_id, user_id) DO UPDATE SET skills = excluded.skills
    `).run(id, user.id, JSON.stringify(skills));
    return;
  }
  const { revision, questions } = form(db, id);
  if (body.revision !== revision) throw new HttpError(409, '问题已更新，请刷新后重试');
  if (body.action === 'configure') {
    if (!jam.isHost) throw new HttpError(403, '仅发起人可设置问题');
    if (!canConfigure(db, jam)) throw new HttpError(409, '已有参赛报名或报名已截止，问题已锁定');
    if (!Array.isArray(body.questions) || body.questions.length > 8) throw new HttpError(400, '最多设置 8 个问题');
    const next = body.questions.map(q => {
      if (typeof q?.required !== 'boolean') throw new HttpError(400, '请选择是否必答');
      return { label: field(q.label, '问题', 80), required: q.required };
    });
    if (new Set(next.map(q => q.label)).size !== next.length) throw new HttpError(400, '问题不能重复');
    db.prepare('DELETE FROM signup_answers WHERE jam_id = ?').run(id);
    db.prepare(`
      INSERT INTO signup_forms VALUES (?, ?, ?)
      ON CONFLICT(jam_id) DO UPDATE SET revision = excluded.revision, questions = excluded.questions
    `).run(id, revision + 1, JSON.stringify(next));
    return;
  }
  if (body.action === 'answer') {
    if (!canApply(jam)) throw new HttpError(409, '当前无法填写报名表');
    if (!questions.length || !Array.isArray(body.answers) || body.answers.length !== questions.length) {
      throw new HttpError(400, '请核对问题和答案数量');
    }
    const answers = questions.map((q, i) => field(body.answers[i], '第 ' + (i + 1) + ' 题答案', 240, q.required));
    db.prepare(`
      INSERT INTO signup_answers VALUES (?, ?, ?)
      ON CONFLICT(jam_id, user_id) DO UPDATE SET answers = excluded.answers
    `).run(id, user.id, JSON.stringify(answers));
    return;
  }
  throw new HttpError(400, '报名表操作无效');
}
