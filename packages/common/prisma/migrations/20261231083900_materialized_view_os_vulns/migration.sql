
-- drop previous indexes from packages/common/prisma/migrations/20261216102600_idx_aws_inspector2_findings
drop index if exists aws_inspector2_findings_type_status_severity_account_idx;
drop index if exists aws_inspector2_findings_finding_arn_idx;


create materialized view if not exists view_inspector2_ec2_os_findings as
select
  f.aws_account_id,
  f.finding_arn,
  f.title,
  f.description,
  f.severity,
  f.inspector_score,
  f.exploit_available,
  f.epss ->> 'Score' as epss_score,
  f.updated_at,
  f.first_observed_at,
  f.last_observed_at,
  r.ordinality as resource_idx,
  v.ordinality as package_idx,
  r.value ->> 'Id' as resource_id,
  r.value -> 'Details' -> 'AwsEc2Instance' ->> 'ImageId' as image_id,
  r.value -> 'Tags' as tags,
  r.value -> 'Tags' ->> 'aws:autoscaling:groupName' as asg,
  v.value ->> 'Name' as package_name,
  v.value ->> 'Version' as package_version,
  v.value ->> 'Release' as package_release,
  v.value ->> 'FixedInVersion' as package_fix_version
from
  aws_inspector2_findings f
  cross join lateral jsonb_array_elements(f.resources) with ordinality as r (value, ordinality)
  cross join lateral jsonb_array_elements(f.package_vulnerability_details -> 'VulnerablePackages')
    with ordinality as v (value, ordinality)
where
  f.type = 'PACKAGE_VULNERABILITY'
  and f.status = 'ACTIVE'
  and f.severity in ('CRITICAL', 'HIGH')
  and r.value ->> 'Type' = 'AWS_EC2_INSTANCE'
  and v.value ->> 'PackageManager' = 'OS';

-- Unique index: required for REFRESH MATERIALIZED VIEW CONCURRENTLY, which lets users keep
-- reading the old data while the view rebuilds (no blocking of dashboard queries).
create unique index if not exists view_inspector2_ec2_os_findings_pk
  on view_inspector2_ec2_os_findings (finding_arn, resource_idx, package_idx);

-- Index on accountid-severity.
create index if not exists view_inspector2_ec2_os_findings_account_severity_idx
  on view_inspector2_ec2_os_findings (aws_account_id, severity);

-- Panel 4 (lookup by finding_arn); the unique index above also covers this via its leading column.
-- Panel 3 sort order (inspector_score desc) is served by this index for the account filter.
create index if not exists view_inspector2_ec2_os_findings_score_idx
  on view_inspector2_ec2_os_findings (inspector_score desc);
