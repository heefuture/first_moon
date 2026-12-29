-- Never touch the real public delivery table when running a local simulation.
CREATE SCHEMA moon_sim_work;
CREATE SCHEMA moon_sim_lab;
REVOKE ALL ON SCHEMA moon_sim_work, moon_sim_lab FROM PUBLIC;

CREATE TABLE moon_ops.delivery_jobs (
  space text NOT NULL,
  generation integer NOT NULL,
  PRIMARY KEY(space,generation),
  FOREIGN KEY(space,generation) REFERENCES moon_ops.releases(space,generation),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','failed','synced','superseded')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  attempted_at timestamptz,
  failure text,
  receipt jsonb,
  CHECK (status <> 'synced' OR receipt IS NOT NULL)
);

-- Each snapshot is complete and carries all earlier revocations. Only the
-- newest one is deployable. Its job is committed with the source release.
CREATE FUNCTION moon_ops.enqueue_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE moon_ops.delivery_jobs SET status='superseded'
    WHERE space=NEW.space AND generation<NEW.generation AND status IN ('pending','failed');
  INSERT INTO moon_ops.delivery_jobs(space,generation) VALUES(NEW.space,NEW.generation);
  RETURN NEW;
END;
$$;
CREATE TRIGGER enqueue_delivery AFTER INSERT ON moon_ops.releases
  FOR EACH ROW EXECUTE FUNCTION moon_ops.enqueue_delivery();

INSERT INTO moon_ops.delivery_jobs(space,generation)
  SELECT space,max(generation) FROM moon_ops.releases GROUP BY space;
UPDATE moon_ops.schema_version SET version=2 WHERE version=1;
