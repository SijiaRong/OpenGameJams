#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { readPagePackage } from './page-package.mjs';

const usage = `OpenGameJams 活动图文编辑

  ogj show <活动 ID>                读取草稿图文和内容版本，输出 JSON
  ogj save <活动 ID> <文件或 ->     保存 JSON，使用 - 从标准输入读取
  ogj preview <活动 ID>            输出已保存草稿的 HTML 预览
  ogj page-status <活动 ID>        读取活动专页版本
  ogj page-upload <活动 ID> <目录> <版本>  将 SDK 专页包上传到草稿
  ogj page-preview <活动 ID>       生成 15 分钟有效的专页预览地址
  ogj page-clear <活动 ID> <版本>  移除草稿上的活动专页

环境变量
  OGJ_API_URL      OpenGameJams API 地址，正式环境使用 HTTPS
  OGJ_EDITOR_TOKEN 从活动详情的「Agent 编辑权限」生成的令牌

编辑 JSON 中的 coverUrl 和 contentBlocks，保留 contentRevision。
先读取最新版本再修改。保存属于草稿操作，送审在小程序进行。`;

function configuration() {
  const value = process.env.OGJ_API_URL;
  const token = process.env.OGJ_EDITOR_TOKEN;
  if (!value || !token) throw new Error('请配置 OGJ_API_URL 和 OGJ_EDITOR_TOKEN');
  const base = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback)) {
    throw new Error('正式 API 地址须使用 HTTPS，本地演示可使用回环 HTTP 地址');
  }
  if (base.username || base.password || base.search || base.hash) throw new Error('API 地址格式无效');
  return { base: base.href.replace(/\/$/, ''), token };
}

async function apiRequest(id, action, method = 'GET', body) {
  const { base, token } = configuration();
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${base}/api/jams/${id}/${action}`, {
    headers, method, body: body && JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`HTTP ${response.status} · ${data?.message || '编辑请求失败'}`);
  if (!data) throw new Error('API 返回了无效的响应');
  return data;
}

async function readInput(path) {
  if (path !== '-') return readFile(path, 'utf8');
  let input = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
  return input;
}

async function readEdit(path, id) {
  let data;
  try {
    data = JSON.parse(await readInput(path));
  } catch {
    throw new Error('无法读取活动 JSON 文件');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Object.keys(data).every((key) => [
        'id', 'title', 'description', 'publication', 'coverUrl', 'contentBlocks', 'contentRevision'
      ].includes(key))) {
    throw new Error('请使用 ogj show 输出的 JSON 格式');
  }
  if (data.id !== undefined && data.id !== id) throw new Error('JSON 中的活动 ID 与命令不一致');
  if (!Number.isInteger(data.contentRevision) || data.contentRevision < 0) {
    throw new Error('请保留 ogj show 返回的 contentRevision');
  }
  const { coverUrl, contentBlocks, contentRevision } = data;
  if (coverUrl === undefined && contentBlocks === undefined) throw new Error('请提供封面或图文区块');
  return { coverUrl, contentBlocks, contentRevision };
}

const htmlCharacters = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => htmlCharacters[character]);

function picture(value, caption) {
  let url;
  try { url = new URL(value); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  const label = escapeHtml(caption);
  return `<figure><img src="${escapeHtml(url.href)}" alt="${label}" referrerpolicy="no-referrer">${label ? '<figcaption>' + label + '</figcaption>' : ''}</figure>`;
}

function blockHtml(block) {
  switch (block.type) {
    case 'heading': return `<h2>${escapeHtml(block.text)}</h2>`;
    case 'text': return `<p>${escapeHtml(block.text)}</p>`;
    case 'image': return picture(block.url, block.caption);
    case 'faq': return `<details open><summary>${escapeHtml(block.question)}</summary><p>${escapeHtml(block.answer)}</p></details>`;
    default: return '';
  }
}

function previewHtml(jam) {
  const title = escapeHtml(jam.title);
  return `<!doctype html>
<html lang="zh-Hans">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https:; base-uri 'none'">
<title>${title} · 活动详情预览</title>
<style>
body{margin:0;background:#fffdf4;color:#151b1d;font:16px/1.6 system-ui,sans-serif}
main{max-width:38rem;margin:auto;padding:1.25rem;overflow-wrap:anywhere}
header{padding:1rem;background:#ffd544;border:1px solid;border-radius:.7rem}
h1,h2{line-height:1.25}h1{margin:0}p{white-space:pre-wrap}figure{margin:1rem 0}
img{display:block;max-width:100%;max-height:24rem;border-radius:.6rem}
figcaption,small{color:#615b55}summary{font-weight:700}
</style>
<main>
<header><small>OpenGameJams · 活动详情预览</small><h1>${title}</h1></header>
${picture(jam.coverUrl, '')}
<p>${escapeHtml(jam.description)}</p>
${jam.contentBlocks.map(blockHtml).join('\n')}
</main>
</html>
`;
}

async function main([command, id, ...args]) {
  if (!command || command === '--help' || command === '-h') return process.stdout.write(usage + '\n');
  const argumentCount = { show: 0, save: 1, preview: 0, 'page-status': 0, 'page-upload': 2, 'page-preview': 0, 'page-clear': 1 };
  if (!Object.hasOwn(argumentCount, command) || args.length !== argumentCount[command] ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id || '') ||
      args.some((arg) => !arg)) {
    throw new Error('参数有误，请运行 ogj --help');
  }
  let output;
  if (command === 'page-upload' || command === 'page-clear') {
    const version = args.at(-1);
    if (!/^\d+$/.test(version) || !Number.isSafeInteger(Number(version))) throw new Error('请提供 page-status 返回的版本');
    const page = command === 'page-upload' ? await readPagePackage(args[0]) : null;
    output = await apiRequest(id, 'page-package', 'PUT', { revision: Number(version), package: page });
  } else if (command === 'page-status') {
    output = await apiRequest(id, 'page-package');
  } else if (command === 'page-preview') {
    output = await apiRequest(id, 'page-preview', 'POST');
    output.url = new URL(output.url, configuration().base).href;
  } else {
    const body = command === 'save' ? await readEdit(args[0], id) : undefined;
    output = await apiRequest(id, 'editor', body ? 'PUT' : 'GET', body);
    if (!Array.isArray(output.contentBlocks)) throw new Error('API 返回了无效的活动详情');
    if (command === 'preview') return process.stdout.write(previewHtml(output));
  }
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
