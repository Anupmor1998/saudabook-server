-- AlterTable
ALTER TABLE "Customer" ADD COLUMN "isDirectoryOnly" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Manufacturer" ADD COLUMN "isDirectoryOnly" BOOLEAN NOT NULL DEFAULT false;
