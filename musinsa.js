// musinsa.js — 幫 Musinsa 自動上架工具抓商品資料（放在 Render 的 LINE 報價機器人裡）
// Google Apps Script 會被 Musinsa 擋，所以改由這台伺服器去抓，再把原始資料交給 Apps Script 整理。
//
// 使用方式（index.js 加兩行）：
//   const musinsa = require('./musinsa');
//   musinsa.mount(app);
//
// 網址：GET /musinsa/raw?no=商品編號&key=MUSINSA_KEY
// 環境變數 MUSINSA_KEY：自己設一串密碼，Apps Script 那邊也填一樣的，避免別人拿去用。

const API = 'https://goods-detail.musinsa.com/api2/goods/';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function getJson(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Referer': 'https://www.musinsa.com/', 'Accept': 'application/json' } });
    if (!r.ok) return { _status: r.status };
    const j = await r.json();
    return j && j.data !== undefined ? j.data : null;
  } catch (e) {
    return { _error: e.message };
  }
}

function findOtherColorList(nextData) {
  const qs = (((nextData.props || {}).pageProps || {}).dehydratedState || {}).queries || [];
  let list = null;
  for (const q of qs) {
    if (list || !q.queryKey || q.queryKey[1] !== 'OtherColorGoods') continue;
    (function walk(o) {
      if (list || !o || typeof o !== 'object') return;
      if (Array.isArray(o)) {
        if (o[0] && o[0].goodsNo && o[0].displayColorText !== undefined) { list = o; return; }
        o.forEach(walk);
      } else Object.keys(o).forEach((k) => walk(o[k]));
    })(q.state && q.state.data);
  }
  return list || [];
}

async function getSiblings(no) {
  const r = await fetch('https://www.musinsa.com/products/' + no, { headers: { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9' } });
  if (!r.ok) throw new Error('商品頁回應 ' + r.status);
  const html = await r.text();
  const m = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return [];
  return findOtherColorList(JSON.parse(m[1])).map((g) => ({
    goodsNo: g.goodsNo, goodsName: g.goodsName, displayColorText: g.displayColorText,
    isSoldOut: g.isSoldOut, normalPrice: g.normalPrice, price: g.price, imageUrl: g.imageUrl,
  }));
}

// 回傳的格式跟書籤按鈕一樣，Apps Script 用同一套程式整理
async function getRaw(no) {
  const [d, options, actualSize] = await Promise.all([
    getJson(API + no), getJson(API + no + '/options?goodsSaleType=SALE'), getJson(API + no + '/actual-size'),
  ]);
  if (!d || d._status || d._error) {
    const why = d && d._status ? 'Musinsa 回應 ' + d._status : (d && d._error) || '找不到這個商品';
    const err = new Error(why); err.status = d && d._status === 403 ? 502 : 404; throw err;
  }
  const raw = {
    goodsNo: String(no),
    detail: {
      goodsNm: d.goodsNm, goodsNmEng: d.goodsNmEng, brand: d.brand, styleNo: d.styleNo,
      brandInfo: { brandName: (d.brandInfo || {}).brandName, brandEnglishName: (d.brandInfo || {}).brandEnglishName },
      goodsPrice: d.goodsPrice, thumbnailImageUrl: d.thumbnailImageUrl, goodsImages: (d.goodsImages || []).slice(0, 6),
      isOutOfStock: d.isOutOfStock, goodsSaleType: d.goodsSaleType,
    },
    options: options && !options._status && !options._error ? options : null,
    actualSize: actualSize && !actualSize._status && !actualSize._error ? actualSize : null,
    siblings: [],
    siblingOptions: {},
  };
  try {
    raw.siblings = await getSiblings(no);
    await Promise.all(raw.siblings.filter((g) => String(g.goodsNo) !== String(no)).map(async (g) => {
      const o = await getJson(API + g.goodsNo + '/options?goodsSaleType=SALE');
      raw.siblingOptions[g.goodsNo] = o && !o._status && !o._error ? o : null;
    }));
  } catch (e) {
    raw.siblingError = e.message;
  }
  return raw;
}

function mount(app) {
  app.get('/musinsa/raw', async (req, res) => {
    const key = process.env.MUSINSA_KEY || '';
    if (key && req.query.key !== key) return res.status(403).json({ error: '密碼不對' });
    const no = String(req.query.no || '').replace(/\D/g, '');
    if (!no) return res.status(400).json({ error: '缺少商品編號' });
    try {
      res.json(await getRaw(no));
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  });
}

module.exports = { mount, getRaw };
