// Bilibili 去视频下方搜索行 + 去评论区投票（View / MainList）
// 用途：去掉视频下方那行搜索词条（如“六恋一”“kpop恋爱考古”）；去掉评论区顶部的投票。
// 原理：这两个接口返回的都是 gRPC + gzip 压缩的 protobuf。本脚本解开 gzip，
//      按字段号删掉目标所在的字段，再按 gRPC 帧格式返回（不压缩，flag=0，
//      gRPC 客户端接受未压缩帧）。
//
//  View（视频详情）：ViewReply field 5 → field 1 → field 2 的模块列表里，
//      模块类型 field 1 == 65 的是搜索模块（其 field 28 里每词条 field 7='search'）。
//      删掉整个类型 65 模块。类型 37（BGM/话题）也用 field 28，但类型不同，不动。
//      （1166 抓包验证，通用结构，不依赖视频 ID/文案；适用于所有视频。）
//  MainList（评论）：顶层 field 23 是投票对象本身，顶层 field 28 是投票容器
//      （其 field 1 == 6，field 8 是内嵌的同一投票对象）。两个都要删。
//      正常评论在独立的 field 2 里，配置在 field 3 里，都不受影响。
//      （1166 抓包验证，通用结构，不依赖标题/ID；适用于所有视频。）
//
// 注意：本脚本跑在 kelee 的 ProtoBuf处理 之前，kelee 不再处理 View / MainList。
//      代价：kelee 在这两个接口上做的去广告/置顶广告清理会失效；
//      如在视频详情页或评论区看到广告，告诉我再补。
//
// 失败安全：任何一步出错都原样返回，不影响正常使用。

/* ================= 工具：Uint8Array 拼接 ================= */
function concatBytes(parts) {
  var total = 0, i;
  for (i = 0; i < parts.length; i++) total += parts[i].length;
  var out = new Uint8Array(total), off = 0;
  for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
  return out;
}
function toUint8Array(body) {
  if (!body) return null;
  if (body instanceof Uint8Array) return body;
  if (typeof ArrayBuffer !== "undefined" && body instanceof ArrayBuffer) return new Uint8Array(body);
  if (typeof body === "string") {
    var arr = new Uint8Array(body.length), i;
    for (i = 0; i < body.length; i++) arr[i] = body.charCodeAt(i) & 0xff;
    return arr;
  }
  return null;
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

/* ================= protobuf wire format（最小实现，保留未知字段） ================= */
function readVarint(bytes, pos) {
  var result = 0, shift = 0;
  while (true) {
    if (pos >= bytes.length) throw new Error("protobuf: varint overrun");
    var b = bytes[pos++];
    result += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) break;
    shift += 7;
    if (shift > 56) throw new Error("protobuf: varint too long");
  }
  return { value: result, next: pos };
}
function writeVarint(value) {
  value = Math.floor(value);
  var out = [], v = value;
  while (true) {
    var b = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) out.push(b | 0x80);
    else { out.push(b); break; }
  }
  return new Uint8Array(out);
}
// 解析为字段列表：{field, wt, value}，wt0=number，wt1/5=Uint8Array，wt2=Uint8Array
function parseFields(bytes) {
  var fields = [], pos = 0;
  while (pos < bytes.length) {
    var tag = readVarint(bytes, pos); pos = tag.next;
    var field = Math.floor(tag.value / 8);
    var wt = tag.value % 8;
    if (field === 0) throw new Error("protobuf: field 0");
    var value;
    if (wt === 0) {
      var v = readVarint(bytes, pos); value = v.value; pos = v.next;
    } else if (wt === 1) {
      if (pos + 8 > bytes.length) throw new Error("protobuf: fixed64 overrun");
      value = bytes.slice(pos, pos + 8); pos += 8;
    } else if (wt === 5) {
      if (pos + 4 > bytes.length) throw new Error("protobuf: fixed32 overrun");
      value = bytes.slice(pos, pos + 4); pos += 4;
    } else if (wt === 2) {
      var len = readVarint(bytes, pos); pos = len.next;
      if (len.value < 0 || pos + len.value > bytes.length) throw new Error("protobuf: length overrun");
      value = bytes.slice(pos, pos + len.value); pos += len.value;
    } else {
      throw new Error("protobuf: bad wire type " + wt);
    }
    fields.push({ field: field, wt: wt, value: value });
  }
  return fields;
}
function encodeFields(fields) {
  var parts = [], total = 0, i;
  for (i = 0; i < fields.length; i++) {
    var f = fields[i];
    var tag = writeVarint(f.field * 8 + f.wt);
    var enc;
    if (f.wt === 0) enc = concatBytes([tag, writeVarint(f.value)]);
    else if (f.wt === 1 || f.wt === 5) enc = concatBytes([tag, f.value]);
    else enc = concatBytes([tag, writeVarint(f.value.length), f.value]);
    parts.push(enc); total += enc.length;
  }
  var out = new Uint8Array(total), off = 0;
  for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
  return out;
}

/* ================= UpList（最常访问）：DynAllReply 的 field 2 ================= */
// 结构（1110 抓包确认）：
//   DynAllReply field 2 = UpList，里面 field 2（repeated）是每个 Up 的信息。
//   每个 Up 里 field 3 是名字，field 15 是直播状态文本（"直播中"），
//   只有正在直播的 Up 才有 field 15，没直播的没有。
//   1110 抓包共 44 个 Up，只有 永雏塔菲、明前奶绿 有 field 15（2人直播中）。
// displayUpList 含义（跟插件原有的 displayUpList 开关一致）：
//   "show"：一直显示；"hide"：一直隐藏；
//   "auto"：列表里有人直播才显示，没人直播就隐藏。
function upListHasLive(upListBytes) {
  var ups = parseFields(upListBytes);
  for (var i = 0; i < ups.length; i++) {
    var u = ups[i];
    if (u.field !== 2 || u.wt !== 2) continue;
    var info = parseFields(u.value);
    for (var j = 0; j < info.length; j++) {
      if (info[j].field === 15 && info[j].wt === 2) return true;
    }
  }
  return false;
}

/* ================= DynAll：去掉 type-12 评论预览模块 ================= */
function transformDynAll(pb, displayUpList) {
  var top = parseFields(pb);
  var changed = false;
  var newTop = [];
  for (var i = 0; i < top.length; i++) {
    var f = top[i];
    if (f.field === 2 && f.wt === 2) {
      // UpList（最常访问）：按 displayUpList 处理。
      // 注意：本脚本跑在 kelee 的 ProtoBuf处理 之前，kelee 不再处理 DynAll，
      // 所以 displayUpList 的隐藏/自动逻辑必须在这里做，否则开关失效。
      if (displayUpList === "hide") { changed = true; continue; }
      if (displayUpList === "auto" && !upListHasLive(f.value)) { changed = true; continue; }
      newTop.push(f);
    } else if (f.field === 1 && f.wt === 2) {
      var dl = parseFields(f.value);
      var newDl = [];
      for (var j = 0; j < dl.length; j++) {
        var df = dl[j];
        if (df.field === 1 && df.wt === 2) {
          var item = parseFields(df.value);
          // 点赞动态过滤（默认关闭，LIKE_CARD_TYPE = -1；见文件头 TODO）
          if (LIKE_CARD_TYPE >= 0) {
            var ct = null;
            for (var ci = 0; ci < item.length; ci++) {
              if (item[ci].field === 1 && item[ci].wt === 0) { ct = item[ci].value; break; }
            }
            if (ct === LIKE_CARD_TYPE) { changed = true; continue; }
          }
          var newItem = [], itemChanged = false;
          for (var k = 0; k < item.length; k++) {
            var mf = item[k];
            if (mf.field === 3 && mf.wt === 2) {
              var inner = parseFields(mf.value);
              var t1 = null;
              for (var m = 0; m < inner.length; m++) {
                if (inner[m].field === 1 && inner[m].wt === 0) { t1 = inner[m].value; break; }
              }
              if (t1 === 12) { itemChanged = true; continue; } // 评论预览模块，删掉
            }
            newItem.push(mf);
          }
          if (itemChanged) {
            changed = true;
            newDl.push({ field: df.field, wt: df.wt, value: encodeFields(newItem) });
          } else {
            newDl.push(df);
          }
        } else {
          newDl.push(df);
        }
      }
      newTop.push({ field: f.field, wt: f.wt, value: encodeFields(newDl) });
    } else {
      newTop.push(f);
    }
  }
  return changed ? encodeFields(newTop) : pb;
}

/* ================= SearchAll：去掉 field37 下的 field17 评论预览 ================= */
function transformSearchAll(pb) {
  var top = parseFields(pb);
  var changed = false;
  var newTop = [];
  for (var i = 0; i < top.length; i++) {
    var f = top[i];
    if (f.field === 4 && f.wt === 2) {
      var item = parseFields(f.value);
      var newItem = [], itemChanged = false;
      for (var j = 0; j < item.length; j++) {
        var sf = item[j];
        if (sf.field === 37 && sf.wt === 2) {
          var inner = parseFields(sf.value);
          var newInner = [], innerChanged = false;
          for (var k = 0; k < inner.length; k++) {
            if (inner[k].field === 17 && inner[k].wt === 2) { innerChanged = true; continue; } // 评论预览，删掉
            newInner.push(inner[k]);
          }
          if (innerChanged) {
            itemChanged = true;
            newItem.push({ field: sf.field, wt: sf.wt, value: encodeFields(newInner) });
          } else {
            newItem.push(sf);
          }
        } else {
          newItem.push(sf);
        }
      }
      if (itemChanged) {
        changed = true;
        newTop.push({ field: f.field, wt: f.wt, value: encodeFields(newItem) });
      } else {
        newTop.push(f);
      }
    } else {
      newTop.push(f);
    }
  }
  return changed ? encodeFields(newTop) : pb;
}

/* ================= View：去掉视频下方搜索词条行 ================= */
// 路径（1166 抓包验证，通用结构，不依赖视频 ID/文案）：
//   ViewReply field 5 → field 1（第 1 个）→ field 2 → 其重复 field 2（模块列表）
//   模块的 field 1（varint）是模块类型；类型 65 是搜索模块，其 field 28 里是词条
//   （每词条 field 3=文本、field 7='search'）。删掉整个类型 65 模块。
// 注意：类型 37 的模块也用 field 28（BGM/话题，field 7='bgm'/'topic'），
//   只按类型 65 删，不动 37。
function isSearchModule(modBytes) {
  try {
    var mf = parseFields(modBytes);
    var t = null, has28 = false;
    for (var i = 0; i < mf.length; i++) {
      if (mf[i].field === 1 && mf[i].wt === 0) t = mf[i].value;
      if (mf[i].field === 28 && mf[i].wt === 2) has28 = true;
    }
    return t === 65 && has28;
  } catch (e) { return false; }
}
function transformView(pb) {
  var top = parseFields(pb);
  var changed = false;
  var newTop = [];
  for (var i = 0; i < top.length; i++) {
    var f = top[i];
    if (f.field === 5 && f.wt === 2) {
      var a, newA = [], aChanged = false;
      try { a = parseFields(f.value); } catch (e) { newTop.push(f); continue; }
      for (var j = 0; j < a.length; j++) {
        var af = a[j];
        if (af.field === 1 && af.wt === 2) {
          var b, newB = [], bChanged = false;
          try { b = parseFields(af.value); } catch (e) { newA.push(af); continue; }
          for (var k = 0; k < b.length; k++) {
            var bf = b[k];
            if (bf.field === 2 && bf.wt === 2) {
              var c, newC = [], cChanged = false;
              try { c = parseFields(bf.value); } catch (e) { newB.push(bf); continue; }
              for (var m = 0; m < c.length; m++) {
                var cf = c[m];
                if (cf.field === 2 && cf.wt === 2 && isSearchModule(cf.value)) { cChanged = true; continue; }
                newC.push(cf);
              }
              if (cChanged) {
                bChanged = true;
                newB.push({ field: bf.field, wt: bf.wt, value: encodeFields(newC) });
              } else {
                newB.push(bf);
              }
            } else {
              newB.push(bf);
            }
          }
          if (bChanged) {
            aChanged = true;
            newA.push({ field: af.field, wt: af.wt, value: encodeFields(newB) });
          } else {
            newA.push(af);
          }
        } else {
          newA.push(af);
        }
      }
      if (aChanged) {
        changed = true;
        newTop.push({ field: f.field, wt: f.wt, value: encodeFields(newA) });
      } else {
        newTop.push(f);
      }
    } else {
      newTop.push(f);
    }
  }
  return changed ? encodeFields(newTop) : pb;
}

/* ================= MainList：去掉评论区投票 ================= */
// 路径（1166 抓包验证，通用结构，不依赖标题/ID）：
//   MainListReply 顶层 field 23 是投票对象本身；顶层 field 28 是投票容器
//   （其 field 1 == 6，field 8 是内嵌的同一投票对象）。两个都要删，缺一不可。
//   正常评论在独立的 field 2 里，配置在 field 3 里，都不受影响。
// 为稳妥起见：field 23 只在它像投票时才删（有 field 2 标题 + field 4 选项）；
//   field 28 只在内层 field 1 == 6 时才删。
function looksLikeVote(vBytes) {
  try {
    var vf = parseFields(vBytes);
    var hasTitle = false, hasOpt = false;
    for (var i = 0; i < vf.length; i++) {
      if (vf[i].field === 2 && vf[i].wt === 2) hasTitle = true;
      if (vf[i].field === 4 && vf[i].wt === 2) hasOpt = true;
    }
    return hasTitle && hasOpt;
  } catch (e) { return false; }
}
function isVoteContainer(cBytes) {
  try {
    var cf = parseFields(cBytes);
    for (var i = 0; i < cf.length; i++) {
      if (cf[i].field === 1 && cf[i].wt === 0 && cf[i].value === 6) return true;
    }
    return false;
  } catch (e) { return false; }
}
function transformMainList(pb) {
  var top = parseFields(pb);
  var changed = false;
  var newTop = [];
  for (var i = 0; i < top.length; i++) {
    var f = top[i];
    if (f.field === 23 && f.wt === 2 && looksLikeVote(f.value)) { changed = true; continue; }
    if (f.field === 28 && f.wt === 2 && isVoteContainer(f.value)) { changed = true; continue; }
    newTop.push(f);
  }
  return changed ? encodeFields(newTop) : pb;
}

/* ================= gRPC 帧处理 ================= */
function processGrpc(body, kind, displayUpList) {
  var frames = [], pos = 0;
  while (pos + 5 <= body.length) {
    var flag = body[pos];
    var len = ((body[pos + 1] << 24) | (body[pos + 2] << 16) | (body[pos + 3] << 8) | body[pos + 4]) >>> 0;
    if (len < 0 || pos + 5 + len > body.length) break;
    var payload = body.slice(pos + 5, pos + 5 + len);
    var pb;
    if (flag === 1) {
      if (payload.length >= 2 && payload[0] === 0x1f && payload[1] === 0x8b) pb = gunzip(payload);
      else pb = payload;
    } else {
      pb = payload;
    }
    var newPb;
    if (kind === "view") newPb = transformView(pb);
    else if (kind === "mainlist") newPb = transformMainList(pb);
    else newPb = pb;
    // 输出为未压缩帧（flag=0），gRPC 客户端接受
    var frame = new Uint8Array(5 + newPb.length);
    frame[0] = 0;
    frame[1] = (newPb.length >>> 24) & 0xff;
    frame[2] = (newPb.length >>> 16) & 0xff;
    frame[3] = (newPb.length >>> 8) & 0xff;
    frame[4] = newPb.length & 0xff;
    frame.set(newPb, 5);
    frames.push(frame);
    pos += 5 + len;
  }
  if (pos < body.length) frames.push(body.slice(pos)); // 尾部无法解析的数据原样保留
  return concatBytes(frames);
}

/* ================= Loon 入口 ================= */
(function () {
  try {
    var url = ($request && $request.url) || "";
    var isView = url.indexOf("viewunite.v1.View/View") !== -1 || url.indexOf("app.view.v1.View/View") !== -1;
    var isMainList = url.indexOf("community.reply.v1.Reply/MainList") !== -1;
    if (!isView && !isMainList) { $done({}); return; }
    var bytes = toUint8Array($response && $response.body);
    if (!bytes || bytes.length < 5) { $done({}); return; }
    var kind = isView ? "view" : "mainlist";
    var out = processGrpc(bytes, kind, null);
    $done({ body: out });
  } catch (e) {
    $done({}); // 任何错误都原样返回，不影响使用
  }
})();
