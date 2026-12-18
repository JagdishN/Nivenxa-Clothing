-- @@ items
select to_jsonb(i) - 'id' - 'batch_id' - 'apartment_id' - 'created_at' j from public.biz_opening_items i
-- @@ batch
select to_jsonb(b) j from public.biz_opening_batches b
