ALTER TABLE "DeliverySlot"
ADD COLUMN "demoOnly" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "DeliverySlot_demoOnly_areaCode_startsAt_idx"
ON "DeliverySlot"("demoOnly", "areaCode", "startsAt");
