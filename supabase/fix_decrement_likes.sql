-- Decrement cat like counter (used when undoing a like)
CREATE OR REPLACE FUNCTION decrement_cat_likes(cat_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE cats SET likes = GREATEST(likes - 1, 0) WHERE id = cat_id;
END;
$$;
