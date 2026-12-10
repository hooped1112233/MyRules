// 微博关闭访客（隐身访问总开关）：打开主页访客页时，把 updateswitcher 设为 0，对方看不到你的访问。
// 触发：http-response，匹配 wbox getsummary（主页访客页加载时就会调它）。
// 注意：这个接口是 SVIP 功能，非 SVIP 号调了服务端可能直接拒掉；返回原响应不变，页面正常加载。
(function () {
  try {
    var url = $request.url || '';
    var q = url.split('?')[1] || '';
    if (!q) { $done({}); return; }
    var postUrl = 'https://api.weibo.cn/2/!/wbox/2pi6c3qvdd/updateswitcher?' + q;
    var requestId = String(Date.now()) + String(Math.floor(Math.random() * 1000000));
    var body = 'switcher=0&requestId=' + requestId + '&image_format=0';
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
