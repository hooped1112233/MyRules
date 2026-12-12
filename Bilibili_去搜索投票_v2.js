// Bilibili 去视频下方搜索行 + 去评论区投票（View / MainList）
// 只用 Loon 自带 $utils.ungzip 解压，不含手写 inflate；只处理 View 与 MainList。
// View：删类型 65 搜索模块。MainList：删顶层 field 23（投票对象）与 field 28 里 type==6 的投票卡片。
// 失败安全：任何一步出错都原样返回。
function concatBytes(parts) {
  var total = 0, i;
  for (i = 0; i < parts.length; i++) total += parts[i].length;
  var out = new Uint8Array(total), off = 0;
  for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
  return out;
}
function toU8(body) {
  if (!body) return null;
  if (body instanceof Uint8Array) return body;
  if (typeof body === "string") {
    var a = new Uint8Array(body.length), i;
    for (i = 0; i < body.length; i++) a[i] = body.charCodeAt(i) & 0xff;
    return a;
  }
  return null;
}
function readVarint(b, p) {
  var r = 0, s = 0;
  while (true) {
    if (p >= b.length) throw new Error("varint overrun");
    var x = b[p++];
    r += (x & 0x7f) * Math.pow(2, s);
    if ((x & 0x80) === 0) break;
    s += 7;
    if (s > 56) throw new Error("varint too long");
  }
  return { v: r, n: p };
}
function writeVarint(v) {
  v = Math.floor(v);
  var o = [], x = v;
  while (true) {
    var b = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) o.push(b | 0x80); else { o.push(b); break; }
  }
  return new Uint8Array(o);
}
function parseFields(bytes) {
  var fs = [], pos = 0;
  while (pos < bytes.length) {
    var t = readVarint(bytes, pos); pos = t.n;
    var f = Math.floor(t.v / 8), w = t.v % 8;
    if (f === 0) throw new Error("field 0");
    var val;
    if (w === 0) { var v = readVarint(bytes, pos); val = v.v; pos = v.n; }
    else if (w === 1) { val = bytes.slice(pos, pos + 8); pos += 8; }
    else if (w === 5) { val = bytes.slice(pos, pos + 4); pos += 4; }
    else if (w === 2) {
      var l = readVarint(bytes, pos); pos = l.n;
      val = bytes.slice(pos, pos + l.v); pos += l.v;
    } else throw new Error("bad wt " + w);
    fs.push({ f: f, w: w, v: val });
  }
  return fs;
}
function encodeFields(fs) {
  var parts = [], total = 0, i;
  for (i = 0; i < fs.length; i++) {
    var f = fs[i];
    var tag = writeVarint(f.f * 8 + f.w);
    var enc;
    if (f.w === 0) enc = concatBytes([tag, writeVarint(f.v)]);
    else if (f.w === 1 || f.w === 5) enc = concatBytes([tag, f.v]);
    else enc = concatBytes([tag, writeVarint(f.v.length), f.v]);
    parts.push(enc); total += enc.length;
  }
  var out = new Uint8Array(total), off = 0;
  for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
  return out;
}
function isSearchModule(mb) {
  try {
    var mf = parseFields(mb), t = null, h28 = false;
    for (var i = 0; i < mf.length; i++) {
      if (mf[i].f === 1 && mf[i].w === 0) t = mf[i].v;
      if (mf[i].f === 28 && mf[i].w === 2) h28 = true;
    }
    return t === 65 && h28;
  } catch (e) { return false; }
}
function transformView(pb) {
  var top = parseFields(pb), changed = false, nt = [];
  for (var i = 0; i < top.length; i++) {
    var f = top[i];
    if (f.f === 5 && f.w === 2) {
      var a, na = [], ac = false;
      try { a = parseFields(f.v); } catch (e) { nt.push(f); continue; }
      for (var j = 0; j < a.length; j++) {
        var af = a[j];
        if (af.f === 1 && af.w === 2) {
          var b, nb = [], bc = false;
          try { b = parseFields(af.v); } catch (e) { na.push(af); continue; }
          for (var k = 0; k < b.length; k++) {
            var bf = b[k];
            if (bf.f === 2 && bf.w === 2) {
              var c, nc = [], cc = false;
              try { c = parseFields(bf.v); } catch (e) { nb.push(bf); continue; }
              for (var m = 0; m < c.length; m++) {
                var cf = c[m];
                if (cf.f === 2 && cf.w === 2 && isSearchModule(cf.v)) { cc = true; continue; }
                nc.push(cf);
              }
              if (cc) { bc = true; nb.push({ f: bf.f, w: bf.w, v: encodeFields(nc) }); } else nb.push(bf);
            } else nb.push(bf);
          }
          if (bc) { ac = true; na.push({ f: af.f, w: af.w, v: encodeFields(nb) }); } else na.push(af);
        } else na.push(af);
      }
      if (ac) { changed = true; nt.push({ f: f.f, w: f.w, v: encodeFields(na) }); } else nt.push(f);
    } else nt.push(f);
  }
  return changed ? encodeFields(nt) : pb;
}
function looksLikeVote(vb) {
  try {
    var vf = parseFields(vb), ht = false, ho = false;
    for (var i = 0; i < vf.length; i++) {
      if (vf[i].f === 2 && vf[i].w === 2) ht = true;
      if (vf[i].f === 4 && vf[i].w === 2) ho = true;
    }
    return ht && ho;
  } catch (e) { return false; }
}
function isVoteCard(cb) {
  try {
    var cf = parseFields(cb);
    for (var i = 0; i < cf.length; i++) {
      if (cf[i].f === 1 && cf[i].w === 0 && cf[i].v === 6) return true;
    }
    return false;
  } catch (e) { return false; }
}
function transformMainList(pb) {
  var top = parseFields(pb), changed = false, nt = [];
  for (var i = 0; i < top.length; i++) {
    var f = top[i];
    if (f.f === 23 && f.w === 2 && looksLikeVote(f.v)) { changed = true; continue; }
    if (f.f === 28 && f.w === 2 && isVoteCard(f.v)) { changed = true; continue; }
    nt.push(f);
  }
  return changed ? encodeFields(nt) : pb;
}
(function () {
  try {
    var url = ($request && $request.url) || "";
    var isView = url.indexOf("viewunite.v1.View/View") !== -1 || url.indexOf("app.view.v1.View/View") !== -1;
    var isMain = url.indexOf("community.reply.v1.Reply/MainList") !== -1;
    if (!isView && !isMain) { $done({}); return; }
    var bytes = toU8($response && $response.body);
    if (!bytes || bytes.length < 5) { $done({}); return; }
    var frames = [], pos = 0;
    while (pos + 5 <= bytes.length) {
      var flag = bytes[pos];
      var len = ((bytes[pos + 1] << 24) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 8) | bytes[pos + 4]) >>> 0;
      if (len < 0 || pos + 5 + len > bytes.length) break;
      var payload = bytes.slice(pos + 5, pos + 5 + len);
      var pb;
      if (flag === 1) {
        if (payload.length >= 2 && payload[0] === 0x1f && payload[1] === 0x8b) {
          pb = $utils.ungzip(payload);
        } else pb = payload;
      } else pb = payload;
      var npb = isView ? transformView(pb) : transformMainList(pb);
      var fr = new Uint8Array(5 + npb.length);
      fr[0] = 0;
      fr[1] = (npb.length >>> 24) & 0xff;
      fr[2] = (npb.length >>> 16) & 0xff;
      fr[3] = (npb.length >>> 8) & 0xff;
      fr[4] = npb.length & 0xff;
      fr.set(npb, 5);
      frames.push(fr);
      pos += 5 + len;
    }
    if (pos < bytes.length) frames.push(bytes.slice(pos));
    $done({ body: concatBytes(frames) });
  } catch (e) {
    $done({});
  }
})();
