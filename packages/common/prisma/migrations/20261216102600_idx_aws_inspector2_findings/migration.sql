begin transaction;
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

