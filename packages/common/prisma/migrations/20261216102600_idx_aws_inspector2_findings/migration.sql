begin transaction;
DO $$
    BEGIN
        IF to_regclass('aws_inspector2_findings') IS NULL THEN
            CREATE TABLE aws_inspector2_findings
            (
                _cq_sync_time                 timestamp,
                _cq_source_name               text,
                _cq_id                        uuid NOT NULL PRIMARY KEY,
                _cq_parent_id                 uuid,
                request_account_id            text,
                request_region                text,
                arn                           text,
                aws_account_id                text,
                description                   text,
                finding_arn                   text,
                first_observed_at             timestamp,
                last_observed_at              timestamp,
                remediation                   jsonb,
                resources                     jsonb,
                severity                      text,
                status                        text,
                type                          text,
                code_vulnerability_details    jsonb,
                epss                          jsonb,
                exploit_available             text,
                exploitability_details        jsonb,
                fix_available                 text,
                inspector_score               double precision,
                inspector_score_details       jsonb,
                network_reachability_details  jsonb,
                package_vulnerability_details jsonb,
                title                         text,
                updated_at                    timestamp
            );

            ALTER TABLE aws_inspector2_findings OWNER TO postgres;
        END IF;
    END;
$$;

CREATE INDEX aws_inspector2_findings_active_critical_pkg_account_idx
    ON aws_inspector2_findings (aws_account_id)
    WHERE type = 'PACKAGE_VULNERABILITY'
        AND status = 'ACTIVE'
        AND severity = 'CRITICAL';

CREATE INDEX aws_inspector2_findings_active_high_pkg_account_idx
    ON aws_inspector2_findings (aws_account_id)
    WHERE type = 'PACKAGE_VULNERABILITY'
        AND status = 'ACTIVE'
        AND severity = 'HIGH';

CREATE INDEX aws_inspector2_findings_active_critical_high_pkg_account_idx
    ON aws_inspector2_findings (aws_account_id, severity)
    WHERE type = 'PACKAGE_VULNERABILITY'
        AND status = 'ACTIVE'
        AND severity IN ('CRITICAL', 'HIGH');

CREATE INDEX aws_inspector2_findings_finding_arn_idx
    ON aws_inspector2_findings (finding_arn);
commit transaction;

