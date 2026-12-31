// 京东首页弹窗/楼层广告清理 2026-12-31
// functionId: queryPagePopWindow, secondFloor, bff_marketing_resource,
// material_getFloorContent_v1, qryH5BabelFloors
const AD_KEYS = /^(advertInfo|advert|adInfo|popup|popWindow|popwindow|marketingPic|floatLayer|commonPopup|commonPopup_dynamic|commonWindows|windowInfo|popInfo)$/i;
function clean(node) {
  if (Array.isArray(node)) { node.forEach(clean); return; }
  if (!node || typeof node !== "object") return;
  for (const k of Object.keys(node)) {
    if (AD_KEYS.test(k)) { delete node[k]; continue; }
    clean(node[k]);
  }
  if (Array.isArray(node.floors)) {
    node.floors = node.floors.filter(f => !/advert|popup|banner/i.test(f?.mId || ""));
  }
}
try {
  if (!$response.body) { $done({}); }
  else {
    const obj = JSON.parse($response.body);
    clean(obj);
    $done({ body: JSON.stringify(obj) });
  }
} catch (e) { $done({}); }
