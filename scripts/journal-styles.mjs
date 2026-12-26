import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// Preserve the existing cascade, relative paths and local development files.
export async function buildStyles(html, read = path => readFile(path, 'utf8')) {
    const links = [...html.matchAll(/<link rel="stylesheet" href="\/css\/([\w-]+\.css)">/g)];
    if (!links.length) return null;
    const css = (await Promise.all(links.map(match => read('css/' + match[1])))).join('\n');
    const hash = createHash('sha256').update(css).digest('hex').slice(0, 20);
    const filename = 'css/journal-' + hash + '.css';
    for (const [index, link] of links.entries()) {
        html = html.replace(link[0], index === 0 ? '<link rel="stylesheet" href="/' + filename + '">' : '');
    }
    return { filename, html, css };
}
// Package both artifacts before the static host enumerates its files.
export async function styleAssets() {
    const result = await buildStyles(await readFile('index.html', 'utf8'));
    if (!result) throw new Error('No journal styles found');
    return new Map([['index.html', result.html], [result.filename, result.css]]);
}
