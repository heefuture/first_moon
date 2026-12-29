'use strict'

// The CloudBase test table is a read model. Drafts, audit records and image
// files are never part of it. This module only writes SQL text, never a DB.
const assert=require('node:assert/strict')
const {dispatch}=require('../cloudfunctions/moonCatalog/dispatch')

function publicSnapshot(snapshot){
  const head=dispatch({op:'head',clientSchema:3},snapshot,'database')
  assert(!head.error,'Invalid release')
  const {channel,state,releaseId,generation,blockRevision,blocked}=head
  assert(releaseId==='menu-r'+generation&&blockRevision===blocked.length,'Invalid release sequence')
  const items=state==='paused'?[]:snapshot.items.filter(item=>!blocked.includes(item.id))
  return {channel,state,releaseId,generation,blockRevision,blocked,items}
}

function catalogSql(snapshot){
  // The JSON is an inert dollar-quoted literal. Escape every dollar in its
  // contents, including any embedded SQL block delimiters and placeholders.
  const payload=JSON.stringify(publicSnapshot(snapshot)).replaceAll('$','\\u0024')
  return `-- First Moon / moon-test only. Upload the corresponding images first.
-- Run this entire statement once as table owner in the test SQL editor.
DO $moon_release$
DECLARE
  incoming constant jsonb := $moon_json$${payload}$moon_json$::jsonb;
  previous jsonb;
BEGIN
  IF to_regclass('public.moon_catalog_test_v3') IS NULL THEN
    CREATE TABLE public.moon_catalog_test_v3 (
      id text PRIMARY KEY CHECK (id = 'active'),
      snapshot jsonb NOT NULL CHECK ((
        snapshot->>'channel' = 'moon-test'
        AND snapshot->>'releaseId' = 'menu-r' || (snapshot->>'generation')
        AND (snapshot->>'generation')::bigint > 0
        AND jsonb_array_length(snapshot->'blocked') = (snapshot->>'blockRevision')::bigint
        AND snapshot->>'state' = CASE WHEN jsonb_array_length(snapshot->'items') = 0
                                      THEN 'paused' ELSE 'active' END
      ) IS TRUE)
    );
    COMMENT ON TABLE public.moon_catalog_test_v3 IS 'first-moon:test:catalog:v3';
  ELSIF obj_description(to_regclass('public.moon_catalog_test_v3'),'pg_class')
        IS DISTINCT FROM 'first-moon:test:catalog:v3' THEN
    RAISE EXCEPTION 'UNRELATED_CATALOG_TABLE';
  END IF;

  -- Serialise the check and write, even on a fresh table with no active row.
  LOCK TABLE public.moon_catalog_test_v3 IN ACCESS EXCLUSIVE MODE;
  SELECT snapshot INTO previous FROM public.moon_catalog_test_v3 WHERE id = 'active';
  IF (previous->>'generation')::bigint > (incoming->>'generation')::bigint THEN
    RAISE EXCEPTION 'STALE_GENERATION';
  ELSIF previous->>'generation' = incoming->>'generation' AND previous <> incoming THEN
    RAISE EXCEPTION 'GENERATION_CONFLICT';
  ELSIF NOT ((incoming->'blocked') @> (previous->'blocked'))
        OR (previous->>'blockRevision')::bigint > (incoming->>'blockRevision')::bigint THEN
    RAISE EXCEPTION 'BLOCK_REGRESSION';
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(incoming->'items') AS m
             WHERE (incoming->'blocked') ? (m->>'id')) THEN
    RAISE EXCEPTION 'BLOCKED_RECIPE';
  END IF;

  ALTER TABLE public.moon_catalog_test_v3 ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.moon_catalog_test_v3 FROM PUBLIC;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON TABLE public.moon_catalog_test_v3 FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE public.moon_catalog_test_v3 FROM authenticated;
  END IF;
  -- CloudBase service_role has BYPASSRLS. No client policies or grants.
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN
    REVOKE ALL ON TABLE public.moon_catalog_test_v3 FROM service_role;
    GRANT SELECT ON TABLE public.moon_catalog_test_v3 TO service_role;
  END IF;

  IF previous IS DISTINCT FROM incoming THEN
    INSERT INTO public.moon_catalog_test_v3 (id,snapshot) VALUES ('active',incoming)
    ON CONFLICT (id) DO UPDATE SET snapshot=EXCLUDED.snapshot;
  END IF;
END;
$moon_release$;
`
}

module.exports={publicSnapshot,catalogSql}
