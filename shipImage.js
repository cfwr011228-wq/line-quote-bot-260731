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

async function renderCustomerSummary(data, customerName, dateText) {
  const items = data.items || [];
  await Promise.all(items.map(async (x) => { x.img = await loadThumb(x.image); }));

  const blocks = [];
  // 摘要卡
  const hasExtra = (data.refundPending > 0 ? 1 : 0) + (data.storeCredit > 0 ? 1 : 0);
  const summaryH = hasExtra ? 246 + hasExtra * 44 + 18 : 250;
  blocks.push({
    height: summaryH,
    draw(ctx, y) {
      ctx.fillStyle = C.white; ctx.fillRect(0, y, W, summaryH);
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = C.muted; ctx.font = F(22, false);
      ctx.fillText('尚未付款', PAD, y + 40);
      ctx.fillStyle = C.red; ctx.font = F(64, true);
      ctx.fillText(`$${data.unpaid}`, PAD, y + 112);
      // 四個數字
      const stats = [['總金額', `$${data.total}`], ['已收', `$${data.paidTotal}`], ['總件數', String(data.totalQty || 0)], ['款數', String(data.productKinds || 0)]];
      const colW = (W - PAD * 2) / 4;
      ctx.strokeStyle = C.line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(PAD, y + 140); ctx.lineTo(W - PAD, y + 140); ctx.stroke();
      stats.forEach((st, i) => {
        ctx.fillStyle = C.muted; ctx.font = F(20, false);
        ctx.fillText(st[0], PAD + colW * i, y + 176);
        ctx.fillStyle = C.text; ctx.font = F(30, true);
        ctx.fillText(st[1], PAD + colW * i, y + 216);
      });
      let yy = y + 286;
      if (hasExtra) { ctx.strokeStyle = C.line; ctx.beginPath(); ctx.moveTo(PAD, y + 244); ctx.lineTo(W - PAD, y + 244); ctx.stroke(); }
      const extra = [];
      if (data.refundPending > 0) extra.push(['待退款', `$${data.refundPending}`, C.amber]);
      if (data.storeCredit > 0) extra.push(['購物金餘額', `$${data.storeCredit}`, C.coffee]);
      extra.forEach((e) => {
        ctx.fillStyle = C.muted; ctx.font = F(22, false);
        ctx.fillText(e[0], PAD, yy);
        ctx.fillStyle = e[2]; ctx.font = F(26, true);
        const w = ctx.measureText(e[1]).width;
        ctx.fillText(e[1], W - PAD - w, yy);
        yy += 44;
      });
    },
  });
  // 表頭
  blocks.push({
    height: 56,
    draw(ctx, y) {
      ctx.fillStyle = C.coffee; ctx.fillRect(0, y, W, 56);
      ctx.fillStyle = C.white; ctx.font = F(22, true); ctx.textBaseline = 'middle';
      ctx.fillText('商品', PAD, y + 29);
      [['單價', 600, 'right'], ['數量', 686, 'center'], ['小計', W - PAD, 'right']].forEach(([t, x, al]) => {
        const w = ctx.measureText(t).width;
        ctx.fillText(t, al === 'right' ? x - w : x - w / 2, y + 29);
      });
    },
  });
  if (!items.length) blocks.push({ height: 140, draw(ctx, y) { ctx.fillStyle = C.white; ctx.fillRect(0, y, W, 140); ctx.fillStyle = C.muted; ctx.font = F(26, false); ctx.textBaseline = 'middle'; ctx.fillText('目前沒有進行中的訂單', PAD, y + 70); } });

  const measure = createCanvas(10, 10).getContext('2d');
  items.forEach((it) => {
    const tx = PAD + 72 + 18;
    const nameMaxW = 600 - 60 - tx; // 名稱欄寬(單價欄左邊留空)
    measure.font = F(25, true);
    const nameLines = wrapLines(measure, it.name, nameMaxW, 2);
    const spec = [it.color, it.size, it.style].filter(Boolean).join(' · ');
    measure.font = F(21, false);
    const specLines = spec ? wrapLines(measure, spec, nameMaxW, 2) : [];
    const brand = it.brand && it.brand !== '-' ? String(it.brand) : '';
    const h = Math.max(120, 24 + (brand ? 28 : 0) + nameLines.length * 32 + specLines.length * 28 + 44);
    blocks.push({
      height: h,
      draw(ctx, y) {
        ctx.fillStyle = C.white; ctx.fillRect(0, y, W, h);
        ctx.strokeStyle = C.line; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(PAD, y + h - 1); ctx.lineTo(W - PAD, y + h - 1); ctx.stroke();
        ctx.save();
        if (it.cancelled) ctx.globalAlpha = 0.55;
        // 縮圖
        const ty = y + 20;
        ctx.save(); roundRect(ctx, PAD, ty, 72, 72, 12); ctx.clip();
        ctx.fillStyle = '#E8E2DB'; ctx.fillRect(PAD, ty, 72, 72);
        if (it.img) {
          const r = Math.max(72 / it.img.width, 72 / it.img.height);
          const dw = it.img.width * r, dh = it.img.height * r;
          ctx.drawImage(it.img, PAD + (72 - dw) / 2, ty + (72 - dh) / 2, dw, dh);
        }
        ctx.restore();
        let yy = y + 22;
        ctx.textBaseline = 'top';
        if (brand) { ctx.fillStyle = C.muted; ctx.font = F(20, false); ctx.fillText(fit(ctx, brand, nameMaxW), tx, yy); yy += 28; }
        ctx.fillStyle = C.text; ctx.font = F(25, true);
        nameLines.forEach((l) => { ctx.fillText(l, tx, yy); yy += 32; });
        ctx.fillStyle = C.muted; ctx.font = F(21, false);
        specLines.forEach((l) => { ctx.fillText(l, tx, yy); yy += 28; });
        // 標籤
        let cx = tx;
        const tags = [];
        if (it.payLabel) tags.push(it.payLabel === '未收款' ? [it.payLabel, C.red, '#FCEBEB'] : [it.payLabel, C.green, C.greenBg]);
        else if (it.reserve) tags.push(['取貨時支付', '#185FA5', '#E6F1FB']);
        else if (it.offset) tags.push(['折抵', C.amber, C.amberBg]);
        else tags.push(it.paid ? ['已收款', C.green, C.greenBg] : ['未收款', C.red, '#FCEBEB']);
        if (it.status) tags.push(it.cancelled ? [it.status, '#666666', '#EEEEEE'] : [it.status, C.coffee, '#F1EBE4']);
        yy += 4;
        tags.forEach((t) => { cx += chipLeft(ctx, t[0], cx, yy, t[1], t[2]) + 8; });
        ctx.restore();

        // 右邊數字
        ctx.textBaseline = 'middle';
        const midY = y + h / 2;
        const lineItem = it.isProduct || it.cancelled;
        if (it.cancelled) ctx.globalAlpha = 0.55;
        if (lineItem) {
          ctx.fillStyle = C.muted; ctx.font = F(23, false);
          const pt = `$${it.unitPrice}`;
          ctx.fillText(pt, 600 - ctx.measureText(pt).width, midY);
          const q = Number(it.qty) || 0;
          ctx.fillStyle = q > 1 ? C.red : C.coffee; ctx.font = F(q > 1 ? 34 : 28, true);
          const qt = String(q);
          ctx.fillText(qt, 686 - ctx.measureText(qt).width / 2, midY);
        }
        ctx.fillStyle = C.text; ctx.font = F(26, true);
        const st = it.subtotal < 0 ? `-$${Math.abs(it.subtotal)}` : `$${it.subtotal}`;
        ctx.fillText(st, W - PAD - ctx.measureText(st).width, midY);
        ctx.globalAlpha = 1;
      },
    });
  });

  const pages = paginate(blocks.slice(2), (n) => headerBlock('訂購明細', `${customerName}　${dateText}${n > 1 ? '（續）' : ''}`), 2400);
  // 第一頁在標題下面接摘要卡+表頭;之後每頁只有標題+表頭
  const [sumBlock, headBlock] = blocks;
  pages.forEach((pg, i) => { if (i === 0) pg.splice(1, 0, sumBlock, headBlock); else pg.splice(1, 0, headBlock); });
  return pages.map(drawPage);
}

module.exports = { renderOverview, renderDetail, renderCustomerSummary, fontsOk: !!fontsOk };
