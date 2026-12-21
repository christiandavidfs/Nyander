-- Cat sightings for Happn-style Crossed Paths (safe on existing DBs)
CREATE TABLE IF NOT EXISTS public.cat_sightings (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  cat_id UUID NOT NULL REFERENCES public.cats(id) ON DELETE CASCADE,
  distance_m INTEGER NOT NULL,
  latitude DECIMAL(10, 8),
  longitude DECIMAL(11, 8),
  seen_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.cat_sightings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own sightings" ON public.cat_sightings;
CREATE POLICY "Users can view own sightings" ON public.cat_sightings
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own sightings" ON public.cat_sightings;
CREATE POLICY "Users can insert own sightings" ON public.cat_sightings
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own sightings" ON public.cat_sightings;
CREATE POLICY "Users can delete own sightings" ON public.cat_sightings
  FOR DELETE USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_sightings_user_seen ON public.cat_sightings(user_id, seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_sightings_cat ON public.cat_sightings(cat_id);
