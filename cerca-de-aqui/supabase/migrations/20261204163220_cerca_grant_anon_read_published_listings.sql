-- Allow the public directory to read only rows permitted by the existing anon RLS policy.
-- RLS remains enabled; this grant does not expose private, pending, or owner-only rows.
GRANT SELECT ON TABLE public.cerca_listings TO anon;
