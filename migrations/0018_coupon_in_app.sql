-- In-app vouchers (Shopee / TikTok / Lazada wallet vouchers): they have no copyable code. Additive only.
-- A row with code = '' and a platform is an in-app voucher. `description` is its title.
ALTER TABLE coupons ADD COLUMN platform TEXT;
ALTER TABLE coupons ADD COLUMN discount TEXT;
ALTER TABLE coupons ADD COLUMN min_spend INTEGER;
