-- Foster homes (hogares de tránsito): opt-in on profiles, discoverable by shelters
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_foster BOOLEAN DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS foster_duration TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS foster_max_cats INTEGER DEFAULT 1;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS foster_notes TEXT;

CREATE OR REPLACE FUNCTION public.is_shelter_user()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'centro'
  );
$$;

DROP POLICY IF EXISTS "Shelters can view foster profiles" ON public.profiles;
CREATE POLICY "Shelters can view foster profiles" ON public.profiles
  FOR SELECT USING (is_foster = true AND public.is_shelter_user());
