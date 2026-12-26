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


// Produce the same hashed CSS on every GitHub deployment. Serverless functions
// are built by Vercel separately. Do not publish maintenance scripts or fixtures.
export async function buildPublicSite(directory) {
    const { cp, mkdir, writeFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await mkdir(directory, { recursive: true });
    const paths = ['css', 'js', 'lib', 'icons', 'partials', 'vendor', 'favicon.ico', 'lw-charts.js',
        'style.css', 'manifest.webmanifest', 'sw.js', 'robots.txt'];
    await Promise.all(paths.map(path => cp(path, join(directory, path), { recursive: true })));
    for (const [name, bytes] of await styleAssets()) await writeFile(join(directory, name), bytes);
}
if (process.argv.includes('--public-site')) await buildPublicSite('public');
