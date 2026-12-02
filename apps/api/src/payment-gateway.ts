import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  createDecipheriv,
  randomBytes,
} from "node:crypto";

@Injectable()
export class PaymentGateway {
  isMock() {
    return process.env.PAYMENT_MOCK === "true";
  }
  private config(name: string) {
    const value = process.env[name]?.trim();
    if (!value) throw new ServiceUnavailableException("微信支付尚未配置");
    return value.replaceAll("\\n", "\n");
  }
  private verify(raw: string, headers: Record<string, string | undefined>) {
    try {
      const timestamp = headers["wechatpay-timestamp"] || "";
      const nonce = headers["wechatpay-nonce"] || "";
      const signature = headers["wechatpay-signature"] || "";
      if (
        !/^\d+$/.test(timestamp) ||
        Math.abs(Date.now() / 1000 - Number(timestamp)) > 300
      )
        throw new Error();
      const serial = process.env.WECHAT_PAY_PLATFORM_SERIAL_NO;
      if (serial && serial !== headers["wechatpay-serial"]) throw new Error();
      const verifier = createVerify("RSA-SHA256");
      verifier.update(`${timestamp}\n${nonce}\n${raw}\n`);
      if (
        !verifier.verify(
          createPublicKey(this.config("WECHAT_PAY_PLATFORM_PUBLIC_KEY")),
          signature,
          "base64",
        )
      )
        throw new Error();
    } catch {
      throw new BadRequestException("微信支付验签失败");
    }
  }
  private async request(method: string, path: string, data?: object) {
    const mchid = this.config("WECHAT_PAY_MCH_ID"),
      serial = this.config("WECHAT_PAY_SERIAL_NO");
    this.config("WECHAT_PAY_PLATFORM_PUBLIC_KEY");
    const nonce = randomBytes(16).toString("hex"),
      timestamp = String(Math.floor(Date.now() / 1000));
    const body = data ? JSON.stringify(data) : "";
    const signer = createSign("RSA-SHA256");
    signer.update(`${method}\n${path}\n${timestamp}\n${nonce}\n${body}\n`);
    const signature = signer.sign(
      createPrivateKey(this.config("WECHAT_PAY_PRIVATE_KEY")),
      "base64",
    );
    let response: Response;
    try {
      response = await fetch(`https://api.mch.weixin.qq.com${path}`, {
        method,
        signal: AbortSignal.timeout(30000),
        headers: {
          Authorization: `WECHATPAY2-SHA256-RSA2048 mchid="${mchid}",nonce_str="${nonce}",timestamp="${timestamp}",serial_no="${serial}",signature="${signature}"`,
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": "IMP/1.0",
        },
        ...(body ? { body } : {}),
      });
    } catch {
      throw new BadGatewayException("微信支付连接失败，请稍后重试");
    }
    const raw = await response.text();
    // 支付平台响应也必须验签，不能仅凭 HTTP 成功确认付款。
    if (response.status !== 204)
      this.verify(raw, Object.fromEntries(response.headers));
    if (!response.ok)
      throw new BadGatewayException("微信支付请求失败，请稍后重试");
    return raw ? JSON.parse(raw) : {};
  }
  async create(orderNo: string, amountFen: number, description: string) {
    if (this.isMock()) return `imp://pay/${orderNo}`;
    const notify =
      process.env.PAYMENT_NOTIFY_URL ||
      `${(process.env.APP_ORIGIN || "").replace(/\/$/, "")}/api/v1/billing/wechat/notify`;
    if (!notify.startsWith("https://"))
      throw new ServiceUnavailableException("请配置 HTTPS 支付回调地址");
    const data = await this.request("POST", "/v3/pay/transactions/native", {
      appid: this.config("WECHAT_PAY_APP_ID"),
      mchid: this.config("WECHAT_PAY_MCH_ID"),
      description: description.slice(0, 120),
      out_trade_no: orderNo,
      notify_url: notify,
      amount: { total: amountFen, currency: "CNY" },
      time_expire: new Date(Date.now() + 15 * 60000).toISOString(),
    });
    if (
      typeof data.code_url !== "string" ||
      !data.code_url.startsWith("weixin://")
    )
      throw new BadGatewayException("微信支付二维码无效");
    return data.code_url;
  }
  query(orderNo: string) {
    return this.isMock()
      ? Promise.resolve(null)
      : this.request(
          "GET",
          `/v3/pay/transactions/out-trade-no/${encodeURIComponent(orderNo)}?mchid=${encodeURIComponent(this.config("WECHAT_PAY_MCH_ID"))}`,
        );
  }
  async close(orderNo: string) {
    if (!this.isMock())
      await this.request(
        "POST",
        `/v3/pay/transactions/out-trade-no/${encodeURIComponent(orderNo)}/close`,
        { mchid: this.config("WECHAT_PAY_MCH_ID") },
      );
  }
  parseNotify(raw: Buffer, headers: Record<string, string | undefined>) {
    if (!raw?.length) throw new BadRequestException("支付通知无效");
    this.verify(raw.toString("utf8"), headers);
    try {
      const { resource } = JSON.parse(raw.toString("utf8"));
      if (resource.algorithm !== "AEAD_AES_256_GCM") throw new Error();
      const ciphertext = Buffer.from(resource.ciphertext, "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        Buffer.from(this.config("WECHAT_PAY_API_V3_KEY")),
        Buffer.from(resource.nonce),
      );
      decipher.setAuthTag(ciphertext.subarray(-16));
      decipher.setAAD(Buffer.from(resource.associated_data || ""));
      return JSON.parse(
        Buffer.concat([
          decipher.update(ciphertext.subarray(0, -16)),
          decipher.final(),
        ]).toString("utf8"),
      );
    } catch {
      throw new BadRequestException("支付通知解密失败");
    }
  }
  validateTrade(data: any, amountFen: number) {
    if (
      data.appid !== this.config("WECHAT_PAY_APP_ID") ||
      data.mchid !== this.config("WECHAT_PAY_MCH_ID") ||
      data.amount?.total !== amountFen ||
      data.amount?.currency !== "CNY" ||
      data.trade_state !== "SUCCESS"
    )
      throw new BadRequestException("支付金额或商户信息不匹配");
  }
}
