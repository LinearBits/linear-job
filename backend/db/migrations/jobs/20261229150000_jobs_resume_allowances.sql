DO $$
BEGIN
    IF to_regclass('billing.grant_rules') IS NOT NULL THEN
        UPDATE billing.grant_rules
        SET amount = 20
        WHERE source_kind = 'plan'
          AND source_id = 'pro'
          AND entitlement_key = 'resume_slots'
          AND content_ref_type = ''
          AND content_ref_id = ''
          AND amount = 4;
    END IF;
END $$;
