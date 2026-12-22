import { GuardianAwsAccounts } from '@guardian/aws-account-setup';
import { dump } from 'js-yaml';
import {
	awsSourceConfigForAccount,
	awsSourceConfigForOrganisation,
	CloudqueryWriteMode,
	githubEnterpriseSourceConfig,
	githubSourceConfig,
	postgresDestinationConfig,
} from './config';

describe('Config generation, and converting to YAML', () => {
	it('Should create a destination configuration', () => {
		const config = postgresDestinationConfig(
			CloudqueryWriteMode.OverwriteDeleteStale,
		);
		expect(dump(config)).toMatchInlineSnapshot(`
		"kind: destination
		spec:
		  name: postgresql
		  registry: cloudquery
		  path: cloudquery/postgresql
		  version: v8.13.0
		  write_mode: overwrite-delete-stale
		  migrate_mode: forced
		  send_sync_summary: true
		  spec:
		    connection_string: >-
		      user=\${DB_USERNAME} password=\${DB_PASSWORD} host=\${DB_HOST} port=5432
		      dbname=postgres sslmode=verify-full
		"
	`);
	});

	it('Should create an AWS source configuration for the organisation', () => {
		const config = awsSourceConfigForOrganisation({
			tables: ['aws_s3_buckets'],
		});
		expect(dump(config)).toMatchInlineSnapshot(`
		"kind: source
		spec:
		  name: aws
		  path: cloudquery/aws
		  version: v35.9.0
		  tables:
		    - aws_s3_buckets
		  skip_dependent_tables: true
		  destinations:
		    - postgresql
		  otel_endpoint: 0.0.0.0:4318
		  otel_endpoint_insecure: true
		  spec:
		    org:
		      member_role_name: service-catalogue-access
		      organization_units:
		        - ou-123
		"
	`);
	});

	it('Should create an AWS source configuration for a single account', () => {
		const config = awsSourceConfigForAccount(GuardianAwsAccounts.Security, {
			tables: [
				'aws_accessanalyzer_analyzers',
				'aws_accessanalyzer_analyzer_findings',
			],
		});
		expect(dump(config)).toMatchInlineSnapshot(`
		"kind: source
		spec:
		  name: aws
		  path: cloudquery/aws
		  version: v35.9.0
		  tables:
		    - aws_accessanalyzer_analyzers
		    - aws_accessanalyzer_analyzer_findings
		  skip_dependent_tables: true
		  destinations:
		    - postgresql
		  otel_endpoint: 0.0.0.0:4318
		  otel_endpoint_insecure: true
		  spec:
		    accounts:
		      - id: cq-for-000000000015
		        role_arn: arn:aws:iam::000000000015:role/service-catalogue-access
		"
	`);
	});

	it('Should create an AWS source configuration for a single account with table options', () => {
		const config = awsSourceConfigForAccount(
			GuardianAwsAccounts.Security,
			{
				tables: ['aws_securityhub_findings'],
			},
			{
				table_options: {
					securityhub_findings: {
						record_state: 'ACTIVE',
					},
				},
			},
		);
		expect(dump(config)).toMatchInlineSnapshot(`
		"kind: source
		spec:
		  name: aws
		  path: cloudquery/aws
		  version: v35.9.0
		  tables:
		    - aws_securityhub_findings
		  skip_dependent_tables: true
		  destinations:
		    - postgresql
		  otel_endpoint: 0.0.0.0:4318
		  otel_endpoint_insecure: true
		  spec:
		    accounts:
		      - id: cq-for-000000000015
		        role_arn: arn:aws:iam::000000000015:role/service-catalogue-access
		    table_options:
		      securityhub_findings:
		        record_state: ACTIVE
		"
	`);
	});

	it('Should create an AWS source configuration for a single account with incremental sync', () => {
		const config = awsSourceConfigForAccount(
			GuardianAwsAccounts.Security,
			{
				tables: ['aws_securityhub_findings'],
			},
			{},
			'incremental',
		);
		expect(dump(config)).toMatchInlineSnapshot(`
		"kind: source
		spec:
		  name: aws
		  path: cloudquery/aws
		  version: v35.9.0
		  tables:
		    - aws_securityhub_findings
		  skip_dependent_tables: true
		  destinations:
		    - postgresql
		  otel_endpoint: 0.0.0.0:4318
		  otel_endpoint_insecure: true
		  backend_options:
		    table_name: cq_state_aws
		    connection: '@@plugins.postgresql.connection'
		  spec:
		    accounts:
		      - id: cq-for-000000000015
		        role_arn: arn:aws:iam::000000000015:role/service-catalogue-access
		"
	`);
	});

	it('Should create a GitHub source configuration', () => {
		const config = githubSourceConfig({
			tables: ['github_repositories'],
			org: 'guardian',
		});
		expect(dump(config)).toMatchInlineSnapshot(`
		"kind: source
		spec:
		  name: github
		  path: cloudquery/github
		  version: v17.3.3
		  tables:
		    - github_repositories
		  skip_dependent_tables: true
		  destinations:
		    - postgresql
		  spec:
		    concurrency: 100
		    orgs:
		      - guardian
		    app_auth:
		      - org: guardian
		        private_key_path: /usr/share/cloudquery/github-private-key
		        app_id: \${file:/usr/share/cloudquery/github-app-id}
		        installation_id: \${file:/usr/share/cloudquery/github-installation-id}
		    include_archived_repos: true
		"
	`);
	});

	it('Should create a GitHub source configuration with incremental sync', () => {
		const config = githubSourceConfig(
			{
				tables: ['github_repositories'],
				org: 'guardian',
			},
			'incremental',
		);
		expect(dump(config)).toMatchInlineSnapshot(`
		"kind: source
		spec:
		  name: github
		  path: cloudquery/github
		  version: v17.3.3
		  tables:
		    - github_repositories
		  skip_dependent_tables: true
		  destinations:
		    - postgresql
		  backend_options:
		    table_name: cq_state_github
		    connection: '@@plugins.postgresql.connection'
		  spec:
		    concurrency: 100
		    orgs:
		      - guardian
		    app_auth:
		      - org: guardian
		        private_key_path: /usr/share/cloudquery/github-private-key
		        app_id: \${file:/usr/share/cloudquery/github-app-id}
		        installation_id: \${file:/usr/share/cloudquery/github-installation-id}
		    include_archived_repos: true
		"
	`);
	});

	it('Should create a GitHub enterprise source configuration with incremental sync', () => {
		const config = githubEnterpriseSourceConfig(
			{
				tables: ['github_copilot_enterprise_usage_metrics'],
				org: 'example-org',
			},
			'incremental',
		);
		expect(dump(config)).toMatchInlineSnapshot(`
		"kind: source
		spec:
		  name: github
		  path: cloudquery/github
		  version: v17.3.3
		  tables:
		    - github_copilot_enterprise_usage_metrics
		  skip_dependent_tables: true
		  destinations:
		    - postgresql
		  backend_options:
		    table_name: cq_state_github
		    connection: '@@plugins.postgresql.connection'
		  spec:
		    concurrency: 100
		    enterprises:
		      - guardian
		    app_auth:
		      - org: example-org
		        private_key_path: /usr/share/cloudquery/github-private-key
		        app_id: \${file:/usr/share/cloudquery/github-app-id}
		        installation_id: \${file:/usr/share/cloudquery/github-installation-id}
		    include_archived_repos: true
		"
	`);
	});

	it('Should create a GitHub source configuration with table options', () => {
		const config = githubSourceConfig({
			tables: ['github_copilot_organization_user_usage_metrics'],
			org: 'guardian',
			tableOptions: {
				github_copilot_organization_user_usage_metrics: {
					since: '360 days ago',
				},
			},
		});
		expect(dump(config.spec.spec)).toMatchInlineSnapshot(`
		"concurrency: 100
		orgs:
		  - guardian
		app_auth:
		  - org: guardian
		    private_key_path: /usr/share/cloudquery/github-private-key
		    app_id: \${file:/usr/share/cloudquery/github-app-id}
		    installation_id: \${file:/usr/share/cloudquery/github-installation-id}
		include_archived_repos: true
		table_options:
		  github_copilot_organization_user_usage_metrics:
		    since: 360 days ago
		"
	`);
	});

	it('Should throw an error if concurrency exceeds GitHub secondary rate limits', () => {
		expect(() => {
			githubSourceConfig(
				{
					tables: ['github_repositories'],
					org: 'guardian',
					concurrency: 101,
				},
				'incremental',
			);
		}).toThrow(
			"Concurrency is set to 101, which exceeds GitHub's secondary rate limits.",
		);
	});
});
