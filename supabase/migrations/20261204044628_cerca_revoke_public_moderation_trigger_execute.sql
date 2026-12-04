-- Trigger-only audit function: do not expose direct RPC execution.
REVOKE ALL ON FUNCTION public.cerca_record_moderation_history() FROM PUBLIC, anon, authenticated;
