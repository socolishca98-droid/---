-- A vehicle or driver cannot belong to two simultaneously open trips.
-- Preflight both constraints before creating either; never modify business data.
-- Existing conflicts must be reviewed by a dispatcher before deployment.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Route" WHERE "vehicleId" IS NOT NULL AND "status" NOT IN ('completed', 'cancelled')
    GROUP BY "vehicleId" HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot protect route assignments: a vehicle has multiple open routes. Resolve existing conflicts first.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Route" WHERE "driverId" IS NOT NULL AND "status" NOT IN ('completed', 'cancelled')
    GROUP BY "driverId" HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot protect route assignments: a driver has multiple open routes. Resolve existing conflicts first.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "Route_one_open_vehicle"
  ON "Route" ("vehicleId")
  WHERE "vehicleId" IS NOT NULL AND "status" NOT IN ('completed', 'cancelled');

CREATE UNIQUE INDEX IF NOT EXISTS "Route_one_open_driver"
  ON "Route" ("driverId")
  WHERE "driverId" IS NOT NULL AND "status" NOT IN ('completed', 'cancelled');

-- IF NOT EXISTS must not silently accept a stale or unrelated index with the
-- same name. Refuse deployment unless both indexes enforce the intended rule.
DO $$
DECLARE
  item record;
  valid_index boolean;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('Route_one_open_vehicle', 'vehicleId'),
    ('Route_one_open_driver', 'driverId')
  ) AS expected(index_name, column_name)
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM pg_index i
      JOIN pg_class ix ON ix.oid = i.indexrelid
      WHERE i.indrelid = '"Route"'::regclass
        AND ix.relname = item.index_name
        AND i.indisunique AND i.indisvalid AND i.indisready
        AND i.indnkeyatts = 1
        AND pg_get_indexdef(i.indexrelid, 1, true) = format('%I', item.column_name)
        AND pg_get_expr(i.indpred, i.indrelid) = format(
          '((%I IS NOT NULL) AND (status <> ALL (ARRAY[''completed''::text, ''cancelled''::text])))',
          item.column_name
        )
    ) INTO valid_index;
    IF NOT valid_index THEN
      RAISE EXCEPTION 'Route crew protection index % is missing or has an unexpected definition', item.index_name;
    END IF;
  END LOOP;
END $$;
