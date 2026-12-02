import type { AuthRequest } from "./auth.js";
import { hasPermission, permissionsFor } from "./permissions.js";

export const isSuperAdmin = (req: AuthRequest) =>
  hasPermission(permissionsFor(req.user), "*");
// 超级管理员查看当前组织全部数据，普通用户仅可访问本人数据。
export const personalScope = (req: AuthRequest) => ({
  organizationId: req.user.organizationId,
  ...(!isSuperAdmin(req) ? { creatorId: req.user.id } : {}),
});
