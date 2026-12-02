import "../load-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createApp } from "../dist/app.js";
import { KeysService } from "../dist/keys.js";
import { WorkflowEngine } from "../dist/workflow-engine.js";
import { ModelGenerations } from "../dist/model-generations.js";
import { DouyinAnalyticsService } from "../dist/douyin-analytics.js";
import { DouyinService } from "../dist/douyin.js";
import { CreatKeyClient } from "../dist/creatkey-client.js";
import { hashPassword } from "../src/security.js";

test("关闭充值和余额限制：零余额记录实际消耗、幂等、个人隔离与历史预留兼容", async () => {
  const db = new PrismaClient();
  const org = await db.organization.create({
    data: { name: `usage-${randomUUID()}` },
  });
  const app = await createApp();
  const password = "Usage-test-password-2026";
  try {
    const users = await Promise.all(
      ["A", "B"].map((name) =>
        db.user.create({
          data: {
            organizationId: org.id,
            username: randomUUID(),
            name,
            phone:
              "139" +
              String(Math.floor(Math.random() * 100000000)).padStart(8, "0"),
            passwordHash: hashPassword(password),
            assignments: {
              create: {
                role: {
                  create: {
                    organizationId: org.id,
                    name,
                    code: randomUUID(),
                    permissions: [
                      "assets",
                      "assets:write",
                      "works",
                      "works:write",
                      "templates",
                    ],
                  },
                },
              },
            },
          },
        }),
      ),
    );
    await app.listen(0, "127.0.0.1");
    app.get(WorkflowEngine).onModuleDestroy();
    app.get(ModelGenerations).onModuleDestroy();
    app.get(DouyinAnalyticsService).onModuleDestroy();
    app.get(DouyinService).onModuleDestroy();
    const base = (await app.getUrl()) + "/api/v1";
    const headers = {
      "Content-Type": "application/json",
      "X-IMP-Request": "1",
      Origin: process.env.APP_ORIGIN!,
    };
    const cookies = await Promise.all(
      users.map(async (user) => {
        const r = await fetch(base + "/auth/login", {
          method: "POST",
          headers,
          body: JSON.stringify({ phone: user.phone, password }),
        });
        assert.equal(r.status, 200);
        return r.headers.get("set-cookie")!.split(";")[0];
      }),
    );
    const call = (
      path: string,
      cookie = cookies[0],
      method = "GET",
      body?: any,
    ) =>
      fetch(base + path, {
        method,
        headers: { ...headers, cookie },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    for (const path of [
      "/billing/packages",
      "/billing/manage/packages",
      "/billing/balance",
      "/billing/orders/unused",
    ]) {
      assert.equal((await call(path)).status, 404);
    }
    assert.equal(
      (
        await call("/billing/orders", cookies[0], "POST", {
          packageId: "unused",
          requestId: randomUUID(),
        })
      ).status,
      404,
    );
    const keys = app.get(KeysService);
    const ids = [randomUUID(), randomUUID()];
    await Promise.all(
      ids.map((id) =>
        db.$transaction((tx) =>
          keys.track(tx as any, users[0].id, id, "零余额生成"),
        ),
      ),
    );
    assert.equal(
      await db.keyWallet.count({ where: { userId: users[0].id } }),
      0,
    );
    await Promise.all([
      keys.settle(ids[0], 15),
      keys.settle(ids[0], 15),
      keys.settle(ids[1], 120),
    ]);
    const wallet = await keys.wallet(users[0].id);
    assert.equal(wallet.balance, 0);
    assert.equal(wallet.reserved, 0);
    assert.equal(
      await db.keyLedger.count({
        where: { userId: users[0].id, kind: "USAGE" },
      }),
      2,
    );
    const ledger = await (await call("/billing/ledger")).json();
    assert.equal(ledger.total, 2);
    assert.deepEqual(
      ledger.items
        .map((r: any) => r.amount)
        .sort((a: number, b: number) => a - b),
      [-120, -15],
    );
    assert.equal(
      (await (await call("/billing/ledger", cookies[1])).json()).total,
      0,
    );
    assert.equal((await call("/billing/ledger", "")).status, 401);
    const pendingId = randomUUID();
    await db.$transaction((tx) =>
      keys.track(tx as any, users[0].id, pendingId, "待补实际用量"),
    );
    await keys.settleReported(pendingId, undefined);
    assert.equal(
      (await db.keyReservation.findUniqueOrThrow({ where: { id: pendingId } }))
        .status,
      "tracking",
    );
    await keys.settleReported(pendingId, 27);
    assert.equal((await keys.wallet(users[0].id)).balance, 0);
    assert.equal(
      await db.keyLedger.count({ where: { reference: `usage:${pendingId}` } }),
      1,
    );
    // 来源模板未返回报价，也不应影响本地市场和素材选择页面。
    app.get(CreatKeyClient).template = async () => {
      throw new Error("不应请求模板报价");
    };
    const template = await db.template.create({
      data: {
        organizationId: org.id,
        title: "无费用模板",
        description: "",
        category: "test",
        sourceTemplateId: randomUUID(),
      },
    });
    assert.equal((await call("/templates")).status, 200);
    const prepared = await call(
      `/templates/${template.id}/prepare`,
      cookies[0],
      "POST",
      {},
    );
    assert.equal(prepared.status, 201, await prepared.text());
    // 停用前预留的费用只退回，消耗记录不再实际扣款。
    const oldId = randomUUID();
    await db.keyWallet
      .update({
        where: { userId: users[1].id },
        data: { balance: 30, reserved: 20 },
      })
      .catch(async () => {
        await db.keyWallet.create({
          data: { userId: users[1].id, balance: 30, reserved: 20 },
        });
      });
    await db.keyReservation.create({
      data: {
        id: oldId,
        userId: users[1].id,
        estimated: 20,
        description: "旧任务",
        status: "reserved",
      },
    });
    await keys.settle(oldId, 17);
    await keys.settle(oldId, 17);
    const released = await keys.wallet(users[1].id);
    assert.equal(released.balance, 50);
    assert.equal(released.reserved, 0);
    assert.equal(
      await db.keyLedger.count({ where: { reference: `usage:${oldId}` } }),
      1,
    );
  } finally {
    await app.close();
    await db.videoCreationDraft.deleteMany({
      where: { organizationId: org.id },
    });
    await db.template.deleteMany({ where: { organizationId: org.id } });
    await db.auditLog.deleteMany({ where: { organizationId: org.id } });
    await db.user.deleteMany({ where: { organizationId: org.id } });
    await db.accessRole.deleteMany({ where: { organizationId: org.id } });
    await db.organization.delete({ where: { id: org.id } });
    await db.$disconnect();
  }
});
