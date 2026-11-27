-- Link a discount code or in-app voucher to a Chances item (a deal it is for). Additive only: one nullable column and an index.
-- Numbered 0040 on purpose: PRs 54 and 56 both use 0017, 58 to 64 use 0018+, so 0040 cannot collide with any of them.
-- No foreign key: if the Chances row is ever removed the link simply stops resolving and the code stays in the wallet.
ALTER TABLE coupons ADD COLUMN opportunity_id TEXT;
CREATE INDEX coupons_opportunity ON coupons(user_email, opportunity_id);
