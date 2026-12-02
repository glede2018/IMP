import {
  Injectable,
  Controller,
  UseGuards,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Req,
  Headers,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import {
  IsString,
  IsInt,
  IsBoolean,
  IsOptional,
  IsUUID,
  Length,
  Min,
  Max,
  IsIn,
} from "class-validator";
import { Type } from "class-transformer";
import { randomBytes, randomUUID } from "node:crypto";
import { Database } from "./database.js";
import { KeysService } from "./keys.js";
import { PaymentGateway } from "./payment-gateway.js";
import { SessionGuard, type AuthRequest } from "./auth.js";
import { hasPermission, permissionsFor } from "./permissions.js";
class PackageDto {
  @IsString() @Length(1, 60) name!: string;
  @IsInt() @Min(1) @Max(1000000000) keys!: number;
  @IsInt() @Min(1) @Max(100000000) amountFen!: number;
  @IsBoolean() active = true;
  @IsInt() @Min(0) @Max(99999) sortOrder = 0;
}
class OrderDto {
  @IsString() @Length(1, 100) packageId!: string;
  @IsUUID() requestId!: string;
}
class LedgerQuery {
  @Type(() => Number) @IsInt() @Min(1) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 10;
  @IsOptional()
  @IsIn(["RECHARGE", "CONSUME", "ADJUST", "RESERVE", "RELEASE"])
  kind?: string;
}
class AdjustDto {
  @IsInt() @Min(-1000000000) @Max(1000000000) amount!: number;
  @IsString() @Length(1, 200) reason!: string;
  @IsUUID() requestId!: string;
}
const recharge = (req: AuthRequest) => {
  if (!hasPermission(permissionsFor(req.user), "recharge"))
    throw new ForbiddenException("没有充值中心访问权限");
};
const manage = (req: AuthRequest) => {
  if (!hasPermission(permissionsFor(req.user), "recharge/manage"))
    throw new ForbiddenException("没有充值设置权限");
};
@Injectable()
export class BillingService {
  constructor(
    private db: Database,
    private keys: KeysService,
    private gateway: PaymentGateway,
  ) {}
  async packages(organizationId: string, all = false) {
    if (!(await this.db.rechargePackage.count({ where: { organizationId } })))
      await this.db.rechargePackage.createMany({
        skipDuplicates: true,
        data: [
          {
            organizationId,
            code: "starter",
            name: "轻量包",
            keys: 100,
            amountFen: 1000,
            sortOrder: 10,
          },
          {
            organizationId,
            code: "popular",
            name: "常用包",
            keys: 550,
            amountFen: 5000,
            sortOrder: 20,
          },
          {
            organizationId,
            code: "pro",
            name: "进阶包",
            keys: 1200,
            amountFen: 10000,
            sortOrder: 30,
          },
        ],
      });
    return this.db.rechargePackage.findMany({
      where: { organizationId, ...(!all ? { active: true } : {}) },
      orderBy: [{ sortOrder: "asc" }, { amountFen: "asc" }],
    });
  }
  async ledger(userId: string, q: LedgerQuery) {
    const where = { userId, ...(q.kind ? { kind: q.kind } : {}) };
    const [wallet, items, total] = await Promise.all([
      this.keys.wallet(userId),
      this.db.keyLedger.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
      this.db.keyLedger.count({ where }),
    ]);
    return { wallet, items, total, page: q.page, pageSize: q.pageSize };
  }
  async create(req: AuthRequest, dto: OrderDto) {
    const old = await this.db.rechargeOrder.findUnique({
      where: {
        userId_requestId: { userId: req.user.id, requestId: dto.requestId },
      },
    });
    if (old) {
      if (old.packageId !== dto.packageId)
        throw new BadRequestException("充值请求不匹配");
      return { ...old, mock: this.gateway.isMock() };
    }
    const item = await this.db.rechargePackage.findFirst({
      where: {
        id: dto.packageId,
        organizationId: req.user.organizationId,
        active: true,
      },
    });
    if (!item) throw new BadRequestException("充值套餐无效或已下架");
    const order = await this.db.rechargeOrder.create({
      data: {
        orderNo: `IMP${Date.now()}${randomBytes(5).toString("hex")}`,
        organizationId: req.user.organizationId,
        userId: req.user.id,
        requestId: dto.requestId,
        packageId: item.id,
        packageName: item.name,
        keys: item.keys,
        amountFen: item.amountFen,
        expiresAt: new Date(Date.now() + 15 * 60000),
      },
    });
    try {
      const qrUrl = await this.gateway.create(
        order.orderNo,
        order.amountFen,
        `IMP ${order.keys} Keys`,
      );
      return {
        ...(await this.db.rechargeOrder.update({
          where: { id: order.id },
          data: { qrUrl },
        })),
        mock: this.gateway.isMock(),
      };
    } catch (error) {
      await this.db.rechargeOrder.updateMany({
        where: { id: order.id, status: "PENDING" },
        data: { status: "CLOSED" },
      });
      throw error;
    }
  }
  async complete(orderNo: string, tradeNo: string, payload?: any) {
    if (!tradeNo || tradeNo.length > 100)
      throw new BadRequestException("支付流水无效");
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "RechargeOrder" WHERE "orderNo"=${orderNo} FOR UPDATE`;
      const order = await tx.rechargeOrder.findUnique({ where: { orderNo } });
      if (!order) throw new NotFoundException("充值订单不存在");
      if (payload) this.gateway.validateTrade(payload, order.amountFen);
      if (order.status === "PAID") return order;
      if (!payload && !this.gateway.isMock())
        throw new ForbiddenException("充值确认方式无效");
      const wallet = await tx.keyWallet.upsert({
        where: { userId: order.userId },
        create: { userId: order.userId, balance: order.keys },
        update: { balance: { increment: order.keys } },
      });
      const paid = await tx.rechargeOrder.update({
        where: { id: order.id },
        data: { status: "PAID", tradeNo, paidAt: new Date() },
      });
      await tx.keyLedger.create({
        data: {
          userId: order.userId,
          kind: "RECHARGE",
          amount: order.keys,
          balanceAfter: wallet.balance,
          reservedAfter: wallet.reserved,
          reference: `recharge:${order.id}`,
          description: `微信充值 · ${order.packageName}`,
        },
      });
      return paid;
    });
  }
  async get(id: string, userId: string) {
    let order = await this.db.rechargeOrder.findFirst({
      where: { id, userId },
    });
    if (!order) throw new NotFoundException("充值订单不存在");
    if (order.status === "PENDING" && !this.gateway.isMock()) {
      const trade = await this.gateway.query(order.orderNo);
      if (trade?.trade_state === "SUCCESS")
        order = await this.complete(order.orderNo, trade.transaction_id, trade);
    }
    return { ...order, mock: this.gateway.isMock() };
  }
  async cancel(id: string, userId: string) {
    const order = await this.get(id, userId);
    if (order.status !== "PENDING") return order;
    await this.gateway.close(order.orderNo);
    await this.db.rechargeOrder.updateMany({
      where: { id, userId, status: "PENDING" },
      data: { status: "CLOSED" },
    });
    return this.db.rechargeOrder.findUniqueOrThrow({ where: { id } });
  }
  async target(req: AuthRequest, userId: string) {
    if (!hasPermission(permissionsFor(req.user), "users"))
      throw new ForbiddenException("没有用户管理权限");
    if (
      !(await this.db.user.findFirst({
        where: { id: userId, organizationId: req.user.organizationId },
      }))
    )
      throw new NotFoundException("用户不存在");
    return userId;
  }
  async adjust(req: AuthRequest, userId: string, dto: AdjustDto) {
    manage(req);
    await this.target(req, userId);
    if (!dto.amount || !dto.reason.trim())
      throw new BadRequestException("请填写调整数量和原因");
    return this.db.$transaction(async (tx) => {
      await tx.keyWallet.upsert({
        where: { userId },
        create: { userId },
        update: {},
      });
      await tx.$queryRaw`SELECT "userId" FROM "KeyWallet" WHERE "userId"=${userId} FOR UPDATE`;
      const reference = `adjust:${req.user.id}:${dto.requestId}`;
      const prior = await tx.keyLedger.findUnique({ where: { reference } });
      if (prior) {
        if (
          prior.userId !== userId ||
          prior.amount !== dto.amount ||
          prior.description !== dto.reason.trim()
        )
          throw new BadRequestException("调整请求不匹配");
        return prior;
      }
      const updated = await tx.keyWallet.updateMany({
        where: {
          userId,
          ...(dto.amount < 0 ? { balance: { gte: -dto.amount } } : {}),
        },
        data: { balance: { increment: dto.amount } },
      });
      if (!updated.count)
        throw new BadRequestException("扣减数量超过可用 Keys");
      const wallet = await tx.keyWallet.findUniqueOrThrow({
        where: { userId },
      });
      const ledger = await tx.keyLedger.create({
        data: {
          userId,
          kind: "ADJUST",
          amount: dto.amount,
          balanceAfter: wallet.balance,
          reservedAfter: wallet.reserved,
          reference,
          description: dto.reason.trim(),
          actorId: req.user.id,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: req.user.organizationId,
          actorId: req.user.id,
          action: "keys.adjust",
          entityId: ledger.id,
        },
      });
      return ledger;
    });
  }
}
@Controller("billing")
@UseGuards(SessionGuard)
export class BillingController {
  constructor(
    private db: Database,
    private service: BillingService,
    private keys: KeysService,
    private gateway: PaymentGateway,
  ) {}
  @Get("balance") balance(@Req() req: AuthRequest) {
    return this.keys.wallet(req.user.id);
  }
  @Get("ledger") ledger(@Req() req: AuthRequest, @Query() q: LedgerQuery) {
    return this.service.ledger(req.user.id, q);
  }
  @Get("packages") packages(@Req() req: AuthRequest) {
    recharge(req);
    return this.service.packages(req.user.organizationId);
  }
  @Get("manage/packages") all(@Req() req: AuthRequest) {
    manage(req);
    return this.service.packages(req.user.organizationId, true);
  }
  @Post("manage/packages") async add(
    @Req() req: AuthRequest,
    @Body() dto: PackageDto,
  ) {
    manage(req);
    if (!dto.name.trim()) throw new BadRequestException("请输入套餐名称");
    return this.db.rechargePackage.create({
      data: {
        ...dto,
        name: dto.name.trim(),
        organizationId: req.user.organizationId,
        code: randomUUID(),
      },
    });
  }
  @Put("manage/packages/:id") async edit(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() dto: PackageDto,
  ) {
    manage(req);
    if (!dto.name.trim()) throw new BadRequestException("请输入套餐名称");
    await this.db.rechargePackage.updateMany({
      where: { id, organizationId: req.user.organizationId },
      data: { ...dto, name: dto.name.trim() },
    });
    return { success: true };
  }
  @Delete("manage/packages/:id") async remove(
    @Req() req: AuthRequest,
    @Param("id") id: string,
  ) {
    manage(req);
    await this.db.rechargePackage.deleteMany({
      where: { id, organizationId: req.user.organizationId },
    });
    return { success: true };
  }
  @Post("orders") create(@Req() req: AuthRequest, @Body() dto: OrderDto) {
    recharge(req);
    return this.service.create(req, dto);
  }
  @Get("orders/:id") get(@Req() req: AuthRequest, @Param("id") id: string) {
    recharge(req);
    return this.service.get(id, req.user.id);
  }
  @Post("orders/:id/cancel") cancel(
    @Req() req: AuthRequest,
    @Param("id") id: string,
  ) {
    recharge(req);
    return this.service.cancel(id, req.user.id);
  }
  @Post("orders/:id/dev-confirm") async confirm(
    @Req() req: AuthRequest,
    @Param("id") id: string,
  ) {
    recharge(req);
    if (!this.gateway.isMock()) throw new ForbiddenException("未启用模拟支付");
    const order = await this.service.get(id, req.user.id);
    return this.service.complete(order.orderNo, `mock:${id}`);
  }
  @Get("users/:id/ledger") async userLedger(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Query() q: LedgerQuery,
  ) {
    return this.service.ledger(await this.service.target(req, id), q);
  }
  @Post("users/:id/adjust") adjust(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() dto: AdjustDto,
  ) {
    return this.service.adjust(req, id, dto);
  }
}
@Controller("billing/wechat")
export class PaymentNotifyController {
  constructor(
    private gateway: PaymentGateway,
    private service: BillingService,
  ) {}
  @Post("notify") async notify(
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string | undefined>,
  ) {
    const data = this.gateway.parseNotify(req.rawBody!, headers);
    if (data.trade_state === "SUCCESS")
      await this.service.complete(data.out_trade_no, data.transaction_id, data);
    return { code: "SUCCESS", message: "成功" };
  }
}
