/**
 * Tables collected with https://hub.cloudquery.io/plugins/source/cloudquery/github
 */
export const githubTables = [
	'github_code_scanning_alerts',
	'github_copilot_billing',
	'github_copilot_enterprise_usage_metrics',
	'github_copilot_organization_usage_metrics',
	'github_copilot_organization_user_teams',
	'github_copilot_organization_user_usage_metrics',
	'github_copilot_seats',
	'github_issues',
	'github_organization_members',
	'github_organizations',
	'github_releases',
	'github_repositories',
	'github_repository_branches',
	'github_repository_collaborators',
	'github_repository_custom_properties',
	'github_repository_sboms',
	'github_saml_identities',
	'github_enterprise_saml_identities',
	'github_secret_scanning_alerts',
	'github_team_members',
	'github_team_repositories',
	'github_teams',
	'github_workflows',
] as const;

/**
 * Tables collected with https://github.com/guardian/cq-source-github-languages
 */
export const githubLanguagesTables = ['github_languages'] as const;
