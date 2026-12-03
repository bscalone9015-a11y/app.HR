// Unisce la build della demo (dist-demo) in un solo file: dist-demo/workshift-demo.html
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist-demo';
const html = readFileSync(join(dir, 'index.html'), 'utf8');
const css = [...html.matchAll(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/g)].map((m) => readFileSync(join(dir, m[1]), 'utf8')).join('\n');
const js = [...html.matchAll(/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g)].map((m) => readFileSync(join(dir, m[1]), 'utf8')).join('\n');
const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)?.[1].replace(/<script[\s\S]*?<\/script>/g, '').trim() ?? '';

const out = `<title>WorkShift Pro Demo</title>
<meta name="theme-color" content="#0f172a">
<style>
body{background:#f8fafc;color:#0f172a}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) body{background:#020617;color:#f1f5f9}}
:root[data-theme="dark"] body{background:#020617;color:#f1f5f9}
${css}
</style>
${body}
<script type="module">
${js.replace(/<\/script/gi, '<\\/script')}
</script>
`;
writeFileSync(join(dir, 'workshift-demo.html'), out);
console.log(`dist-demo/workshift-demo.html — ${(out.length / 1024).toFixed(0)} KB`);
