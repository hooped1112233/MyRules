// CCB 去VPN检测弹窗
// 拦截建行手机银行设备指纹（N-SDS）威胁等级上报
// 只拦截 PushAppThreatLevelInfo（上报威胁等级，含VPN检测结果），放行 GetAppConf / GetFewAppConf 等配置请求
const body = ($request.body || '');
if (body.indexOf('PushAppThreatLevelInfo') !== -1) {
    // 返回成功响应，阻止威胁等级上报到服务端
    $done({
        response: {
            status: 200,
            headers: {'Content-Type': 'application/json;charset=UTF-8'},
            body: '{"Res_Rtn_Code":"000000","Res_Rtn_Msg":"","Ret_Enc_Inf":""}'
        }
    });
} else {
    $done({});
}
