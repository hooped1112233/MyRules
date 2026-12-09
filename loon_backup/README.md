# Loon 配置备份

备份自 Loon 配置 `2026_12_08.lcf` 中引用的远程插件与规则，备份时间 2026-12-09。

备份原因：近期多位作者删库，远程链接可能失效，先把在用的存到自己库里。

## 包含的文件

远程规则（11 个，来自原作者仓库）：

| 文件 | 来源 |
|---|---|
| LAN.list | fmz200/wool_scripts |
| rejectAd.list | fmz200/wool_scripts |
| Apple.list | blackmatrix7/ios_rule_script |
| Apple_Domain.list | blackmatrix7/ios_rule_script |
| AI.list | fmz200/wool_scripts |
| TikTok.list | blackmatrix7/ios_rule_script |
| Telegram.list | blackmatrix7/ios_rule_script |
| Spotify.list | blackmatrix7/ios_rule_script |
| Twitter.list | fmz200/wool_scripts |
| YouTube.list | blackmatrix7/ios_rule_script |
| GeoIP_CN.list | fmz200/wool_scripts |

远程插件（1 个）：

| 文件 | 来源 |
|---|---|
| ipquality-web-test.lpx | MaYIHEI/paperclip |

## 没备份的

- 本地插件（微博去广告-去Pure测试版、微博去广告-去底部数字提醒、常用软件去广告合集、 Bilibili_RemoveAds_fixed）：本地文件，不用备份。
- `Google_Resolve.list`：已在自己另一个库（hooped1112233/1）里。
- kelee.one 的 3 个插件（Node_detection_tool.lpx、Script-Hub.lpx、LoonGallery.lpx）：kelee.one 有 Cloudflare 拦截，备份时下载不到，需要时用 script.hub 从自己网络转存。

## 注意

这些是 2026-12-09 的快照，之后原作者更新不会自动同步。需要更新时重新下载覆盖。
