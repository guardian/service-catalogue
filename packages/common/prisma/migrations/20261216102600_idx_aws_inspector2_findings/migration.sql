begin transaction;

CREATE TABLE IF NOT EXISTS aws_inspector2_findings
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

CREATE INDEX aws_inspector2_findings_type_status_severity_account_idx
    ON aws_inspector2_findings (type, status, severity, aws_account_id);

CREATE INDEX aws_inspector2_findings_finding_arn_idx
    ON aws_inspector2_findings (finding_arn);
commit transaction;
