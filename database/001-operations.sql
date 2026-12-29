-- Local operations only. Do not expose this schema through the mini program.
CREATE SCHEMA moon_ops;
REVOKE ALL ON SCHEMA moon_ops FROM PUBLIC;

CREATE TABLE moon_ops.schema_version (
  version integer PRIMARY KEY,
  installed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO moon_ops.schema_version(version) VALUES (1);

CREATE TABLE moon_ops.workspaces (
  space text PRIMARY KEY CHECK (space IN ('work','lab')),
  origin text NOT NULL CHECK (origin IN ('sqlite','seed')),
  imported_at timestamptz NOT NULL DEFAULT now(),
  initial_count integer NOT NULL CHECK (initial_count > 0),
  initial_generation integer NOT NULL CHECK (initial_generation > 0)
);

-- The review trail and ingredient measurements form a single versioned record.
-- Keep identifiers, filter keys and edit revisions directly queryable in SQL.
CREATE TABLE moon_ops.recipes (
  space text NOT NULL REFERENCES moon_ops.workspaces(space),
  id text NOT NULL,
  rev integer NOT NULL CHECK (rev > 0),
  body jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object'
    AND body ?& ARRAY['recipeId','recipeVersion','title','course','status','events','history','ingredients']
    AND body->>'recipeId' = id AND body->'publishable' = 'false'::jsonb),
  title text GENERATED ALWAYS AS (body->>'title') STORED NOT NULL,
  course text GENERATED ALWAYS AS (body->>'course') STORED NOT NULL,
  phase text GENERATED ALWAYS AS (body->>'status') STORED NOT NULL,
  recipe_version integer GENERATED ALWAYS AS ((body->>'recipeVersion')::integer) STORED NOT NULL,
  changed_at timestamptz,
  sequence_id bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (space,id),
  CHECK (phase IN ('草稿','待复核','已审') AND recipe_version > 0)
);
CREATE INDEX recipes_changed ON moon_ops.recipes(space,changed_at DESC NULLS LAST,sequence_id DESC);
CREATE INDEX recipes_filter ON moon_ops.recipes(space,phase,course);

-- Preserve JSON key order so pre-migration release checksums stay valid.
CREATE TABLE moon_ops.releases (
  space text NOT NULL REFERENCES moon_ops.workspaces(space),
  generation integer NOT NULL CHECK (generation > 0),
  entry json NOT NULL,
  operation text GENERATED ALWAYS AS (entry->>'action') STORED NOT NULL,
  release_id text GENERATED ALWAYS AS (entry->'snapshot'->>'releaseId') STORED NOT NULL,
  PRIMARY KEY (space,generation),
  UNIQUE (space,release_id),
  CHECK ((entry->'snapshot'->>'generation')::integer = generation),
  CHECK (release_id = 'menu-r' || generation::text)
);
CREATE FUNCTION moon_ops.reject_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_RELEASE';
END;
$$;
CREATE TRIGGER releases_append_only BEFORE UPDATE OR DELETE ON moon_ops.releases
  FOR EACH ROW EXECUTE FUNCTION moon_ops.reject_rewrite();
