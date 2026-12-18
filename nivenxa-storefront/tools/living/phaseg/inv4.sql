-- @@ money_entries
select kind, amount, status, policy_mode, description, (txn_id is not null) posted from public.biz_money_entries where apartment_id='a0000000-0000-0000-0000-00000000000a' order by recorded_at
-- @@ requests
select operation, amount, status, policy_mode, requested_at::text from public.biz_financial_requests where apartment_id='a0000000-0000-0000-0000-00000000000a' order by requested_at
