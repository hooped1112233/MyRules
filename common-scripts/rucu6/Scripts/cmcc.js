// 中国移动开屏广告清理（原 RuCu6 cmcc.js 已失效，2026-12-21 重写：递归删除广告相关字段）
let body = $response.body;
try {
  let obj = JSON.parse(body);
  const clean = (o) => {
    if (Array.isArray(o)) return o.map(clean);
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        if (/ad|splash|banner|popup|advert/i.test(k)) delete o[k];
        else o[k] = clean(o[k]);
      }
    }
    return o;
  };
  body = JSON.stringify(clean(obj));
} catch (e) {}
$done({ body });
