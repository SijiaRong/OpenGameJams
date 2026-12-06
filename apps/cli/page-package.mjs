import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export async function readPagePackage(folder) {
  const root = await realpath(folder);
  async function inside(path, maxBytes) {
    if (typeof path !== 'string' || !path || isAbsolute(path)) throw new Error('请使用专页目录内的相对文件路径');
    const file = await realpath(resolve(root, path));
    const within = relative(root, file);
    if (!within || within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) {
      throw new Error('专页资源不能引用目录外的文件');
    }
    const info = await stat(file);
    if (!info.isFile() || info.size > maxBytes) throw new Error('专页文件过大或不是普通文件：' + path);
    return readFile(file);
  }
  const page = JSON.parse(await inside('page.json', 16 * 1024));
  if (!page || !Array.isArray(page.sections) || page.sections.length > 8) throw new Error('请检查 page.json 的组件清单');
  for (const section of page.sections) {
    if (section?.type !== 'custom') continue;
    for (const name of ['html', 'css']) {
      const fileKey = name + 'File';
      if (!Object.hasOwn(section, fileKey)) continue;
      if (Object.hasOwn(section, name)) throw new Error('请为自定义区块选择内联内容或文件，避免同时声明');
      section[name] = (await inside(section[fileKey], name === 'html' ? 40 * 1024 : 26 * 1024)).toString('utf8');
      delete section[fileKey];
    }
  }
  if (page.assets !== undefined) {
    if (!page.assets || typeof page.assets !== 'object' || Array.isArray(page.assets) || Object.keys(page.assets).length > 6) {
      throw new Error('请使用图片名到本地路径的映射，最多 6 张图片');
    }
    for (const [name, file] of Object.entries(page.assets)) {
      page.assets[name] = (await inside(file, 131250)).toString('base64');
    }
  }
  return page;
}
