CREATE TABLE "industries" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "name" TEXT NOT NULL,
    "normalized_name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "industries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "industries_normalized_name_uq" ON "industries"("normalized_name");
CREATE INDEX "industries_name_trgm_idx" ON "industries" USING GIN ("name" gin_trgm_ops);

CREATE TABLE "company_industries" (
    "company_id" UUID NOT NULL,
    "industry_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_industries_pkey" PRIMARY KEY ("company_id", "industry_id")
);

CREATE UNIQUE INDEX "company_industries_company_ordinal_uq" ON "company_industries"("company_id", "ordinal");
CREATE INDEX "company_industries_industry_id_idx" ON "company_industries"("industry_id");

ALTER TABLE "company_industries"
  ADD CONSTRAINT "company_industries_company_id_fk"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  ADD CONSTRAINT "company_industries_industry_id_fk"
    FOREIGN KEY ("industry_id") REFERENCES "industries"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
