'use strict';
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const pngData = (value) => {
    if (typeof value !== 'string') return '';
    const b64 = value.trim();
    const valid = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64);
    return valid && b64.startsWith('iVBORw0KGgo') ? b64 : '';
};
const assert = (ok, message) => { if (!ok) throw new Error('rights-view: ' + message); };
/** 渲染离线图稿核查页；rows 为 {id,title,sheet,cell,image,status,note,ingredients} 对象数组。 */
function render(rows) {
    assert(Array.isArray(rows), 'rows must be an array');
    const groups = new Map();
    rows.forEach((raw) => {
        const row = raw && typeof raw === 'object' ? raw : {};
        const sheet = String(row.sheet == null || row.sheet === '' ? '未命名图集' : row.sheet);
        if (!groups.has(sheet)) groups.set(sheet, []);
        groups.get(sheet).push(row);
    });
    const card = (row) => {
        const b64 = pngData(row.image);
        const img = b64 ? `<img src="data:image/png;base64,${b64}" alt="${esc(row.title || '图稿')}">`
            : '<div class="noimg">无有效图片</div>';
        return `<article class="card"><div class="thumb">${img}</div><div class="body">` +
            `<h3>${esc(row.title || '未命名')}</h3>` +
            `<p><span>原料</span>${esc(row.ingredients || '—')}</p>` +
            `<p><span>格号</span>${esc(row.cell || '—')}</p>` +
            `<p><span>状态</span>${esc(row.status || '—')}</p>` +
            `<p><span>提示</span>${esc(row.note || '—')}</p>` +
            `<p class="id">ID ${esc(row.id || '—')}</p></div></article>`;
    };
    const sections = [...groups].map(([sheet, items]) =>
        `<section><h2>${esc(sheet)}<small>${items.length} 项</small></h2>` +
        `<div class="grid">${items.map(card).join('')}</div></section>`).join('');
    const content = sections || '<p class="empty">暂无待核查条目</p>';
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<title>图稿核查 · 仅供内部核查</title><style>` +
        `*{box-sizing:border-box}body{margin:0;background:#fffaf3;color:#3b2a20;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}` +
        `header,main{max-width:1200px;margin:auto;padding:16px}h1{margin:0 0 4px;font-size:22px}` +
        `.warn{margin:8px 0 0;padding:8px 12px;border:1px solid #e8a87c;border-radius:8px;background:#fff1e2;color:#7a3e1d;font-weight:600}` +
        `h2{margin:24px 0 10px;padding-bottom:6px;border-bottom:2px solid #f0c9aa;font-size:18px}h2 small{margin-left:8px;color:#9a7359;font-weight:400}` +
        `.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px}` +
        `.card{display:flex;flex-direction:column;overflow:hidden;border:1px solid #f0d6c2;border-radius:12px;background:#fff;break-inside:avoid}` +
        `.thumb{display:flex;align-items:center;justify-content:center;min-height:160px;padding:10px;background:#fdf0e4}` +
        `.thumb img{display:block;max-width:100%;max-height:240px;height:auto;image-rendering:pixelated}` +
        `.noimg,.empty{color:#9a7359}.body{padding:12px;display:flex;flex-direction:column;gap:4px}` +
        `h3{margin:0 0 4px;font-size:16px;word-break:break-word}p{margin:0;word-break:break-word}` +
        `p span{display:inline-block;min-width:3em;margin-right:6px;color:#9a7359}.id{color:#9a7359;font-size:12px}` +
        `@media print{body{background:#fff}header,main{max-width:none;padding:0}.card,.warn{box-shadow:none}` +
        `.grid{grid-template-columns:repeat(2,1fr)}h2{break-after:avoid}.thumb{min-height:0}}` +
        `</style></head><body><header><h1>图稿核查清单</h1>` +
        `<p class="warn">仅供内部人工核查，不构成授权或通过结论；请逐项比对图片与文字信息。</p></header><main>` +
        `${content}</main></body></html>`;
}
[render([]).includes('暂无待核查条目'), !render([{ sheet: '<script>', title: '<img>' }]).includes('<script>'), !render([{ image: 'abc' }]).includes('data:image/png')].forEach((ok, i) => assert(ok, 'self-check ' + i));
module.exports = { render };
