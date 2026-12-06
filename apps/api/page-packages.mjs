import { createHash, randomBytes } from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import { HttpError } from './auth.mjs';
import { transaction } from './db.mjs';
import { field, getJam, jamEditorRow } from './jams.mjs';

export const PAGE_BODY_BYTES = 768 * 1024;
const required = ['intro', 'organizer', 'partners', 'registration'];
const partnerLabels = { cohost: '协办方', sponsor: '赞助方', media: '媒体合作方', venue: '场地合作方' };
const themes = {
  paper: { background: '#fffdf4', panel: '#fff', text: '#201d17', accent: '#ffdc54', buttonText: '#201d17' },
  arena: { background: '#161820', panel: '#252834', text: '#faf8ff', accent: '#ff7256', buttonText: '#181319' }
};
const previewLifetime = 15 * 60 * 1000;
const digest = (value) => createHash('sha256').update(value).digest('hex');

function keys(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Object.keys(value).every((key) => allowed.includes(key))) {
    throw new HttpError(400, label + '格式无效，或包含不支持的字段');
  }
}

function imageAssets(input = {}) {
  const names = Object.keys(input || {});
  keys(input, names, '图片资源');
  if (names.length > 6) throw new HttpError(400, '活动专页最多可上传 6 张图片');
  return new Map(names.map((name) => {
    const value = input[name];
    if (!/^[a-z0-9_-]{1,40}$/.test(name) || typeof value !== 'string' ||
        value.length > 175000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
      throw new HttpError(400, '图片名或大小不符合活动专页规范');
    }
    const bytes = Buffer.from(value, 'base64');
    const header = bytes.subarray(0, 8).toString('hex');
    let type;
    if (header === '89504e470d0a1a0a') type = 'png';
    if (header.startsWith('ffd8ff')) type = 'jpeg';
    if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') type = 'webp';
    if (!type || bytes.toString('base64') !== value) throw new HttpError(400, '图片资源仅支持 PNG、JPEG 和 WebP');
    return [name, 'data:image/' + type + ';base64,' + value];
  }));
}

function image(assets, ref) {
  if (!assets.has(ref)) throw new HttpError(400, '请为活动专页声明使用的图片资源');
  return ref;
}

function customSection(section, assets) {
  keys(section, ['type', 'html', 'css'], '自定义区块');
  if (section.css !== undefined && typeof section.css !== 'string') throw new HttpError(400, '自定义 CSS 格式无效');
  const css = field(section.css, '自定义 CSS', 6500, false);
  const markup = field(section.html, '自定义 HTML', 10000);
  const html = sanitizeHtml(markup, {
    allowedTags: ['article', 'section', 'div', 'h2', 'h3', 'h4', 'p', 'span', 'strong', 'em', 'small',
      'ul', 'ol', 'li', 'br', 'hr', 'figure', 'figcaption', 'img', 'details', 'summary', 'dl', 'dt', 'dd'],
    allowedAttributes: { '*': ['class'], img: ['data-ogj-asset', 'alt'] },
    allowedSchemes: [],
    nestingLimit: 16,
    transformTags: {
      img: (tagName, attribs) => ({
        tagName, attribs: {
          class: attribs.class || '',
          'data-ogj-asset': image(assets, attribs.src),
          alt: field(attribs.alt, '图片替代文本', 120)
        }
      })
    }
  });
  if (!html.trim()) throw new HttpError(400, '请为自定义区块提供可展示的内容');
  return { type: 'custom', html, css };
}

export function validatePagePackage(input) {
  keys(input, ['sdkVersion', 'theme', 'organizer', 'partners', 'sections', 'assets'], '活动专页');
  if (input.sdkVersion !== 1 || typeof input.theme !== 'string' || !Object.hasOwn(themes, input.theme)) {
    throw new HttpError(400, '活动专页需要使用 SDK v1 和受支持的主题');
  }
  if (!Array.isArray(input.sections) || input.sections.length < 4 || input.sections.length > 8) {
    throw new HttpError(400, '专页需要四个必备组件，最多另加四个自定义区块');
  }
  const assets = imageAssets(input.assets);
  if (!Array.isArray(input.partners) || input.partners.length > 24) {
    throw new HttpError(400, '请填写合作方列表，最多 24 家，暂时没有合作方时可留空');
  }
  const publicParty = (entry) => ({
    name: field(entry.name, '机构名称', 70),
    logo: entry.logo === undefined ? '' : image(assets, entry.logo)
  });
  keys(input.organizer, ['name', 'logo'], '主办方');
  const organizer = publicParty(input.organizer);
  const partners = input.partners.map((partner) => {
    keys(partner, ['role', 'name', 'logo'], '合作方');
    if (typeof partner.role !== 'string' || !Object.hasOwn(partnerLabels, partner.role)) {
      throw new HttpError(400, '合作方角色无效');
    }
    return { role: partner.role, ...publicParty(partner) };
  });
  const sections = input.sections.map((section) => {
    if (section?.type === 'custom') return customSection(section, assets);
    keys(section, ['type'], 'SDK 组件');
    if (!required.includes(section.type)) throw new HttpError(400, '存在不支持的 SDK 组件');
    return { type: section.type };
  });
  for (const type of required) {
    if (sections.filter((section) => section.type === type).length !== 1) {
      throw new HttpError(400, '以下 SDK 组件必须各保留一次：intro、organizer、partners、registration');
    }
  }
  const page = { theme: input.theme, organizer, partners, sections, assets: Object.fromEntries(assets) };
  if (Buffer.byteLength(JSON.stringify(page)) > PAGE_BODY_BYTES) throw new HttpError(413, '渲染后的活动专页过大');
  return page;
}

function packageRow(db, id) {
  return db.prepare('SELECT revision, package FROM jam_page_packages WHERE jam_id = ?').get(id);
}

function packageStatus(row) {
  return { revision: row?.revision || 0, hasPage: Boolean(row?.package) };
}

export function pageStatus(db, id, user, authorization) {
  jamEditorRow(db, id, user, authorization);
  return packageStatus(packageRow(db, id));
}

export function savePagePackage(db, id, user, authorization, input) {
  return transaction(db, () => {
    jamEditorRow(db, id, user, authorization);
    keys(input, ['revision', 'package'], '上传请求');
    const { revision } = packageStatus(packageRow(db, id));
    if (!Number.isSafeInteger(input.revision) || input.revision !== revision) {
      throw new HttpError(409, '专页已更新，请读取最新版本后重试');
    }
    const page = input.package === null ? null : JSON.stringify(validatePagePackage(input.package));
    db.prepare(`
      INSERT INTO jam_page_packages VALUES (?, ?, ?)
      ON CONFLICT (jam_id) DO UPDATE SET revision = excluded.revision, package = excluded.package
    `).run(id, revision + 1, page);
    db.prepare('DELETE FROM jam_page_previews WHERE jam_id = ?').run(id);
    return { revision: revision + 1, hasPage: Boolean(page) };
  });
}

export function publicPagePath(db, jam) {
  const row = db.prepare('SELECT revision, package IS NOT NULL AS hasPage FROM jam_page_packages WHERE jam_id = ?').get(jam.id);
  const hasPage = Boolean(row?.hasPage);
  const path = '/event-pages/' + jam.id;
  return {
    pageUrl: hasPage && ['published', 'canceled'].includes(jam.publication) ? path : '',
    canPreviewPage: hasPage && !['published', 'canceled', 'taken_down'].includes(jam.publication) && (jam.isHost || jam.canReview),
    pageRevision: jam.isHost || jam.canReview ? row?.revision || 0 : undefined
  };
}

export function createPreview(db, id, user, authorization) {
  return transaction(db, () => {
    const jam = user ? getJam(db, id, user) : jamEditorRow(db, id, null, authorization);
    if (user && !jam.isHost && !jam.canReview) throw new HttpError(403, '仅组织者或审核员可以预览专页');
    if (jam.publication === 'taken_down') throw new HttpError(404, '活动专页已下架');
    const row = packageRow(db, id);
    if (!row?.package) throw new HttpError(404, '请先上传活动专页');
    const key = randomBytes(24).toString('base64url');
    const expires = Date.now() + previewLifetime;
    db.prepare('DELETE FROM jam_page_previews WHERE expires_at <= ?').run(Date.now());
    db.prepare('INSERT INTO jam_page_previews VALUES (?, ?, ?, ?)').run(digest(key), id, row.revision, expires);
    return { url: '/event-pages/' + id + '?preview=' + key, expiresAt: new Date(expires).toISOString() };
  });
}

export function getPageDocument(db, id, key) {
  const preview = key !== null;
  if (preview && (!/^[\w-]{32}$/.test(key) || !db.prepare(`
    SELECT 1 FROM jam_page_previews AS grant
    JOIN jam_page_packages AS current ON current.jam_id = grant.jam_id AND current.revision = grant.revision
    WHERE grant.digest = ? AND grant.jam_id = ? AND grant.expires_at > ?
  `).get(digest(key), id, Date.now()))) {
    throw new HttpError(404, '预览地址已失效');
  }
  const jam = getJam(db, id, preview ? { id: '', isReviewer: true } : undefined);
  const row = packageRow(db, id);
  if (!row?.package || jam.publication === 'taken_down') throw new HttpError(404, '找不到这个活动专页');
  return { jam, preview, page: JSON.parse(row.package) };
}

export { themes, partnerLabels };
