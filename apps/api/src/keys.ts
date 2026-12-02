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
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Type } from "class-transformer";
import { IsInt, Min, Max } from "class-validator";
import { Database } from "./database.js";
import { SessionGuard, type AuthRequest } from "./auth.js";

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
  // 钱包数据保留供以后恢复计费使用，当前生成流程不检查、不扣减余额。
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
      await tx.keyWallet.createMany({
        data: [{ userId }],
        skipDuplicates: true,
      });
      await tx.$queryRaw`SELECT "userId" FROM "KeyWallet" WHERE "userId"=${userId} FOR UPDATE`;
      // 兼容关闭计费前已预留的任务：归还预留金额，实际消耗只记记录。
      const release = record.status === "reserved" ? record.estimated : 0;
      const wallet = await tx.keyWallet.update({
        where: { userId },
        data: {
          balance: { increment: release },
          reserved: { decrement: release },
        },
      });
      if (release)
        await tx.keyLedger.create({
          data: {
            userId,
            kind: "RELEASE",
            amount: release,
            balanceAfter: wallet.balance,
            reservedAfter: wallet.reserved,
            reference: `release:${id}`,
            description: `解除预留：${record.description}`,
          },
        });
      await tx.keyReservation.update({
        where: { id },
        data: { status: "settled", actual, settledAt: new Date() },
      });
      // USAGE 与历史实际扣款 CONSUME 区分，避免以后启用计费时混淆。
      await tx.keyLedger.create({
        data: {
          userId,
          kind: "USAGE",
          amount: -actual,
          balanceAfter: wallet.balance,
          reservedAfter: wallet.reserved,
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
}
// 当前只保留本人消耗记录查询；充值、套餐、调整和支付回调均不注册。
@Controller("billing")
@UseGuards(SessionGuard)
export class KeysHistoryController {
  constructor(private db: Database) {}
  @Get("ledger") async ledger(
    @Req() req: AuthRequest,
    @Query() query: UsageQuery,
  ) {
    const where = { userId: req.user.id, kind: { in: ["USAGE", "CONSUME"] } };
    const [items, total] = await this.db.$transaction([
      this.db.keyLedger.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.keyLedger.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }
}
