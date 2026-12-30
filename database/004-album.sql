-- Local rehearsal only. Private, normalized JPEGs live next to the owner-bound
-- records so a failed upload cannot leave a public file or an orphan object.
DO $install$
DECLARE
  marker constant text := 'first-moon:local:album:v1';
  r text;
BEGIN
  PERFORM pg_advisory_xact_lock(110307, 40);
  IF to_regnamespace('moon_album') IS NULL THEN
    CREATE SCHEMA moon_album;
    COMMENT ON SCHEMA moon_album IS 'first-moon:local:album:v1';
    CREATE TABLE moon_album.accounts (
      principal text PRIMARY KEY CHECK (principal ~ '^[a-f0-9]{64}$'),
      consent_at bigint NOT NULL,
      revoked_at bigint,
      notice_version integer NOT NULL CHECK (notice_version > 0)
    );
    COMMENT ON TABLE moon_album.accounts IS 'first-moon:local:album:v1';
    CREATE TABLE moon_album.media (
      principal text NOT NULL REFERENCES moon_album.accounts(principal),
      id text COLLATE "C" NOT NULL CHECK (id ~ '^[a-f0-9]{32}$'),
      status text NOT NULL CHECK (status IN ('prepared','pending','approved','rejected','deleting')),
      expires_at bigint NOT NULL,
      created_at bigint,
      day date,
      task text CHECK (task ~ '^[a-f0-9]{32}$'),
      review_at bigint,
      photo bytea CHECK (octet_length(photo) BETWEEN 1 AND 4194304),
      thumb bytea CHECK (octet_length(thumb) BETWEEN 1 AND 262144),
      PRIMARY KEY (principal,id),
      CHECK ((created_at IS NULL) = (day IS NULL)),
      CHECK (status='deleting' OR (status='prepared')=(created_at IS NULL)),
      CHECK ((photo IS NULL) = (thumb IS NULL)),
      CHECK (status='deleting' OR (status IN ('approved','pending'))=(photo IS NOT NULL)),
      CHECK ((status='pending') = (task IS NOT NULL)),
      CHECK ((status='pending') = (review_at IS NOT NULL))
    );
    COMMENT ON TABLE moon_album.media IS 'first-moon:local:album:v1';
    CREATE INDEX media_recency ON moon_album.media(principal,created_at DESC,id DESC);
    CREATE INDEX media_expiry ON moon_album.media(expires_at) WHERE status='prepared';
    CREATE INDEX media_due ON moon_album.media(review_at) WHERE status='pending';
    CREATE UNIQUE INDEX media_task ON moon_album.media(task) WHERE task IS NOT NULL;
  ELSIF obj_description(to_regnamespace('moon_album'),'pg_namespace') IS DISTINCT FROM marker
    OR obj_description(to_regclass('moon_album.accounts'),'pg_class') IS DISTINCT FROM marker
    OR obj_description(to_regclass('moon_album.media'),'pg_class') IS DISTINCT FROM marker
  THEN
    RAISE EXCEPTION 'UNRELATED_ALBUM_SCHEMA';
  END IF;
  ALTER TABLE moon_album.accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE moon_album.media ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON SCHEMA moon_album FROM PUBLIC;
  REVOKE ALL ON TABLE moon_album.accounts, moon_album.media FROM PUBLIC;
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role') LOOP
    EXECUTE format('REVOKE ALL ON SCHEMA moon_album FROM %I',r);
    EXECUTE format('REVOKE ALL ON TABLE moon_album.accounts, moon_album.media FROM %I',r);
  END LOOP;
END;
$install$;
