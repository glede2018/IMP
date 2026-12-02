import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createCipheriv, createSign } from "node:crypto";
import { PaymentGateway } from "../src/payment-gateway.js";

test("微信通知验签、解密、金额和商户校验；拒绝篡改与过期通知", () => {
  const previous = { ...process.env };
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  Object.assign(process.env, {
    WECHAT_PAY_PLATFORM_PUBLIC_KEY: publicKey.export({
      type: "spki",
      format: "pem",
    }),
    WECHAT_PAY_API_V3_KEY: "x".repeat(32),
    WECHAT_PAY_APP_ID: "wx-test",
    WECHAT_PAY_MCH_ID: "mch-test",
    WECHAT_PAY_PLATFORM_SERIAL_NO: "serial-test",
  });
  try {
    const data = {
      appid: "wx-test",
      mchid: "mch-test",
      trade_state: "SUCCESS",
      out_trade_no: "IMP-test",
      transaction_id: "transaction-test",
      amount: { total: 1000, currency: "CNY" },
    };
    const nonce = "123456789012",
      aad = "transaction";
    const cipher = createCipheriv(
      "aes-256-gcm",
      Buffer.from(process.env.WECHAT_PAY_API_V3_KEY!),
      Buffer.from(nonce),
    );
    cipher.setAAD(Buffer.from(aad));
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(data)),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    const raw = Buffer.from(
      JSON.stringify({
        resource: {
          algorithm: "AEAD_AES_256_GCM",
          nonce,
          associated_data: aad,
          ciphertext: ciphertext.toString("base64"),
        },
      }),
    );
    const timestamp = String(Math.floor(Date.now() / 1000));
    const notificationNonce = "notification-nonce";
    const signer = createSign("RSA-SHA256");
    signer.update(
      `${timestamp}\n${notificationNonce}\n${raw.toString("utf8")}\n`,
    );
    const headers = {
      "wechatpay-timestamp": timestamp,
      "wechatpay-nonce": notificationNonce,
      "wechatpay-signature": signer.sign(privateKey, "base64"),
      "wechatpay-serial": "serial-test",
    };
    const gateway = new PaymentGateway();
    assert.deepEqual(gateway.parseNotify(raw, headers), data);
    gateway.validateTrade(data, 1000);
    assert.throws(
      () => gateway.validateTrade(data, 999),
      /支付金额或商户信息不匹配/,
    );
    assert.throws(
      () => gateway.validateTrade({ ...data, mchid: "other" }, 1000),
      /不匹配/,
    );
    assert.throws(
      () => gateway.parseNotify(Buffer.from(raw.toString() + " "), headers),
      /验签失败/,
    );
    assert.throws(
      () =>
        gateway.parseNotify(raw, { ...headers, "wechatpay-timestamp": "1" }),
      /验签失败/,
    );
    assert.throws(
      () =>
        gateway.parseNotify(raw, { ...headers, "wechatpay-serial": "other" }),
      /验签失败/,
    );
  } finally {
    process.env = previous;
  }
});
