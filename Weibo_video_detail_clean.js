// Weibo 视频详情页：去“大家都在搜”+ 相关热搜词 + 发评论那一行，同时保留去广告
// 用途：/2/video/tiny_stream_mid_detail 返回的是当前视频的帖子数据。
//      “大家都在搜 · XXX”在 .status.video_info.bottom_banner 里，
//      相关热搜词在 .status.video_info.hot_search_words 里，
//      发评论那一行的提示语在 .status.comment_guide_placeholder，底部栏在 .status.bottom_bar_dyna。
// 为什么用 Script 而不用 Rewrite：
//      这个接口本来由 kelee 的 Weibo_remove_ads.js 处理（去视频广告）。
//      如果用 Rewrite 规则，Loon 会让 kelee 的脚本在这个接口上不跑，等于用去广告换去“都在搜”。
//      改成 Script 后，本脚本一次性把两件事都做了：去“都在搜”/热搜词/发评论行，
//      同时也删掉 kelee 会删的广告标记（ad_marked、promotion、video_info 里的推广字段等），
//      所以 kelee 的脚本在这个接口上不跑也没关系，鱼和熊掌都有了。
//      本脚本只匹配 tiny_stream_mid_detail，full_screen_stream / tiny_stream_video_list 还是走 kelee，不受影响。
// 失败安全：解析失败时原样返回，不影响正常使用。

var body = $response.body;
try {
  var data = JSON.parse(body);
  var st = data && data.status;
  if (st) {
    // --- 去“大家都在搜”和相关热搜词 ---
    if (st.video_info && typeof st.video_info === "object") {
      delete st.video_info.bottom_banner;
      delete st.video_info.hot_search_words;
      delete st.video_info.search_scheme;
      // --- kelee 会删的 video_info 推广字段，一并删掉 ---
      delete st.video_info.forward_redpacket_info;
      delete st.video_info.shopping;
      delete st.video_info.float_info;
      delete st.video_info.video_reward;
    }
    // --- 发评论那一行 ---
    delete st.comment_guide_placeholder;
    delete st.bottom_bar_dyna;
    if (typeof st.enable_comment_guide === "boolean") st.enable_comment_guide = false;
    // --- kelee 会删的帖子广告标记，一并处理 ---
    delete st.promotion;
    delete st.ad_state;
    delete st.is_ad;
    if (typeof st.ad_marked === "boolean") st.ad_marked = false;
    delete st.reward_exhibition_type;
    delete st.reward_scheme;
    delete st.reward_info;
  }
  $done({ body: JSON.stringify(data) });
} catch (e) {
  $done({});
}
