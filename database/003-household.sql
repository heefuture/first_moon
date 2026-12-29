-- Run as the database owner in the isolated PG environment. This is a single
-- transaction, including the revocation of default function privileges.
DO $install$
DECLARE
  marker constant text := 'first-moon:test:household:v1';
  signature constant text := 'public.moon_household_v1(text,text,bigint,jsonb)';
  r text;
BEGIN
  PERFORM pg_advisory_xact_lock(110307, 38);

  IF to_regnamespace('moon_household') IS NULL THEN
    CREATE SCHEMA moon_household;
    COMMENT ON SCHEMA moon_household IS 'first-moon:test:household:v1';
    CREATE TABLE moon_household.accounts (
      principal text PRIMARY KEY CHECK (principal ~ '^[a-f0-9]{64}$'),
      revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
      payload jsonb CHECK (payload IS NULL OR (
        jsonb_typeof(payload) = 'object' AND payload ?& ARRAY['profile','entries']
        AND payload - ARRAY['profile','entries'] = '{}'::jsonb
        AND jsonb_typeof(payload->'profile') = 'object'
        AND jsonb_typeof(payload->'entries') = 'object'
      ))
    );
    COMMENT ON TABLE moon_household.accounts IS 'first-moon:test:household:v1';
  ELSIF obj_description(to_regnamespace('moon_household'),'pg_namespace') IS DISTINCT FROM marker
    OR obj_description(to_regclass('moon_household.accounts'),'pg_class') IS DISTINCT FROM marker
  THEN
    RAISE EXCEPTION 'UNRELATED_HOUSEHOLD_SCHEMA';
  END IF;

  IF to_regprocedure(signature) IS NOT NULL
    AND obj_description(to_regprocedure(signature),'pg_proc') IS DISTINCT FROM marker THEN
    RAISE EXCEPTION 'UNRELATED_HOUSEHOLD_RPC';
  END IF;

  ALTER TABLE moon_household.accounts ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON SCHEMA moon_household FROM PUBLIC;
  REVOKE ALL ON TABLE moon_household.accounts FROM PUBLIC;

  -- Only the trusted service may call this RPC. No dynamic SQL, user-controlled
  -- object names or client-callable table grants are needed.
  CREATE OR REPLACE FUNCTION public.moon_household_v1(
    p_principal text, p_op text, p_revision bigint, p_value jsonb
  ) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
  AS $rpc$
  DECLARE
    v_revision bigint;
    v_payload jsonb;
  BEGIN
    IF p_principal IS NULL OR p_principal !~ '^[a-f0-9]{64}$' OR p_op IS NULL
      OR p_op NOT IN ('read','write','erase') THEN
      RAISE EXCEPTION 'INVALID_HOUSEHOLD_REQUEST';
    END IF;
    IF p_op = 'read' THEN
      SELECT revision, payload INTO v_revision, v_payload
        FROM moon_household.accounts WHERE principal = p_principal;
    ELSE
      IF p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 9007199254740990
        OR (p_op = 'write') IS DISTINCT FROM (p_value IS NOT NULL) THEN
        RAISE EXCEPTION 'INVALID_HOUSEHOLD_WRITE';
      END IF;
      -- Revision zero is never reissued. Erase removes the payload and
      -- advances the revision, even for a device that has not yet synced.
      IF p_revision = 0 THEN
        INSERT INTO moon_household.accounts(principal, revision, payload)
          VALUES (p_principal, 1, p_value)
          ON CONFLICT (principal) DO NOTHING
          RETURNING revision, payload INTO v_revision, v_payload;
      ELSE
        UPDATE moon_household.accounts SET revision = revision + 1, payload = p_value
          WHERE principal = p_principal AND revision = p_revision
          RETURNING revision, payload INTO v_revision, v_payload;
      END IF;
      IF v_revision IS NULL THEN
        RETURN jsonb_build_object('error','CONFLICT');
      END IF;
    END IF;
    RETURN jsonb_build_object('revision',coalesce(v_revision,0),'value',v_payload);
  END;
  $rpc$;
  COMMENT ON FUNCTION public.moon_household_v1(text,text,bigint,jsonb)
    IS 'first-moon:test:household:v1';
  REVOKE ALL ON FUNCTION public.moon_household_v1(text,text,bigint,jsonb) FROM PUBLIC;
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
    EXECUTE format('REVOKE ALL ON SCHEMA moon_household FROM %I',r);
    EXECUTE format('REVOKE ALL ON TABLE moon_household.accounts FROM %I',r);
    EXECUTE format('REVOKE ALL ON FUNCTION public.moon_household_v1(text,text,bigint,jsonb) FROM %I',r);
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.moon_household_v1(text,text,bigint,jsonb) TO service_role;
  END IF;
END;
$install$;
