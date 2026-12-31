DO
$do$
    BEGIN
        -- Create the `maintenance` user if it doesn't exist.
        -- It authenticates using IAM, so has no password.
        IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'maintenance') THEN
            CREATE USER maintenance WITH LOGIN;
        END IF;

        GRANT USAGE ON SCHEMA public TO maintenance;

        -- MAINTAIN allows VACUUM, ANALYZE, CLUSTER, REFRESH MATERIALIZED VIEW, REINDEX, and LOCK TABLE.
        -- It does not allow reading or writing data.
        GRANT MAINTAIN ON ALL TABLES IN SCHEMA public TO maintenance;

        -- Tables are created by the `postgres` user, which is also running this migration, so no need to switch user.
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT MAINTAIN ON TABLES TO maintenance;

        -- The rds_iam role is created by the RDS IAM extension, which is not available in DEV
        IF EXISTS (select * from pg_roles where rolname='rds_iam') THEN
            GRANT rds_iam TO maintenance;
        END IF;
    END
$do$;
