// Bilibili 去视频下方搜索行 + 去评论区投票（View / MainList）v3
// 用跟去评论预览同一套手写 gzip inflate 解压（已在真机验证可用），不依赖 $utils.ungzip；
// v2 在真机上完全没生效，疑似 $utils.ungzip 在 Loon 里不可用，脚本一跑就失败、原样返回。
// 只处理 View 与 MainList。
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
/* ================= gzip 解压：DEFLATE inflate（RFC 1951 / 1952） ================= */
// 只需要解压（输出时用 flag=0 不压缩），所以只实现 inflate，不实现 deflate。
function BitReader(data, pos) {
  this.data = data; this.pos = pos; this.bitBuf = 0; this.bitCnt = 0;
}
BitReader.prototype.readBit = function () {
  if (this.bitCnt === 0) {
    if (this.pos >= this.data.length) throw new Error("inflate: unexpected end");
    this.bitBuf = this.data[this.pos++];
    this.bitCnt = 8;
  }
  var bit = this.bitBuf & 1;
  this.bitBuf >>= 1; this.bitCnt--;
  return bit;
};
BitReader.prototype.readBits = function (n) {
  var v = 0, i;
  for (i = 0; i < n; i++) v |= this.readBit() << i;
  return v;
};
BitReader.prototype.alignByte = function () { this.bitCnt = 0; };

// 按 code lengths 建 canonical Huffman 解码树（前缀树，简单可靠）
function buildHuffmanTree(lengths) {
  var maxLen = 0, i, l;
  for (i = 0; i < lengths.length; i++) if (lengths[i] > maxLen) maxLen = lengths[i];
  var count = [], nextCode = [];
  for (l = 0; l <= maxLen; l++) count[l] = 0;
  for (i = 0; i < lengths.length; i++) if (lengths[i] > 0) count[lengths[i]]++;
  var code = 0;
  for (l = 1; l <= maxLen; l++) { code = (code + count[l - 1]) << 1; nextCode[l] = code; }
  var root = {};
  for (var sym = 0; sym < lengths.length; sym++) {
    l = lengths[sym];
    if (l === 0) continue;
    var c = nextCode[l]++;
    var node = root;
    for (var b = l - 1; b >= 0; b--) {
      var bit = (c >> b) & 1;
      if (b === 0) { node[bit] = sym; }
      else {
        if (node[bit] === undefined || typeof node[bit] === "number") node[bit] = {};
        node = node[bit];
      }
    }
  }
  return root;
}
function decodeSymbol(br, tree) {
  var node = tree;
  while (typeof node !== "number") {
    var bit = br.readBit();
    node = node[bit];
    if (node === undefined) throw new Error("inflate: bad huffman code");
  }
  return node;
}

var LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
var LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
var DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
var DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];

function inflateRaw(data) {
  var br = new BitReader(data, 0);
  var out = [];
  var done = false;
  while (!done) {
    var bfinal = br.readBit();
    var btype = br.readBits(2);
    if (btype === 0) {
      br.alignByte();
      var len = br.data[br.pos] | (br.data[br.pos + 1] << 8);
      br.pos += 4; // 跳过 LEN + NLEN
      for (var i = 0; i < len; i++) out.push(br.data[br.pos++]);
    } else if (btype === 1 || btype === 2) {
      var litTree, distTree;
      if (btype === 1) {
        var litLengths = [], dLengths = [], k;
        for (k = 0; k < 144; k++) litLengths[k] = 8;
        for (k = 144; k < 256; k++) litLengths[k] = 9;
        for (k = 256; k < 280; k++) litLengths[k] = 7;
        for (k = 280; k < 288; k++) litLengths[k] = 8;
        for (k = 0; k < 30; k++) dLengths[k] = 5;
        litTree = buildHuffmanTree(litLengths);
        distTree = buildHuffmanTree(dLengths);
      } else {
        var hlit = br.readBits(5) + 257;
        var hdist = br.readBits(5) + 1;
        var hclen = br.readBits(4) + 4;
        var order = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
        var clLengths = [];
        for (var ci = 0; ci < 19; ci++) clLengths[ci] = 0;
        for (var cj = 0; cj < hclen; cj++) clLengths[order[cj]] = br.readBits(3);
        var clTree = buildHuffmanTree(clLengths);
        var lengths = [], idx = 0;
        while (idx < hlit + hdist) {
          var sym = decodeSymbol(br, clTree);
          if (sym <= 15) { lengths[idx++] = sym; }
          else if (sym === 16) {
            var rep = br.readBits(2) + 3;
            var prev = lengths[idx - 1];
            for (var r = 0; r < rep; r++) lengths[idx++] = prev;
          } else if (sym === 17) {
            var rep17 = br.readBits(3) + 3;
            for (var r17 = 0; r17 < rep17; r17++) lengths[idx++] = 0;
          } else if (sym === 18) {
            var rep18 = br.readBits(7) + 11;
            for (var r18 = 0; r18 < rep18; r18++) lengths[idx++] = 0;
          }
        }
        litTree = buildHuffmanTree(lengths.slice(0, hlit));
        distTree = buildHuffmanTree(lengths.slice(hlit));
      }
      while (true) {
        var s = decodeSymbol(br, litTree);
        if (s < 256) { out.push(s); }
        else if (s === 256) { break; }
        else {
          var li = s - 257;
          var length = LEN_BASE[li] + br.readBits(LEN_EXTRA[li]);
          var dsym = decodeSymbol(br, distTree);
          var distance = DIST_BASE[dsym] + br.readBits(DIST_EXTRA[dsym]);
          var start = out.length - distance;
          if (start < 0) throw new Error("inflate: bad distance");
          for (var m = 0; m < length; m++) out.push(out[start + m]);
        }
      }
    } else {
      throw new Error("inflate: bad block type");
    }
    if (bfinal) done = true;
  }
  return new Uint8Array(out);
}

function gunzip(data) {
  if (data.length < 18 || data[0] !== 0x1f || data[1] !== 0x8b) throw new Error("not gzip");
  if (data[2] !== 8) throw new Error("not deflate");
  var flags = data[3];
  var pos = 10;
  if (flags & 0x04) { var xlen = data[pos] | (data[pos + 1] << 8); pos += 2 + xlen; }
  if (flags & 0x08) { while (data[pos] !== 0) pos++; pos++; }
  if (flags & 0x10) { while (data[pos] !== 0) pos++; pos++; }
  if (flags & 0x02) { pos += 2; }
  var deflateData = data.subarray(pos, data.length - 8);
  return inflateRaw(deflateData);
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
          pb = gunzip(payload);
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
