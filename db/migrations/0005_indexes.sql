-- Indexes for the access paths the functions actually use (checked with EXPLAIN in db/test/30_explain.sql).
create index save_cycle_idx         on public.save (cycle_id);                                   -- notify_savers, plan_reminders
create index evidence_cycle_idx     on public.cycle_evidence (cycle_id);                         -- publish_cycle, snapshot
create index report_cycle_idx       on public.report (cycle_id, status);                         -- submit_report duplicate/threshold
create index click_burst_idx        on public.click (cycle_id, ip_hash, at desc);                -- go_resolve burst filter
create index click_at_idx           on public.click (at);                                        -- retention_purge
create index outbox_sent_idx        on public.outbox (channel, sent_at) where status = 'sent';    -- dispatcher daily quota count
create index outbox_member_idx      on public.outbox (member_id) where member_id is not null;    -- delete_me
create index subscriber_active_idx  on public.subscriber (status) where status = 'active';       -- weekly digest fan-out
create index pubver_pending_idx     on public.publication_version (cycle_id) where build_status in ('pending','building');
create index placement_cycle_idx    on public.placement (cycle_id);
create index placement_campaign_idx on public.placement (campaign_id);
