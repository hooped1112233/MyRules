// 微博清除访客：打开“我的访问”列表时，把当页所有访问记录删掉（deletevisitrecord）。
// 触发：http-response，匹配 wbox getvisitedlist，需 requires-body=true。
// 注意：按（日期，uid）逐条删；多页的话往下翻，加载到哪页就清哪页；返回原响应不变，页面正常加载。
// 这个接口是 SVIP 功能，非 SVIP 号调了服务端可能直接拒掉。
(function () {
  try {
    var obj = JSON.parse($response.body || '{}');
    var list = (obj.data && obj.data.data) || [];
    if (!list.length) { $done({}); return; }
    var uid_infos = [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (it && it.date && it.uid) {
        uid_infos.push({ date: it.date, uid: it.uid });
      }
    }
    if (!uid_infos.length) { $done({}); return; }
    var url = $request.url || '';
    var q = url.split('?')[1] || '';
    if (!q) { $done({}); return; }
    var postUrl = 'https://api.weibo.cn/2/!/wbox/2pi6c3qvdd/deletevisitrecord?' + q;
    var requestId = String(Date.now()) + String(Math.floor(Math.random() * 1000000));
    var body = 'ab=1&image_format=0&requestId=' + requestId + '&uid_infos=' + encodeURIComponent(JSON.stringify(uid_infos));
    $httpClient.post({
      url: postUrl,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body
    }, function (error, response, data) {
      $done({});
    });
  } catch (e) {
    $done({});
  }
})();
