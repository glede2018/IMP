import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Query,
  Req,
  UseGuards,
  Logger,
  ForbiddenException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Type } from "class-transformer";
import {
  IsInt,
  Min,
  Max,
  IsOptional,
  IsString,
  Length,
  IsISO8601,
} from "class-validator";
import { Database } from "./database.js";
import { SessionGuard, type AuthRequest } from "./auth.js";
import { hasPermission, permissionsFor } from "./permissions.js";

export function keysAmount(value: unknown, label = "Keys") {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 1000000000
  )
    throw new BadRequestException(`${label}记录无效`);
  return value;
}

@Injectable()
export class KeysService {
  constructor(private db: Database) {}
  // 历史个人钱包仅兼容旧数据；当前余额和扣费由 CreatKey 绑定账户统一管理。
  async wallet(userId: string) {
    await this.db.keyWallet.createMany({
      data: [{ userId }],
      skipDuplicates: true,
    });
    return this.db.keyWallet.findUniqueOrThrow({ where: { userId } });
  }
  async track(
    tx: Prisma.TransactionClient,
    userId: string,
    id: string,
    description: string,
  ) {
    await tx.keyReservation.createMany({
      data: [{ id, userId, estimated: 0, status: "tracking", description }],
      skipDuplicates: true,
    });
    const record = await tx.keyReservation.findUniqueOrThrow({ where: { id } });
    if (record.userId !== userId)
      throw new ConflictException("消耗记录用户不匹配");
    return record;
  }
  async settleReported(id: string, actual: unknown) {
    try {
      keysAmount(actual, "实际消耗");
    } catch {
      // 供应商未提供用量时保留待补记录，不阻塞作品或素材归档。
      new Logger("KeysUsage").warn(
        JSON.stringify({ event: "keys.usage.pending", taskId: id }),
      );
      return;
    }
    return this.settle(id, actual as number);
  }
  async settle(id: string, actual: number) {
    keysAmount(actual, "实际消耗");
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "KeyReservation" WHERE id=${id} FOR UPDATE`;
      const record = await tx.keyReservation.findUnique({ where: { id } });
      if (!record || !["tracking", "reserved"].includes(record.status)) return;
      const userId = record.userId;
      let balanceAfter = 0,
        reservedAfter = 0;
      // 仅兼容旧任务的个人预留退款，新任务不创建或更新个人钱包。
      if (record.status === "reserved") {
        await tx.$queryRaw`SELECT "userId" FROM "KeyWallet" WHERE "userId"=${userId} FOR UPDATE`;
        const wallet = await tx.keyWallet.update({
          where: { userId },
          data: {
            balance: { increment: record.estimated },
            reserved: { decrement: record.estimated },
          },
        });
        balanceAfter = wallet.balance;
        reservedAfter = wallet.reserved;
        if (record.estimated)
          await tx.keyLedger.create({
            data: {
              userId,
              kind: "RELEASE",
              amount: record.estimated,
              balanceAfter,
              reservedAfter,
              reference: `release:${id}`,
              description: `解除预留：${record.description}`,
            },
          });
      }
      await tx.keyReservation.update({
        where: { id },
        data: { status: "settled", actual, settledAt: new Date() },
      });
      // 实际扣费已经由 CreatKey 完成，IMP 仅记录用户归属和实际用量。
      await tx.keyLedger.create({
        data: {
          userId,
          kind: "USAGE",
          amount: -actual,
          balanceAfter,
          reservedAfter,
          reference: `usage:${id}`,
          description: record.description,
        },
      });
    });
  }
}
class UsageQuery {
  @Type(() => Number) @IsInt() @Min(1) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 10;
  @IsOptional() @IsString() @Length(1, 100) userId?: string;
  @IsOptional() @IsString() @Length(0, 120) q?: string;
  @IsOptional() @IsISO8601() start?: string;
  @IsOptional() @IsISO8601() end?: string;
}
// 消费按 IMP 发起用户记账，记录查看权限与充值权限独立。
@Controller("billing")
@UseGuards(SessionGuard)
export class KeysHistoryController {
  constructor(private db: Database) {}
  @Get("ledger") async ledger(
    @Req() req: AuthRequest,
    @Query() query: UsageQuery,
  ) {
    if (!hasPermission(permissionsFor(req.user), "recharge/records"))
      throw new ForbiddenException("没有消费记录查看权限");
    if (query.start && query.end && new Date(query.start) > new Date(query.end))
      throw new BadRequestException("开始时间不能晚于结束时间");
    const keyword = query.q?.trim();
    const where: Prisma.KeyLedgerWhereInput = {
      user: { organizationId: req.user.organizationId },
      ...(query.userId ? { userId: query.userId } : {}),
      kind: { in: ["USAGE", "CONSUME"] },
      ...(keyword
        ? {
            OR: [
              { description: { contains: keyword, mode: "insensitive" } },
              { user: { name: { contains: keyword, mode: "insensitive" } } },
              {
                user: { username: { contains: keyword, mode: "insensitive" } },
              },
            ],
          }
        : {}),
      ...(query.start || query.end
        ? {
            createdAt: {
              ...(query.start ? { gte: new Date(query.start) } : {}),
              ...(query.end ? { lte: new Date(query.end) } : {}),
            },
          }
        : {}),
    };
    const [items, total] = await this.db.$transaction([
      this.db.keyLedger.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { user: { select: { id: true, name: true, username: true } } },
      }),
      this.db.keyLedger.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }
}
