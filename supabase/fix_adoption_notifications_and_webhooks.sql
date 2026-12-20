-- ============================================================================
-- Fix: Adoption Notifications triggers + Webhook Idempotency Table
-- Safe to run in Supabase SQL Editor on existing databases
-- ============================================================================

-- 1. Persistent table for PayPal webhook event idempotency
CREATE TABLE IF NOT EXISTS public.processed_webhook_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.processed_webhook_events ENABLE ROW LEVEL SECURITY;

-- 2. Trigger: Notify shelter when an adoption request is submitted
CREATE OR REPLACE FUNCTION public.notify_shelter_on_adoption_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat_name TEXT;
  v_adopter_name TEXT;
BEGIN
  SELECT name INTO v_cat_name FROM public.cats WHERE id = NEW.cat_id;
  SELECT display_name INTO v_adopter_name FROM public.profiles WHERE id = NEW.user_id;

  INSERT INTO public.notifications (user_id, type, cat_id, message)
  VALUES (
    NEW.shelter_id,
    'adoption_request',
    NEW.cat_id,
    COALESCE(v_adopter_name, 'Alguien') || ' ha solicitado adoptar a ' || COALESCE(v_cat_name, 'un gato')
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_adoption_request_created ON public.adoption_requests;
CREATE TRIGGER on_adoption_request_created
  AFTER INSERT ON public.adoption_requests
  FOR EACH ROW EXECUTE FUNCTION public.notify_shelter_on_adoption_request();

-- 3. Trigger: Notify adopter when adoption request status changes (approved/rejected)
CREATE OR REPLACE FUNCTION public.notify_adopter_on_adoption_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat_name TEXT;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('approved', 'rejected') THEN
    SELECT name INTO v_cat_name FROM public.cats WHERE id = NEW.cat_id;
    INSERT INTO public.notifications (user_id, type, cat_id, message)
    VALUES (
      NEW.user_id,
      'adoption_status',
      NEW.cat_id,
      CASE
        WHEN NEW.status = 'approved' THEN '¡Tu solicitud para adoptar a ' || COALESCE(v_cat_name, 'el gato') || ' ha sido aprobada!'
        ELSE 'Tu solicitud para adoptar a ' || COALESCE(v_cat_name, 'el gato') || ' ha sido rechazada.'
      END
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_adoption_status_changed ON public.adoption_requests;
CREATE TRIGGER on_adoption_status_changed
  AFTER UPDATE OF status ON public.adoption_requests
  FOR EACH ROW EXECUTE FUNCTION public.notify_adopter_on_adoption_status();
