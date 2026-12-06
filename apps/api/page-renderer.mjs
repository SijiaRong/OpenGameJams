import { randomBytes } from 'node:crypto';
import { partnerLabels, themes } from './page-packages.mjs';

const characters = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => characters[character]);
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' });
const wechatBridge = 'https://res.wx.qq.com/open/js/jweixin-1.6.0.js';

function partyHtml(party, assets) {
  const logo = party.logo
    ? '<img class="logo" src="' + escape(assets[party.logo]) + '" alt="" width="52" height="52">'
    : '';
  return '<li>' + logo + '<strong>' + escape(party.name) + '</strong></li>';
}

function registrationHtml(jam, preview) {
  const action = (kind, label, limit, count) => limit && count >= limit
    ? '<button type="button" disabled>' + label + '名额已满</button>'
    : '<button type="button" data-ogj-signup="' + kind + '">' + label + '</button>';
  const actions = [
    jam.participantOpen && action('participant', '报名参赛', jam.capacity, jam.registrationCount),
    jam.audienceOpen && action('audience', '报名观赛', jam.audienceCapacity, jam.audienceCount)
  ].filter(Boolean).join('');
  const content = preview
    ? '<button type="button" disabled>报名参赛</button>' +
      (jam.audience === 'reservation' ? '<button type="button" disabled>报名观赛</button>' : '') +
      '<p>预览模式 · 活动发布后可在小程序内报名。</p>'
    : actions || (jam.audience === 'public' && jam.publication === 'published'
      ? '<p>公开展示无需预约，请查看活动安排。</p>'
      : '<p>当前报名已关闭，请留意活动动态。</p>');
  return '<section class="panel" aria-labelledby="registration-title"><h2 id="registration-title">活动报名</h2>' +
    content + '<p id="signup-feedback" role="status" hidden></p></section>';
}

function sectionHtml(section, index, jam, page, preview) {
  switch (section.type) {
    case 'intro':
      return '<section class="panel"><h2>赛事介绍</h2><p class="description">' + escape(jam.description) + '</p></section>';
    case 'organizer':
      return '<section class="panel"><h2>主办方</h2><ul class="parties">' + partyHtml(page.organizer, page.assets) + '</ul></section>';
    case 'partners': {
      const groups = Object.entries(partnerLabels).map(([role, label]) => {
        const parties = page.partners.filter((item) => item.role === role);
        if (!parties.length) return '';
        return '<h3>' + label + '</h3><ul class="parties">' + parties.map((item) => partyHtml(item, page.assets)).join('') + '</ul>';
      }).join('');
      return '<section class="panel"><h2>合作方</h2>' + (groups || '<p>暂无合作方</p>') + '</section>';
    }
    case 'registration':
      return registrationHtml(jam, preview);
    default:
      return '<div class="custom-frame" data-ogj-block="' + index + '"><div></div></div>';
  }
}

const sdk = String.raw`
const config = JSON.parse(document.getElementById('ogj-page-config').textContent);
for (const slot of document.querySelectorAll('[data-ogj-block]')) {
  const block = config.sections[Number(slot.getAttribute('data-ogj-block'))];
  const style = document.createElement('style');
  style.textContent = ':host{display:block}*,*::before,*::after{box-sizing:border-box}img{max-width:100%;height:auto}' + block.css;
  const template = document.createElement('template');
  template.innerHTML = block.html;
  for (const image of template.content.querySelectorAll('img[data-ogj-asset]')) {
    image.src = config.assets[image.getAttribute('data-ogj-asset')];
    image.loading = 'lazy';
  }
  const root = slot.firstElementChild.attachShadow({ mode: 'closed' });
  root.append(style, template.content);
}
const feedback = document.getElementById('signup-feedback');
function showFeedback(message) {
  feedback.textContent = message;
  feedback.hidden = false;
}
for (const button of document.querySelectorAll('[data-ogj-signup]')) {
  button.addEventListener('click', () => {
    if (/MicroMessenger/i.test(navigator.userAgent) && window.wx?.miniProgram) {
      window.wx.miniProgram.getEnv(({ miniprogram }) => {
        if (!miniprogram) {
          showFeedback('请在 OpenGameJams 微信小程序内打开这个活动并报名。');
          return;
        }
        window.wx.miniProgram.navigateTo({
          url: '/pages/jam/index?id=' + config.id + '&target=' + button.dataset.ogjSignup,
          fail: () => showFeedback('请返回小程序活动详情完成报名。')
        });
      });
      return;
    }
    showFeedback('请在 OpenGameJams 微信小程序内打开这个活动并报名。');
  });
}
`;

export function respondPage(res, { jam, preview, page }) {
  const nonce = randomBytes(16).toString('base64');
  const theme = themes[page.theme];
  const config = JSON.stringify({
    id: jam.id, sections: page.sections, assets: page.assets
  }).replaceAll('<', '\\u003c');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}' ${wechatBridge}; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': preview ? 'noindex, nofollow' : 'index, follow'
  });
  res.end(`<!doctype html>
<html lang="zh-Hans">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escape(jam.title)} · OpenGameJams</title>
<style>
:root{color-scheme:${page.theme === 'arena' ? 'dark' : 'light'};--bg:${theme.background};--panel:${theme.panel};--text:${theme.text};--accent:${theme.accent};--button-text:${theme.buttonText}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 system-ui,sans-serif}
main{max-width:44rem;margin:auto;padding:1rem 1rem calc(2rem + env(safe-area-inset-bottom));overflow-wrap:anywhere}
header,.panel{background:var(--panel);border:1px solid currentColor;border-radius:1rem;padding:1.125rem;margin-bottom:.85rem}
header{border-top:.5rem solid var(--accent)}
h1,h2,h3{line-height:1.2;margin:0 0 .65rem}h1{font-size:clamp(1.7rem,7vw,2.6rem)}h2{font-size:1.25rem}h3{font-size:.95rem;margin-top:1rem}
p{margin:.5rem 0}.description{white-space:pre-wrap}.eyebrow{font-weight:700;font-size:.8rem;letter-spacing:.04em}
.custom-frame{position:relative;isolation:isolate;contain:paint;overflow:auto;max-height:64rem;margin-bottom:.85rem;border-radius:1rem}
button{min-height:44px;margin:.25rem .5rem .25rem 0;padding:.55rem 1rem;border:1px solid var(--button-text);border-radius:.6rem;background:var(--accent);color:var(--button-text);font:inherit;font-weight:700;cursor:pointer}
button:disabled{background:transparent;color:inherit;border-color:currentColor;opacity:.72;cursor:default}
button:focus-visible{outline:2px solid currentColor;outline-offset:3px}
.parties{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.75rem}
.parties li{display:flex;align-items:center;gap:.5rem}.logo{border-radius:.65rem;background:white;object-fit:contain;padding:.25rem}
</style>
${preview ? '' : '<script defer src="' + wechatBridge + '"></script>'}
</head>
<body><main>
<header>
<p class="eyebrow">OpenGameJams · ${preview ? '专页预览' : escape(jam.status)}</p>
<h1>${escape(jam.title)}</h1>
<p>${date.format(new Date(jam.startsAt))} 至 ${date.format(new Date(jam.endsAt))}（北京时间）</p>
<p>${escape(jam.venue)}</p>
</header>
${page.sections.map((section, index) => sectionHtml(section, index, jam, page, preview)).join('\n')}
</main>
<script type="application/json" id="ogj-page-config" nonce="${nonce}">${config}</script>
<script nonce="${nonce}">${sdk}</script>
</body></html>`);
}
