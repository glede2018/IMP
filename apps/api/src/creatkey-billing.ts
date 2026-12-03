import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
  ForbiddenException,
} from "@nestjs/common";
import { IsString, IsUUID, Length } from "class-validator";
import { SessionGuard, type AuthRequest } from "./auth.js";
import { hasPermission, permissionsFor } from "./permissions.js";
import { CreatKeyClient } from "./creatkey-client.js";

class CreateOrderDto {
  @IsString() @Length(1, 100) packageId!: string;
  @IsUUID() requestId!: string;
}
@Controller("billing")
@UseGuards(SessionGuard)
export class CreatKeyBillingController {
  constructor(private client: CreatKeyClient) {}
  private recharge(req: AuthRequest) {
    if (!hasPermission(permissionsFor(req.user), "recharge/pay"))
      throw new ForbiddenException("没有充值权限");
  }
  // 所有用户看到同一个 CreatKey 结算账户，不创建或扣减 IMP 个人钱包。
  @Get("balance") balance(@Req() req: AuthRequest) {
    return this.client.request("/billing/account", req.user.organizationId);
  }
  @Get("packages") packages(@Req() req: AuthRequest) {
    this.recharge(req);
    return this.client.request("/billing/packages", req.user.organizationId);
  }
  @Post("orders") create(@Req() req: AuthRequest, @Body() dto: CreateOrderDto) {
    this.recharge(req);
    return this.client.request(
      "/billing/orders",
      req.user.organizationId,
      { packageId: dto.packageId },
      `${req.user.id}:${dto.requestId}`,
    );
  }
  @Get("orders/:id") order(@Req() req: AuthRequest, @Param("id") id: string) {
    this.recharge(req);
    return this.client.request(
      `/billing/orders/${encodeURIComponent(id)}`,
      req.user.organizationId,
    );
  }
  @Post("orders/:id/cancel") cancel(
    @Req() req: AuthRequest,
    @Param("id") id: string,
  ) {
    this.recharge(req);
    return this.client.request(
      `/billing/orders/${encodeURIComponent(id)}/cancel`,
      req.user.organizationId,
      {},
    );
  }
}
