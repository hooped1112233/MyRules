/*
 * Bilibili 精简去除脚本（View 视频页 + MainList 评论区 + SearchAll 搜索结果 + DynAll 关注动态）
 *  - 视频页（viewunite.v1.View/View）：删 简介 Tab 里的 type 18/29/37/55/63/65 模块
 *    （65 = 标题下方的搜索词条行，例如「金宰现 六恋一 kpop恋爱考古」），
 *    并清理相关推荐里的广告卡片、cm 广告、充电按钮、headline 标签
 *  - 评论区（reply.v1.Reply/MainList）：删投票（顶层 field 23 + field 28 里 type 3/5/6 卡片）、
 *    cm、mixedCards；purifyComment 开启时再删置顶商品/广告评论
 *  - 搜索结果（polymer.app.search.v1.Search/SearchAll）：删每个视频卡片下方的「热评」灰框
 *    （视频卡 field 37 里的 field 17，type 6），hideFeedComment 控制
 *  - 关注动态（dynamic.v2.Dynamic/DynAll）：删每条动态里 type 12（module_interaction）的热评模块，
 *    hideFeedComment 控制
 *  开关：hideSearchTags / hideVote / hideFeedComment / purifyComment，未传时默认开启。
 *  直接在 protobuf 字节层面处理，不依赖 protobuf-ts，体积小、耗时短，任何一步出错都原样放行。
 */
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
// ---------- protobuf wire helpers ----------
function rdVarint(b, i) {
  var r = 0, m = 1, c;
  do { c = b[i++]; r += (c & 127) * m; m *= 128; } while (c & 128);
  return [r, i];
}
function wrVarint(n) {
  var o = [];
  while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128); }
  o.push(n);
  return o;
}
// 解析为字段列表：{no, wt, raw(含 tag 的完整字节), data(LD 的内容), val(varint)}
function parseFields(b) {
  var i = 0, out = [];
  while (i < b.length) {
    var s = i, t, no, wt, data, val;
    t = rdVarint(b, i); i = t[1]; no = Math.floor(t[0] / 8); wt = t[0] % 8;
    if (wt === 0) { var v = rdVarint(b, i); val = v[0]; i = v[1]; }
    else if (wt === 2) { var l = rdVarint(b, i); i = l[1]; data = b.subarray(i, i + l[0]); i += l[0]; }
    else if (wt === 1) { i += 8; }
    else if (wt === 5) { i += 4; }
    else throw new Error("bad wire type " + wt);
    if (i > b.length) throw new Error("truncated");
    out.push({ no: no, wt: wt, raw: b.subarray(s, i), data: data, val: val });
  }
  return out;
}
function concat(parts) {
  var n = 0, k, p;
  for (k = 0; k < parts.length; k++) n += parts[k].length;
  var out = new Uint8Array(n), o = 0;
  for (k = 0; k < parts.length; k++) { p = parts[k]; out.set(p, o); o += p.length; }
  return out;
}
function ldField(no, data) {
  return concat([Uint8Array.from(wrVarint(no * 8 + 2)), Uint8Array.from(wrVarint(data.length)), data]);
}
// 重建一条消息：fn(field) 返回 null=删除 / Uint8Array=替换后的整条字段字节 / undefined=原样保留
function rebuild(buf, fn) {
  var fs = parseFields(buf), parts = [], changed = false;
  for (var i = 0; i < fs.length; i++) {
    var r = fn(fs[i]);
    if (r === null) { changed = true; continue; }
    if (r === undefined) { parts.push(fs[i].raw); continue; }
    changed = true; parts.push(r);
  }
  return changed ? concat(parts) : buf;
}
function firstVarint(buf, no) {
  var fs = parseFields(buf);
  for (var i = 0; i < fs.length; i++) if (fs[i].no === no && fs[i].wt === 0) return fs[i].val;
  return 0;
}
function getLD(buf, no) {
  var fs = parseFields(buf);
  for (var i = 0; i < fs.length; i++) if (fs[i].no === no && fs[i].wt === 2) return fs[i].data;
  return null;
}
var td = new TextDecoder("utf-8");
function str(u8) { try { return td.decode(u8); } catch (e) { return ""; } }

// ---------- View（视频详情页）----------
var DROP_MODULES = [18, 29, 37, 55, 63];      // 广告/推广类，始终删除
var SEARCH_TAG_MODULE = 65;                    // 标题下方搜索词条行，受 hideSearchTags 控制
var CFG = { purify: true, hideSearchTags: true, hideVote: true, hideFeedComment: true };
var DROP_RELATE = [4, 5, 6, 7, 11];

function filterRelateCards(relates) {          // Relates 消息，card = field 1
  return rebuild(relates, function (f) {
    if (f.no !== 1 || f.wt !== 2) return undefined;
    var t = firstVarint(f.data, 1);
    if (DROP_RELATE.indexOf(t) >= 0) return null;
    var cm = getLD(f.data, 11);
    if (cm && cm.length) return null;
    var bi = getLD(f.data, 12);
    if (bi) { var uid = getLD(bi, 6); if (uid && uid.length) return null; }
    return undefined;
  });
}
function filterModule(f) {                      // IntroductionTab.modules (field 2)
  if (f.no !== 2 || f.wt !== 2) return undefined;
  var t = firstVarint(f.data, 1);
  if (DROP_MODULES.indexOf(t) >= 0) return null;
  if (t === SEARCH_TAG_MODULE && CFG.hideSearchTags) return null;
  if (t === 3) {
    var nm = rebuild(f.data, function (g) {
      if (g.no !== 5 || g.wt !== 2) return undefined;
      var h = rebuild(g.data, function (x) { return x.no === 1 ? null : undefined; });
      return ldField(5, h);
    });
    return nm === f.data ? undefined : ldField(2, nm);
  }
  if (t === 28) {
    var nm2 = rebuild(f.data, function (g) {
      if (g.no !== 22 || g.wt !== 2) return undefined;
      return ldField(22, filterRelateCards(g.data));
    });
    return nm2 === f.data ? undefined : ldField(2, nm2);
  }
  return undefined;
}
function handleView(msg) {
  return rebuild(msg, function (f) {
    if (f.wt !== 2) return undefined;
    if (f.no === 7) return null;                                   // cm
    if (f.no === 3) {                                              // reqUser.elecPlusBtn
      var ru = rebuild(f.data, function (g) { return g.no === 7 ? null : undefined; });
      return ru === f.data ? undefined : ldField(3, ru);
    }
    if (f.no === 5) {                                              // tab
      var tab = rebuild(f.data, function (tm) {
        if (tm.no !== 1 || tm.wt !== 2) return undefined;
        var m2 = rebuild(tm.data, function (intro) {
          if (intro.no !== 2 || intro.wt !== 2) return undefined;   // introduction
          var inner = rebuild(intro.data, filterModule);
          return inner === intro.data ? undefined : ldField(2, inner);
        });
        return m2 === tm.data ? undefined : ldField(1, m2);
      });
      return tab === f.data ? undefined : ldField(5, tab);
    }
    return undefined;
  });
}

// ---------- MainList（评论区）----------
var AD_URL = /https:\/\/b23\.tv\/(?:cm|mall)/;
var AD_WORD = /淘宝|某宝|天猫|京东|狗东|拼多多|饿了么|美团|转转|妙界|神气小鹿/;
function isAdReply(data) {
  var content = getLD(data, 12);
  if (!content) return false;
  var fs = parseFields(content);
  for (var i = 0; i < fs.length; i++) {
    if (fs[i].no === 1 && fs[i].wt === 2) { var m = str(fs[i].data); if (AD_URL.test(m) || AD_WORD.test(m)) return true; }
    if (fs[i].no === 5 && fs[i].wt === 2) { var k = getLD(fs[i].data, 1); if (k && AD_URL.test(str(k))) return true; }
  }
  return false;
}
function handleMainList(msg, purify) {
  return rebuild(msg, function (f) {
    if (f.wt !== 2) return undefined;
    if (f.no === 11 || f.no === 27) return null;                   // cm / mixedCards
    if (f.no === 23) return CFG.hideVote ? null : undefined;       // 投票对象
    if (f.no === 28) {                                             // subjectTopCards
      var t = firstVarint(f.data, 1);
      return (CFG.hideVote && (t === 3 || t === 5 || t === 6)) ? null : undefined;
    }
    if (f.no === 14 && purify) return isAdReply(f.data) ? null : undefined;
    return undefined;
  });
}

// ---------- SearchAll（搜索结果页）----------
// SearchAllResponse.item(4) -> Item.av(37) -> field 17 = 视频卡片下方的热评灰框（type 6，含用户名 field 8 / 评论 field 9）
function handleSearchAll(msg) {
  return rebuild(msg, function (f) {
    if (f.no !== 4 || f.wt !== 2) return undefined;
    var item = rebuild(f.data, function (c) {
      if (c.no !== 37 || c.wt !== 2) return undefined;
      var card = rebuild(c.data, function (x) {
        if (x.no !== 17 || x.wt !== 2) return undefined;
        return (firstVarint(x.data, 1) === 6 || getLD(x.data, 9)) ? null : undefined;
      });
      return card === c.data ? undefined : ldField(37, card);
    });
    return item === f.data ? undefined : ldField(4, item);
  });
}

// ---------- DynAll（关注页动态流）----------
// DynAllReply.dynamic_list(1) -> DynamicList.list(1) -> DynamicItem.modules(3)，module type 12 = 热评（module_interaction）
function handleDynAll(msg) {
  return rebuild(msg, function (f) {
    if (f.no !== 1 || f.wt !== 2) return undefined;
    var list = rebuild(f.data, function (it) {
      if (it.no !== 1 || it.wt !== 2) return undefined;
      var item = rebuild(it.data, function (m) {
        if (m.no !== 3 || m.wt !== 2) return undefined;
        return firstVarint(m.data, 1) === 12 ? null : undefined;
      });
      return item === it.data ? undefined : ldField(1, item);
    });
    return list === f.data ? undefined : ldField(1, list);
  });
}

// ---------- gRPC 帧 ----------
function on(v) { return !(v === false || v === "false" || v === 0 || v === "0"); }
function main() {
  var path = ($request.url || "").split("?")[0];
  var isView = /viewunite\.v1\.View\/View$/.test(path);
  var isML = /reply\.v1\.Reply\/MainList$/.test(path);
  var isSearch = /polymer\.app\.search\.v1\.Search\/SearchAll$/.test(path);
  var isDyn = /app\.dynamic\.v2\.Dynamic\/DynAll$/.test(path);
  if (!isView && !isML && !isSearch && !isDyn) return $done({});
  var arg = (typeof $argument === "object" && $argument) ? $argument : {};
  CFG.purify = on(arg.purifyComment);
  CFG.hideSearchTags = on(arg.hideSearchTags);
  CFG.hideVote = on(arg.hideVote);
  CFG.hideFeedComment = on(arg.hideFeedComment);
  if ((isSearch || isDyn) && !CFG.hideFeedComment) return $done({});
  var body = $response.body;
  if (!(body instanceof Uint8Array) && $response.bodyBytes) body = $response.bodyBytes;
  if (!(body instanceof Uint8Array) || body.length < 5) return $done({});
  var flag = body[0];
  var len = ((body[1] << 24) | (body[2] << 16) | (body[3] << 8) | body[4]) >>> 0;
  var payload = body.subarray(5, 5 + len);
  if (flag === 1) payload = gunzip(payload);
  var name = isView ? "View" : isML ? "MainList" : isSearch ? "SearchAll" : "DynAll";
  var out = isView ? handleView(payload) : isML ? handleMainList(payload, CFG.purify)
          : isSearch ? handleSearchAll(payload) : handleDynAll(payload);
  if (out === payload) { console.log("[BiliLite] " + name + " unchanged"); return $done({}); }
  var n = out.length, res = new Uint8Array(5 + n);
  res[0] = 0; res[1] = n >>> 24; res[2] = (n >>> 16) & 255; res[3] = (n >>> 8) & 255; res[4] = n & 255;
  res.set(out, 5);
  console.log("[BiliLite] " + name + " " + payload.length + " -> " + n);
  $done({ status: $response.status, headers: $response.headers, body: res });
}
try { main(); } catch (e) { console.log("[BiliLite] error: " + e + " (pass through)"); $done({}); }
