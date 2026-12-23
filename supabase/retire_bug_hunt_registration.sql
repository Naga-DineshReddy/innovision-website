-- ============================================================
-- INNOVISION — Non-Destructive Retirement of BUG HUNT Registration
-- Run this in your Supabase Dashboard -> SQL Editor
--
-- Safety guarantees:
--   - Does NOT delete or alter historical BUG HUNT event details,
--     banners, gallery images, registrations, or participant records.
--   - Does NOT drop shared tables, triggers, functions, or RLS policies.
--   - Preserves registration and INV-YYYY-XXXXX ID generation for all
--     other active INNOVISION events.
-- ============================================================

-- 1. Ensure BUG HUNT remains marked completed with registration disabled
UPDATE public.events
SET status = 'completed',
    registration_enabled = false,
    updated_at = now()
WHERE id = '3e886f07-b451-4e99-a073-1dca31eb3a28'::uuid
   OR slug ILIKE 'bug-hunt%'
   OR title ILIKE '%bug hunt%';

-- 2. Harden create_registration RPC to block BUG HUNT, completed,
--    cancelled, and past-dated events even on direct RPC calls.
CREATE OR REPLACE FUNCTION public.create_registration(
  p_event_id uuid,
  p_team_name text,
  p_members jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_event record;
  v_reg_id uuid;
  v_reg_display_id text;
  v_member jsonb;
  v_member_idx integer := 0;
  v_team_size integer;
  v_email text;
  v_roll text;
BEGIN
  -- Validate event exists
  SELECT * INTO v_event FROM public.events WHERE id = p_event_id;

  IF v_event IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Event not found.');
  END IF;

  -- Explicitly block the retired BUG HUNT competition
  IF v_event.id = '3e886f07-b451-4e99-a073-1dca31eb3a28'::uuid
     OR v_event.slug ILIKE 'bug-hunt%'
     OR v_event.title ILIKE '%bug hunt%' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Registration for BUG HUNT has been permanently retired.');
  END IF;

  -- Block completed, cancelled, or past-dated events
  IF v_event.status IN ('completed', 'cancelled') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Registration is closed because this event has concluded or been cancelled.');
  END IF;

  IF v_event.event_date < CURRENT_DATE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Registration is closed because the event date has already passed.');
  END IF;

  IF NOT v_event.registration_enabled THEN
    RETURN jsonb_build_object('success', false, 'error', 'Registration is closed for this event.');
  END IF;

  IF v_event.registration_deadline IS NOT NULL AND v_event.registration_deadline < CURRENT_DATE THEN
    RETURN jsonb_build_object('success', false, 'error', 'Registration deadline has passed.');
  END IF;

  -- Validate team size
  v_team_size := jsonb_array_length(p_members);

  IF v_team_size < v_event.team_size_min OR v_team_size > v_event.team_size_max THEN
    RETURN jsonb_build_object('success', false, 'error',
      format('Team size must be between %s and %s.', v_event.team_size_min, v_event.team_size_max));
  END IF;

  -- Check for duplicate registrations (strictly scoped to p_event_id, normalized email / roll number)
  FOR v_member IN SELECT * FROM jsonb_array_elements(p_members) LOOP
    v_email := LOWER(NULLIF(TRIM(COALESCE(v_member->>'email', '')), ''));
    v_roll  := LOWER(NULLIF(TRIM(COALESCE(v_member->>'roll_number', '')), ''));

    IF v_email IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.registration_members rm
      JOIN public.registrations r ON r.id = rm.registration_id
      WHERE r.event_id = p_event_id
        AND r.status != 'cancelled'
        AND LOWER(NULLIF(TRIM(rm.email), '')) = v_email
    ) THEN
      RETURN jsonb_build_object('success', false, 'error',
        format('Member "%s" is already registered for this event with this email.', TRIM(COALESCE(v_member->>'full_name', ''))));
    END IF;

    IF v_roll IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.registration_members rm
      JOIN public.registrations r ON r.id = rm.registration_id
      WHERE r.event_id = p_event_id
        AND r.status != 'cancelled'
        AND LOWER(NULLIF(TRIM(rm.roll_number), '')) = v_roll
    ) THEN
      RETURN jsonb_build_object('success', false, 'error',
        format('Member "%s" is already registered for this event with this roll number.', TRIM(COALESCE(v_member->>'full_name', ''))));
    END IF;
  END LOOP;

  -- Create registration (tr_generate_registration_id generates INV-YYYY-XXXXX for active events)
  INSERT INTO public.registrations (event_id, team_name, team_size, status)
  VALUES (p_event_id, TRIM(COALESCE(p_team_name, '')), v_team_size, 'pending')
  RETURNING id, registration_id INTO v_reg_id, v_reg_display_id;

  -- Create members
  FOR v_member IN SELECT * FROM jsonb_array_elements(p_members) LOOP
    v_member_idx := v_member_idx + 1;
    INSERT INTO public.registration_members (
      registration_id, full_name, roll_number, email, phone, department, year, member_number
    ) VALUES (
      v_reg_id,
      TRIM(COALESCE(v_member->>'full_name', '')),
      UPPER(TRIM(COALESCE(v_member->>'roll_number', ''))),
      LOWER(TRIM(COALESCE(v_member->>'email', ''))),
      regexp_replace(TRIM(COALESCE(v_member->>'phone', '')), '[\s()-]+', '', 'g'),
      TRIM(COALESCE(v_member->>'department', '')),
      TRIM(COALESCE(v_member->>'year', '')),
      v_member_idx
    );
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'registration_id', v_reg_display_id,
    'id', v_reg_id
  );
END;
$$;
