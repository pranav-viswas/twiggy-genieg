-- Add the complete M2 order lifecycle while retaining CONFIRMED for legacy rows.
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'PLACED';
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'ACCEPTED';

ALTER TABLE "Order" ALTER COLUMN "status" SET DEFAULT 'PLACED';
