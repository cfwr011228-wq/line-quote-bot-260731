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


// ------------------- 客戶明細圖片(跟客人看的網頁同一份資料、同一種版面) -------------------
function chipLeft(ctx, text, x, y, fg, bg, size = 19) {
  ctx.font = F(size, false);
  const w = ctx.measureText(text).width + 20;
  const h = size + 12;
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 10, y + h / 2 + 1);
  return w;
}

function wrapLines(ctx, text, maxW, maxLines) {
  const lines = [];
  let cur = '';
  for (const ch of String(text || '')) {
    if (ctx.measureText(cur + ch).width > maxW && cur) { lines.push(cur); cur = ch; if (lines.length === maxLines) break; } else cur += ch;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  else if (cur && lines.length === maxLines) lines[maxLines - 1] = fit(ctx, lines[maxLines - 1] + cur, maxW);
  return lines;
}

// 客人明細圖:版面、顏色、字級、標籤都照客人網頁(Apps Script 的 buildCustomerSummaryHtml)畫,兩邊看起來一樣。
// 用網頁的 CSS 像素當單位畫(寬 480px),整張放大 W/480 倍輸出。
async function renderCustomerSummary(data, customerName, dateText) {
  const K = W / 480;
  const items = data.items || [];
  await Promise.all(items.map(async (x) => { x.img = await loadThumb(x.image); }));

  const CW = 452;                 // 卡片寬(480 - 左右各 14)
  const X0 = 14;                  // 卡片左邊
  const COL = { p: 60, q: 36, t: 62 };
  const TH = 14;                  // 表格卡左右內距
  const imgW = 40;
  const nmW = CW - TH * 2 - imgW - 10 - COL.p - COL.q - COL.t - 6;   // 商品名稱欄可用寬度
  const col = { bg: '#faf7f3', line: '#efe7de', text: '#3a2f26', muted: '#9a8c7e', spec: '#8a7c6f', price: '#7a6c5f', coffee: '#6b4f3b', red: '#a8432f' };
  const f = (px, bold) => `${px}px ${bold ? 'NotoTCBold' : 'NotoTC'}`;
  const m = createCanvas(10, 10).getContext('2d');
  const money = (v) => (v < 0 ? `-$${Math.abs(v)}` : `$${v}`);

  // ---- 摘要卡 ----
  const extra = [];
  if (data.refundPending > 0) extra.push(['待退款', `$${data.refundPending}`, '#a67c00']);
  if (data.storeCredit > 0) extra.push(['購物金餘額', `$${data.storeCredit}`, col.coffee]);
  const sumH = 18 + 18 + 24 + 12 + 17 + 40 + 14 + 12 + 17 + 22 + 14 + (extra.length ? 12 + 10 + extra.length * 18 + (extra.length - 1) * 4 : 0);
  function drawSummary(ctx, y) {
    ctx.save();
    ctx.shadowColor = 'rgba(90,60,30,.08)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 1;
    ctx.fillStyle = '#fff'; roundRect(ctx, X0, y, CW, sumH, 18); ctx.fill();
    ctx.restore();
    ctx.textBaseline = 'middle';
    const x = X0 + 16;
    let t = y + 18;
    ctx.fillStyle = col.muted; ctx.font = f(13); ctx.fillText('訂購明細', x, t + 9); t += 18;
    ctx.fillStyle = col.text; ctx.font = f(17, true); ctx.fillText(fit(ctx, customerName, CW - 32), x, t + 12); t += 24 + 12;
    ctx.fillStyle = col.muted; ctx.font = f(12); ctx.fillText('尚未付款', x, t + 8.5); t += 17;
    ctx.fillStyle = col.red; ctx.font = f(36, true); ctx.fillText(`$${data.unpaid}`, x, t + 20); t += 40 + 14;
    ctx.strokeStyle = col.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, t); ctx.lineTo(X0 + CW - 16, t); ctx.stroke();
    t += 12;
    const stats = [['總金額', `$${data.total}`], ['已收', `$${data.paidTotal}`], ['總件數', String(data.totalQty || 0)], ['款數', String(data.productKinds || 0)]];
    const cw = (CW - 32) / 4;
    stats.forEach((st, i) => {
      ctx.fillStyle = col.muted; ctx.font = f(12); ctx.fillText(st[0], x + cw * i, t + 8.5);
      ctx.fillStyle = col.text; ctx.font = f(16, true); ctx.fillText(st[1], x + cw * i, t + 17 + 11);
    });
    t += 17 + 22;
    if (extra.length) {
      const ly = t + 12;
      ctx.beginPath(); ctx.moveTo(x, ly); ctx.lineTo(X0 + CW - 16, ly); ctx.stroke();
      let yy = ly + 10;
      extra.forEach((e) => {
        ctx.fillStyle = col.muted; ctx.font = f(13); ctx.fillText(e[0], x, yy + 9);
        ctx.fillStyle = e[2]; ctx.font = f(13, true);
        ctx.fillText(e[1], X0 + CW - 16 - ctx.measureText(e[1]).width, yy + 9);
        yy += 22;
      });
    }
  }

  // ---- 每一列先量好高度 ----
  const rows = items.map((it) => {
    m.font = f(13, true);
    const nameLines = wrapLines(m, it.name, nmW, 4);
    const spec = [it.color, it.size, it.style].filter(Boolean).join(' · ');
    m.font = f(12);
    const specLines = spec ? wrapLines(m, spec, nmW, 3) : [];
    const brand = it.brand && it.brand !== '-' ? String(it.brand) : '';
    const tags = [];
    if (it.payLabel) tags.push(it.payLabel === '未收款' ? [it.payLabel, '#fcebeb', '#a32d2d'] : [it.payLabel, '#eaf3de', '#3b6d11']);
    else if (it.reserve) tags.push(['取貨時支付', '#e6f1fb', '#185fa5']);
    else if (it.offset) tags.push(['折抵', '#fff3d6', '#a67c00']);
    else tags.push(it.paid ? ['已收款', '#eaf3de', '#3b6d11'] : ['未收款', '#fcebeb', '#a32d2d']);
    if (it.status) tags.push(it.cancelled ? [it.status, '#eeeeee', '#666666'] : [it.status, '#f1ebe4', col.coffee]);
    // 標籤排版(超過欄寬就換行)
    m.font = f(10.5);
    let tx = 0, tline = 0;
    const tagPos = tags.map((tg) => {
      const w = m.measureText(tg[0]).width + 14;
      if (tx > 0 && tx + w > nmW) { tx = 0; tline += 1; }
      const pos = { x: tx, line: tline, w };
      tx += w + 3;
      return pos;
    });
    const tagLines = tags.length ? tline + 1 : 0;
    const textH = (brand ? 13.2 : 0) + nameLines.length * 16.9 + (specLines.length ? 1 + specLines.length * 15.6 : 0) + tagLines * 20;
    const h = Math.max(imgW, textH) + 20;
    return { it, h, nameLines, specLines, brand, tags, tagPos };
  });

  const THEAD = 10 + 14 + 6;   // 表頭高
  function drawRow(ctx, r, y) {
    const it = r.it;
    ctx.save();
    if (it.cancelled) ctx.globalAlpha = 0.6;
    ctx.strokeStyle = col.line; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X0 + TH, y + 0.5); ctx.lineTo(X0 + CW - TH, y + 0.5); ctx.stroke();
    const top = y + 10;
    const midY = y + r.h / 2;
    // 縮圖
    ctx.save(); roundRect(ctx, X0 + TH, midY - imgW / 2, imgW, imgW, 8); ctx.clip();
    ctx.fillStyle = '#ddd'; ctx.fillRect(X0 + TH, midY - imgW / 2, imgW, imgW);
    if (it.img) {
      const k = Math.max(imgW / it.img.width, imgW / it.img.height);
      const dw = it.img.width * k, dh = it.img.height * k;
      ctx.drawImage(it.img, X0 + TH + (imgW - dw) / 2, midY - imgW / 2 + (imgW - dh) / 2, dw, dh);
    }
    ctx.restore();
    // 文字區(垂直置中)
    const textH = r.h - 20;
    const tx = X0 + TH + imgW + 10;
    let yy = top + Math.max(0, (Math.max(imgW, textH) - textH) / 2);
    ctx.textBaseline = 'middle';
    if (r.brand) { ctx.fillStyle = col.muted; ctx.font = f(11); ctx.fillText(fit(ctx, r.brand, nmW), tx, yy + 6.6); yy += 13.2; }
    ctx.fillStyle = col.text; ctx.font = f(13, true);
    r.nameLines.forEach((l) => { ctx.fillText(l, tx, yy + 8.45); yy += 16.9; });
    if (r.specLines.length) {
      yy += 1;
      ctx.fillStyle = col.spec; ctx.font = f(12);
      r.specLines.forEach((l) => { ctx.fillText(l, tx, yy + 7.8); yy += 15.6; });
    }
    r.tags.forEach((tg, i) => {
      const ps = r.tagPos[i];
      const ty = yy + 3 + ps.line * 20;
      ctx.font = f(10.5);
      ctx.fillStyle = tg[1]; roundRect(ctx, tx + ps.x, ty, ps.w, 17, 8.5); ctx.fill();
      ctx.fillStyle = tg[2]; ctx.fillText(tg[0], tx + ps.x + 7, ty + 9);
    });
    // 右邊三欄
    const rx = X0 + CW - TH;
    const lineItem = it.isProduct || it.cancelled;
    ctx.textBaseline = 'middle';
    if (lineItem) {
      const hasUnit = it.unitPrice !== '' && it.unitPrice !== null && it.unitPrice !== undefined;
      if (hasUnit) {
        const pt = `$${it.unitPrice}`;
        ctx.fillStyle = col.price; ctx.font = f(13);
        ctx.fillText(pt, rx - COL.t - COL.q - 2 - ctx.measureText(pt).width, midY);
      }
      const q = Number(it.qty) || 0;
      ctx.fillStyle = q > 1 ? col.red : col.coffee; ctx.font = f(q > 1 ? 19 : 16, true);
      const qt = String(q);
      ctx.fillText(qt, rx - COL.t - COL.q / 2 - ctx.measureText(qt).width / 2, midY);
    }
    ctx.fillStyle = col.text; ctx.font = f(14, true);
    const st = money(it.subtotal);
    ctx.fillText(st, rx - ctx.measureText(st).width, midY);
    ctx.restore();
  }
  function drawHead(ctx, y) {
    ctx.textBaseline = 'middle'; ctx.fillStyle = col.muted; ctx.font = f(11);
    const x = X0 + TH, rx = X0 + CW - TH, my = y + 10 + 7;
    ctx.fillText('商品', x, my);
    [['單價', rx - COL.t - COL.q - 2, 'r'], ['數量', rx - COL.t - COL.q / 2, 'c'], ['小計', rx, 'r']].forEach(([t, px, al]) => {
      const w = ctx.measureText(t).width;
      ctx.fillText(t, al === 'r' ? px - w : px - w / 2, my);
    });
  }

  // ---- 分頁(每頁最多約 2400px 高) ----
  const MAXH = 2400 / K;
  const pages = [];
  let cur = { rows: [], first: true };
  let used = 14 + sumH + 12 + THEAD + 2;
  rows.forEach((r) => {
    if (cur.rows.length && used + r.h + 14 > MAXH) {
      pages.push(cur);
      cur = { rows: [], first: false };
      used = 14 + THEAD + 2;
    }
    cur.rows.push(r); used += r.h;
  });
  pages.push(cur);

  return pages.map((pg) => {
    const rowsH = pg.rows.reduce((s, r) => s + r.h, 0);
    const empty = !items.length;
    const tableH = empty ? 0 : THEAD + rowsH + 2;
    const H = 14 + (pg.first ? sumH + 12 : 0) + (empty ? 60 : tableH) + 14;
    const canvas = createCanvas(W, Math.ceil(H * K));
    const ctx = canvas.getContext('2d');
    ctx.scale(K, K);
    ctx.fillStyle = col.bg; ctx.fillRect(0, 0, 480, H);
    let y = 14;
    if (pg.first) { drawSummary(ctx, y); y += sumH + 12; }
    if (empty) {
      ctx.fillStyle = col.muted; ctx.font = f(14); ctx.textBaseline = 'middle';
      const t = '目前沒有進行中的訂單';
      ctx.fillText(t, 240 - ctx.measureText(t).width / 2, y + 30);
    } else {
      ctx.save();
      ctx.shadowColor = 'rgba(90,60,30,.08)'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 1;
      ctx.fillStyle = '#fff'; roundRect(ctx, X0, y, CW, tableH, 18); ctx.fill();
      ctx.restore();
      drawHead(ctx, y);
      let ry = y + THEAD;
      pg.rows.forEach((r) => { drawRow(ctx, r, ry); ry += r.h; });
    }
    return canvas.toBuffer('image/png');
  });
}

module.exports = { renderOverview, renderDetail, renderCustomerSummary, fontsOk: !!fontsOk };
