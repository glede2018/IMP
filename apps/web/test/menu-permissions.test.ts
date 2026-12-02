import { test } from "node:test";
import assert from "node:assert/strict";
import { canAccess, menuKey } from "../src/services/permissions.ts";
import type { UserInfo } from "../src/types";

test("模板列表与市场使用各自菜单权限，管理员仍可访问两个页面", () => {
  assert.equal(menuKey("/template-catalog"), "template-catalog");
  assert.equal(menuKey("/templates"), "templates");
  for (const [permissions, catalog, market] of [
    [["template-catalog"], true, false],
    [["templates"], false, true],
    [["templates:create"], false, false],
    [["*"], true, true],
  ] as const) {
    const user = { permissions: [...permissions] } as UserInfo;
    assert.equal(canAccess(user, "/template-catalog"), catalog);
    assert.equal(canAccess(user, "/templates"), market);
  }
});

test("内容运营和经营贡献归属系统首页权限，数据中心仍独立授权", () => {
  assert.equal(menuKey("/"), "home");
  assert.equal(menuKey("/home/business"), "home");
  const home = { permissions: ["home"] } as UserInfo;
  assert.equal(canAccess(home, "/"), true);
  assert.equal(canAccess(home, "/home/business"), true);
  assert.equal(canAccess(home, "/analytics"), false);
  const analytics = { permissions: ["analytics"] } as UserInfo;
  assert.equal(canAccess(analytics, "/"), false);
  assert.equal(canAccess(analytics, "/home/business"), false);
  assert.equal(canAccess(analytics, "/analytics"), true);
});

test("素材分类菜单独立授权，不随素材库权限自动显示", () => {
  assert.equal(menuKey("/material-categories"), "material-categories");
  const assets = { permissions: ["assets", "assets:write"] } as UserInfo;
  assert.equal(canAccess(assets, "/assets"), true);
  assert.equal(canAccess(assets, "/material-categories"), false);
  const categories = { permissions: ["material-categories"] } as UserInfo;
  assert.equal(canAccess(categories, "/material-categories"), true);
  assert.equal(canAccess(categories, "/assets"), false);
  assert.equal(
    canAccess({ permissions: ["*"] } as UserInfo, "/material-categories"),
    true,
  );
});
