// 出貨準備圖片產生器:把「誰到齊了、誰還缺什麼」畫成 PNG,給 LINE 當圖片訊息傳。
// 用 @napi-rs/canvas(不用瀏覽器,Render 免費方案也跑得動),字型放在 fonts/ 資料夾(Noto Sans TC 子集,含Big5常用字+日文假名)。
const path = require('path');
const { createCanvas, GlobalFonts, loadImage } = require('@napi-rs/canvas');

// 字型檔在 fonts/ 資料夾;如果上傳時放錯位置(例如直接放在最外層),也一併找找看
const fs = require('fs');
function findFont(file) {
  const candidates = [
    path.join(__dirname, 'fonts', file),
    path.join(__dirname, file),
    path.join(process.cwd(), 'fonts', file),
    path.join(process.cwd(), file),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}
function loadFont(file, family) {
  const p = findFont(file);
  if (!p) { console.error(`[shipImage] 找不到字型檔 ${file}(請確認放在專案的 fonts 資料夾裡)`); return false; }
  const ok = GlobalFonts.registerFromPath(p, family);
  console.log(`[shipImage] 字型 ${file}: ${ok ? '載入成功' : '載入失敗'} (${p})`);
  return !!ok;
}
const fontsOk = loadFont('NotoSansTC-Regular.otf', 'NotoTC') & loadFont('NotoSansTC-Bold.otf', 'NotoTCBold');

const W = 900;
const PAD = 36;
const C = {
  coffee: '#6B4F3B', cream: '#F6EFE7', bg: '#FAF7F3', line: '#E7DDD1',
  text: '#3A2F26', muted: '#9A8C7E', red: '#A8432F', green: '#3B6D11', greenBg: '#EAF3DE',
  amber: '#A67C00', amberBg: '#FFF3D6', white: '#FFFFFF',
};
const F = (size, bold) => `${size}px ${bold ? 'NotoTCBold' : 'NotoTC'}`;

function fit(ctx, text, maxW) {
  text = String(text || '');
  if (ctx.measureText(text).width <= maxW) return text;
  while (text.length > 1 && ctx.measureText(text + '…').width > maxW) text = text.slice(0, -1);
  return text + '…';
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function chip(ctx, text, rightX, y, fg, bg, size = 22) {
  ctx.font = F(size, false);
  const w = ctx.measureText(text).width + 24;
  const h = size + 14;
  ctx.fillStyle = bg;
  roundRect(ctx, rightX - w, y, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rightX - w + 12, y + h / 2 + 1);
  return w;
}

const qtySum = (list) => list.reduce((s, x) => s + (Number(x.qty) || 0), 0);
const MAX_MISSING_LINES = 3;

// ----- 區塊:每個區塊有 height 和 draw(ctx, y),方便分頁 -----
function headerBlock(title, sub) {
  return {
    height: 120,
    draw(ctx, y) {
      ctx.fillStyle = C.coffee;
      ctx.fillRect(0, y, W, 120);
      ctx.fillStyle = C.white;
      ctx.textBaseline = 'alphabetic';
      ctx.font = F(44, true);
      ctx.fillText(title, PAD, y + 58);
      ctx.font = F(24, false);
      ctx.fillStyle = '#E9DCCB';
      ctx.fillText(sub, PAD, y + 98);
    },
  };
}

function sectionBlock(text, count, unit = '位') {
  return {
    height: 76,
    draw(ctx, y) {
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, y, W, 76);
      ctx.fillStyle = C.coffee;
      ctx.textBaseline = 'alphabetic';
      ctx.font = F(30, true);
      ctx.fillText(text, PAD, y + 52);
      const w = ctx.measureText(text).width;
      ctx.font = F(24, false);
      ctx.fillStyle = C.muted;
      ctx.fillText(`${count} ${unit}`, PAD + w + 16, y + 52);
    },
  };
}

function unpaidChip(ctx, unpaid, y) {
  if (unpaid > 0) return chip(ctx, `未收 $${unpaid}`, W - PAD, y, C.red, '#FCEBEB');
  return chip(ctx, '已收清', W - PAD, y, C.green, C.greenBg);
}

function readyRow(c) {
  return {
    customer: c,
    height: 84,
    draw(ctx, y) {
      ctx.fillStyle = C.white; ctx.fillRect(0, y, W, 84);
      ctx.strokeStyle = C.line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(PAD, y + 83); ctx.lineTo(W - PAD, y + 83); ctx.stroke();
      ctx.textBaseline = 'middle';
      const cw = unpaidChip(ctx, c.unpaid, y + 21);
      ctx.fillStyle = C.coffee; ctx.font = F(26, true);
      const pw = ctx.measureText(`${qtySum(c.ready)} 件`).width;
      ctx.fillText(`${qtySum(c.ready)} 件`, W - PAD - cw - 20 - pw, y + 42);
      ctx.fillStyle = C.text; ctx.font = F(30, true);
      ctx.fillText(fit(ctx, c.name, W - PAD * 2 - cw - pw - 60), PAD, y + 42);
    },
  };
}

function partialRow(c) {
  const lines = c.missing.slice(0, MAX_MISSING_LINES);
  const more = c.missing.length - lines.length;
  const h = 92 + lines.length * 40 + (more > 0 ? 36 : 0) + 12;
  return {
    customer: c,
    height: h,
    draw(ctx, y) {
      ctx.fillStyle = C.white; ctx.fillRect(0, y, W, h);
      ctx.strokeStyle = C.line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(PAD, y + h - 1); ctx.lineTo(W - PAD, y + h - 1); ctx.stroke();
      ctx.textBaseline = 'middle';
      const cw = unpaidChip(ctx, c.unpaid, y + 21);
      ctx.fillStyle = C.text; ctx.font = F(30, true);
      ctx.fillText(fit(ctx, c.name, W - PAD * 2 - cw - 40), PAD, y + 36);
      ctx.font = F(22, false); ctx.fillStyle = C.muted;
      ctx.fillText(`已到 ${qtySum(c.ready)} 件・還缺 ${qtySum(c.missing)} 件`, PAD, y + 72);
      let yy = y + 104;
      lines.forEach((m) => {
        ctx.fillStyle = C.amber; ctx.font = F(22, false);
        const st = `${m.status}`;
        const sw = ctx.measureText(st).width;
        ctx.fillText(st, W - PAD - sw, yy + 14);
        ctx.fillStyle = C.text; ctx.font = F(24, false);
        ctx.fillText(fit(ctx, `${m.label}${m.qty > 1 ? ' ×' + m.qty : ''}`, W - PAD * 2 - sw - 30), PAD + 14, yy + 14);
        yy += 40;
      });
      if (more > 0) {
        ctx.fillStyle = C.muted; ctx.font = F(22, false);
        ctx.fillText(`…還有 ${more} 項`, PAD + 14, yy + 14);
      }
    },
  };
}

function paginate(blocksFn, headerFn, maxH) {
  // blocksFn: 內容區塊陣列;每頁都重複標題
  const pages = [];
  let cur = [headerFn(1)];
  let h = cur[0].height;
  blocksFn.forEach((b) => {
    if (h + b.height > maxH && cur.length > 1) { pages.push(cur); cur = [headerFn(pages.length + 1)]; h = cur[0].height; }
    cur.push(b); h += b.height;
  });
  pages.push(cur);
  return pages;
}

function drawPage(blocks) {
  const total = blocks.reduce((s, b) => s + b.height, 0) + 24;
  const canvas = createCanvas(W, total);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, total);
  let y = 0;
  blocks.forEach((b) => { b.draw(ctx, y); y += b.height; });
  return canvas.toBuffer('image/png');
}

// customers: [{name, unpaid, ready:[{label,qty}], missing:[{label,qty,status}]}]
// 只畫「有東西可以出」的客人(ready 不為空);全部到齊在前、部分到齊在後。回傳 { images:[Buffer], allCount, partialCount, waitingCount }
function renderOverview(customers, dateText) {
  const withReady = customers.filter((c) => c.ready.length > 0);
  const all = withReady.filter((c) => c.missing.length === 0);
  const partial = withReady.filter((c) => c.missing.length > 0);
  const waiting = customers.length - withReady.length;
  const sub = `${dateText}　全部到齊 ${all.length} 位・部分到齊 ${partial.length} 位` + (waiting > 0 ? `・尚未到貨 ${waiting} 位` : '');

  const blocks = [];
  if (all.length) { blocks.push(sectionBlock('可以出貨（全部到齊）', all.length)); all.forEach((c) => blocks.push(readyRow(c))); }
  if (partial.length) { blocks.push(sectionBlock('部分到齊（還缺貨）', partial.length)); partial.forEach((c) => blocks.push(partialRow(c))); }
  if (!blocks.length) blocks.push({ height: 140, draw(ctx, y) { ctx.fillStyle = C.muted; ctx.font = F(28, false); ctx.textBaseline = 'middle'; ctx.fillText('目前沒有已到貨、可以出貨的商品', PAD, y + 70); } });

  // 每個區塊記下它屬於哪位客人,分頁後才知道每張圖裡有誰(給 LINE 做「點名字看明細」的按鈕)
  const pages = paginate(blocks, (n) => headerBlock('出貨準備', n === 1 ? sub : `${sub}（續）`), 2000);
  const pageCustomers = pages.map((pg) => pg.filter((b) => b.customer).map((b) => b.customer));
  return { images: pages.map(drawPage), pageCustomers, allCount: all.length, partialCount: partial.length, waitingCount: waiting };
}

const THUMB = 72;
function itemLine(item, rightText, rightFg, rightBg) {
  const h = 96;
  return {
    height: h,
    draw(ctx, y) {
      ctx.fillStyle = C.white; ctx.fillRect(0, y, W, h);
      ctx.strokeStyle = C.line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(PAD, y + h - 1); ctx.lineTo(W - PAD, y + h - 1); ctx.stroke();
      // 商品縮圖(抓不到就畫灰底)
      const ty = y + (h - THUMB) / 2;
      ctx.save();
      roundRect(ctx, PAD, ty, THUMB, THUMB, 12); ctx.clip();
      ctx.fillStyle = '#E8E2DB'; ctx.fillRect(PAD, ty, THUMB, THUMB);
      if (item.img) {
        const r = Math.max(THUMB / item.img.width, THUMB / item.img.height);
        const dw = item.img.width * r, dh = item.img.height * r;
        ctx.drawImage(item.img, PAD + (THUMB - dw) / 2, ty + (THUMB - dh) / 2, dw, dh);
      }
      ctx.restore();
      const tx = PAD + THUMB + 18;
      ctx.textBaseline = 'middle';
      const cw = rightText ? chip(ctx, rightText, W - PAD, y + 12, rightFg, rightBg, 20) : 0;
      ctx.fillStyle = C.coffee; ctx.font = F(28, true);
      const qs = `×${item.qty}`;
      const qw = ctx.measureText(qs).width;
      ctx.fillText(qs, W - PAD - qw, y + h - 26);
      ctx.fillStyle = C.text; ctx.font = F(24, false);
      const maxW = W - tx - PAD - Math.max(cw, qw) - 24;
      // 名稱最多兩行
      const text = String(item.label || '');
      let l1 = '', i = 0;
      while (i < text.length && ctx.measureText(l1 + text[i]).width <= maxW) { l1 += text[i]; i++; }
      const rest = text.slice(i);
      if (rest) {
        ctx.fillText(l1, tx, y + h / 2 - 16);
        ctx.fillText(fit(ctx, rest, maxW), tx, y + h / 2 + 18);
      } else {
        ctx.fillText(l1, tx, y + h / 2);
      }
    },
  };
}

// 單一客人的出貨明細
const imgCache = new Map(); // url -> Image|null,小量快取避免同一張圖重複下載
async function loadThumb(url) {
  if (!url) return null;
  if (imgCache.has(url)) return imgCache.get(url);
  let img = null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (res.ok) img = await loadImage(Buffer.from(await res.arrayBuffer()));
  } catch (e) { /* 抓不到就用灰底 */ }
  if (imgCache.size > 300) imgCache.clear();
  imgCache.set(url, img);
  return img;
}

async function renderDetail(c, dateText) {
  const all = [...c.ready, ...c.missing];
  await Promise.all(all.map(async (x) => { x.img = await loadThumb(x.image); }));
  const readyQty = qtySum(c.ready);
  const missQty = qtySum(c.missing);
  const status = c.ready.length === 0 ? '尚未到貨' : (c.missing.length === 0 ? '全部到齊，可以出貨' : '部分到齊');
  const blocks = [];
  blocks.push({
    height: 100,
    draw(ctx, y) {
      ctx.fillStyle = C.white; ctx.fillRect(0, y, W, 100);
      ctx.textBaseline = 'middle';
      const cw = unpaidChip(ctx, c.unpaid, y + 30);
      ctx.fillStyle = C.text; ctx.font = F(32, true);
      ctx.fillText(fit(ctx, c.name, W - PAD * 2 - cw - 30), PAD, y + 38);
      ctx.fillStyle = C.muted; ctx.font = F(22, false);
      ctx.fillText(`已到 ${readyQty} 件・還缺 ${missQty} 件`, PAD, y + 78);
    },
  });
  if (c.ready.length) { blocks.push(sectionBlock('已到貨（可以出）', c.ready.length, '項')); c.ready.forEach((x) => blocks.push(itemLine(x, '已到台灣', C.green, C.greenBg))); }
  if (c.missing.length) { blocks.push(sectionBlock('還缺（尚未到齊）', c.missing.length, '項')); c.missing.forEach((x) => blocks.push(itemLine(x, x.status, C.amber, C.amberBg))); }
  const pages = paginate(blocks, (n) => headerBlock('出貨明細', `${dateText}　${status}`), 2200);
  return pages.map(drawPage);
}

module.exports = { renderOverview, renderDetail, fontsOk: !!fontsOk };
