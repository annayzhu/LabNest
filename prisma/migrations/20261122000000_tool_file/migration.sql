-- CreateTable
CREATE TABLE "ToolFile" (
    "id" TEXT NOT NULL,
    "toolId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "attachmentId" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "size" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ToolFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ToolFile_toolId_updatedAt_idx" ON "ToolFile"("toolId", "updatedAt");
