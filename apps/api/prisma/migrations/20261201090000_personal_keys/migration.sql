-- AlterTable
ALTER TABLE "Asset" ADD COLUMN     "creatorId" TEXT;

-- AlterTable
ALTER TABLE "Template" ADD COLUMN     "estimatedKeys" INTEGER,
ADD COLUMN     "templateFeeKeys" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Work" ADD COLUMN     "creatorId" TEXT;

-- CreateTable
CREATE TABLE "KeyWallet" (
    "userId" TEXT NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KeyWallet_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "KeyLedger" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "reservedAfter" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeyLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KeyReservation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "estimated" INTEGER NOT NULL,
    "actual" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'reserved',
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "KeyReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RechargePackage" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keys" INTEGER NOT NULL,
    "amountFen" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RechargePackage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RechargeOrder" (
    "id" TEXT NOT NULL,
    "orderNo" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "packageId" TEXT NOT NULL,
    "packageName" TEXT NOT NULL,
    "keys" INTEGER NOT NULL,
    "amountFen" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "qrUrl" TEXT,
    "tradeNo" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RechargeOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KeyLedger_reference_key" ON "KeyLedger"("reference");

-- CreateIndex
CREATE INDEX "KeyLedger_userId_createdAt_idx" ON "KeyLedger"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "KeyReservation_userId_status_idx" ON "KeyReservation"("userId", "status");

-- CreateIndex
CREATE INDEX "RechargePackage_organizationId_active_sortOrder_idx" ON "RechargePackage"("organizationId", "active", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "RechargePackage_organizationId_code_key" ON "RechargePackage"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "RechargeOrder_orderNo_key" ON "RechargeOrder"("orderNo");

-- CreateIndex
CREATE UNIQUE INDEX "RechargeOrder_tradeNo_key" ON "RechargeOrder"("tradeNo");

-- CreateIndex
CREATE INDEX "RechargeOrder_userId_createdAt_idx" ON "RechargeOrder"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "RechargeOrder_userId_requestId_key" ON "RechargeOrder"("userId", "requestId");

-- AddForeignKey
ALTER TABLE "KeyWallet" ADD CONSTRAINT "KeyWallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KeyLedger" ADD CONSTRAINT "KeyLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KeyReservation" ADD CONSTRAINT "KeyReservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RechargeOrder" ADD CONSTRAINT "RechargeOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 历史作品优先通过创作任务恢复创建人。
UPDATE "Work" w SET "creatorId"=d."creatorId" FROM "VideoCreationDraft" d WHERE w."creationId"=d.id;
UPDATE "Asset" a SET "creatorId"=m."creatorId" FROM "MaterialFile" f JOIN "Material" m ON m.id=f."materialId" WHERE a.id=f."assetId" AND a."creatorId" IS NULL;
UPDATE "Asset" a SET "creatorId"=w."creatorId" FROM "Work" w WHERE a.id=w."assetId" AND a."creatorId" IS NULL;
UPDATE "Asset" a SET "creatorId"=m."creatorId" FROM "Material" m WHERE a.id IN (m."productViewAssetId",m."personViewAssetId",m."voiceAssetId") AND a."creatorId" IS NULL;
-- 对没有创作任务关联的历史作品，使用已有审计记录恢复归属。
UPDATE "Work" w SET "creatorId"=a."actorId" FROM "AuditLog" a WHERE a."entityId"=w.id AND a.action='work.create' AND a."organizationId"=w."organizationId" AND w."creatorId" IS NULL;
UPDATE "Asset" f SET "creatorId"=a."actorId" FROM "AuditLog" a WHERE a."entityId"=f."objectKey" AND a.action='asset.upload' AND a."organizationId"=f."organizationId" AND f."creatorId" IS NULL;
UPDATE "Asset" a SET "creatorId"=w."creatorId" FROM "Work" w WHERE a.id=w."assetId" AND a."creatorId" IS NULL;
ALTER TABLE "KeyWallet" ADD CONSTRAINT "KeyWallet_reserved_check" CHECK (reserved >= 0);
ALTER TABLE "KeyReservation" ADD CONSTRAINT "KeyReservation_amount_check" CHECK (estimated >= 0 AND (actual IS NULL OR actual >= 0));
ALTER TABLE "RechargePackage" ADD CONSTRAINT "RechargePackage_amount_check" CHECK (keys > 0 AND "amountFen" > 0);
ALTER TABLE "RechargeOrder" ADD CONSTRAINT "RechargeOrder_amount_check" CHECK (keys > 0 AND "amountFen" > 0);
CREATE INDEX "Asset_organizationId_creatorId_idx" ON "Asset"("organizationId","creatorId");
CREATE INDEX "Work_organizationId_creatorId_idx" ON "Work"("organizationId","creatorId");
CREATE INDEX "Material_organizationId_creatorId_idx" ON "Material"("organizationId","creatorId");
CREATE INDEX "VideoCreationDraft_organizationId_creatorId_idx" ON "VideoCreationDraft"("organizationId","creatorId");
