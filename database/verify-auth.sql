-- Check the managed tables without selecting any user data or modifying Neon Auth.
DO $$
BEGIN
    IF to_regclass('neon_auth."user"') IS NULL
        OR to_regclass('neon_auth.account') IS NULL
        OR to_regclass('neon_auth.session') IS NULL
        OR to_regclass('neon_auth.verification') IS NULL THEN
        RAISE EXCEPTION 'Expected Neon Auth tables were not found in this database';
    END IF;
END
$$;
