import assert from 'assert';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import type {
	repocop_github_repository_rules,
	view_repo_ownership,
} from 'common/prisma-client/client.js';
import { daysLeftToFix } from 'common/src/functions.js';
import type { RepocopVulnerability } from 'common/src/types.js';
import type { EvaluationResult, Team } from '../../types.js';
import { removeRepoOwner } from '../shared-utilities.js';
import {
	createDigestForSeverity,
	createHumanReadableMessage,
	createMalwareDigest,
	groupVulnerabilitiesByPackage,
	removeNonRuntimeVulns,
} from './vuln-digest.js';

const fullName = 'guardian/repo';
const anotherFullName = 'guardian/another-repo';
const teamSlug = 'team';
const teamId = BigInt(1);
const teamName = 'Team Name';

const team: Team = { id: teamId, name: teamName, slug: teamSlug };
const anotherTeam: Team = {
	id: BigInt(2),
	name: 'Another Team Name',
	slug: 'another-team',
};
const date = new Date('2021-01-01');

const ownershipRecord: view_repo_ownership = {
	github_team_name: teamName,
	github_team_id: teamId,
	github_team_slug: teamSlug,
	short_repo_name: removeRepoOwner(fullName),
	full_repo_name: fullName,
	role_name: '',
	archived: false,
	galaxies_team: null,
	team_contact_email: null,
};

const repocopRuleEvaluation: repocop_github_repository_rules = {
	default_branch_name: true,
	branch_protection: true,
	team_based_access: true,
	admin_access: true,
	archiving: true,
	topics: true,
	contents: true,
	evaluated_on: date,
	vulnerability_tracking: true,
	full_name: fullName,
};

const anotherOwnershipRecord: view_repo_ownership = {
	...ownershipRecord,
	github_team_name: anotherTeam.name,
	github_team_id: anotherTeam.id,
	full_repo_name: anotherFullName,
	github_team_slug: anotherTeam.slug,
	short_repo_name: removeRepoOwner(anotherFullName),
};

const anotherRepocopRuleEvaluation: repocop_github_repository_rules = {
	...repocopRuleEvaluation,
	full_name: anotherFullName,
};

const result: EvaluationResult = {
	fullName,
	repocopRules: repocopRuleEvaluation,
	vulnerabilities: [],
};

const anotherResult: EvaluationResult = {
	fullName: anotherFullName,
	repocopRules: anotherRepocopRuleEvaluation,
	vulnerabilities: [],
};

const highRecentVuln = (): RepocopVulnerability => ({
	source: 'Dependabot',
	full_name: fullName,
	open: true,
	severity: 'high',
	package: 'leftpad',
	urls: ['example.com'],
	ecosystem: 'pip',
	alert_issue_date: new Date(),
	is_patchable: true,
	cves: ['CVE-123'],
	within_sla: true,
	scope: 'runtime',
	alert_type: 'general',
	advisory_published_at: new Date('2026-06-18T00:00:00.000Z'),
	advisory_updated_at: new Date('2026-06-18T00:00:00.000Z'),
	advisory_withdrawn_at: null,
	alert_updated_at: new Date('2026-06-18T00:00:00.000Z'),
	html_url: 'https://github.com/guardian/some-repo/security/dependabot/1',
	epss_percentage: 0.1,
});

const recentMalware: RepocopVulnerability = {
	...highRecentVuln(),
	alert_type: 'malware',
	package: 'bad-package',
};

function getMessage(value: { message: string } | undefined): string {
	assert.ok(value, 'Expected a digest to be returned');
	return value.message;
}

function assertSubstringsInOrder(message: string, substrings: string[]): void {
	let lastIndex = -1;
	let previousSubstring: string | undefined;

	for (const substring of substrings) {
		const index = message.indexOf(substring, lastIndex + 1);
		assert.notStrictEqual(
			index,
			-1,
			`Expected message to include "${substring}" after "${previousSubstring ?? 'start of message'}"`,
		);
		assert.ok(
			index > lastIndex,
			previousSubstring
				? `Expected "${substring}" to appear after "${previousSubstring}"`
				: `Expected "${substring}" to appear after the previous item`,
		);
		lastIndex = index;
		previousSubstring = substring;
	}
}

function daysAgo(days: number): Date {
	const value = new Date();
	value.setDate(value.getDate() - days);
	return value;
}

void describe('createDigestForSeverity', () => {
	void before(() => {
		// Some tests rely on knowing the current date to calculate remaining days to fix.
		// This can be thrown off when tests are run on Fridays or Weekdays due to the way "days left to fix" is calculated.
		mock.timers.enable({ apis: ['Date'] });
	});

	void after(() => {
		// remove the timer mocks after this suite completes
		mock.timers.reset();
	});

	void beforeEach(() => {
		// some tests set their own custom date, so reset to a known default before each test starts
		mock.timers.setTime(new Date('2026-09-09').getMilliseconds());
	});

	void it('returns undefined when the total vulnerability count is zero', () => {
		assert.strictEqual(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[result, anotherResult],
				60,
			),
			undefined,
		);
	});

	void it('returns vulnerabilities in priority order', () => {
		const patchableInSLA: RepocopVulnerability = {
			...highRecentVuln(),
			is_patchable: true,
			within_sla: true,
			package: 'patchableInSLA',
		};

		const unpatchableInSLAToday: RepocopVulnerability = {
			...highRecentVuln(),
			is_patchable: false,
			within_sla: true,
			package: 'unpatchableInSLAToday',
			alert_issue_date: daysAgo(0),
		};

		const unpatchableInSLAYesterday: RepocopVulnerability = {
			...highRecentVuln(),
			is_patchable: false,
			within_sla: true,
			package: 'unpatchableInSLAYesterday',
			alert_issue_date: daysAgo(1),
		};

		const unpatchableInSLADayBeforeYesterday: RepocopVulnerability = {
			...highRecentVuln(),
			is_patchable: false,
			within_sla: true,
			package: 'unpatchableInSLADayBeforeYesterday',
			alert_issue_date: daysAgo(2),
		};

		const patchableOutsideSLA: RepocopVulnerability = {
			...highRecentVuln(),
			is_patchable: true,
			within_sla: false,
			package: 'patchableOutsideSLA',
		};

		const unpatchableOutsideSLA: RepocopVulnerability = {
			...highRecentVuln(),
			is_patchable: false,
			within_sla: false,
			package: 'unpatchableOutsideSLA',
		};

		const resultWithVuln: EvaluationResult = {
			...result,
			vulnerabilities: [
				unpatchableInSLAToday,
				unpatchableInSLAYesterday,
				unpatchableInSLADayBeforeYesterday,
				unpatchableOutsideSLA,
				patchableInSLA,
				patchableOutsideSLA,
			],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithVuln],
				60,
			),
		);

		assertSubstringsInOrder(message, [
			'patchableOutsideSLA',
			'patchableInSLA',
			'unpatchableOutsideSLA',
			'unpatchableInSLADayBeforeYesterday',
			'unpatchableInSLAYesterday',
			'unpatchableInSLAToday',
		]);
	});

	void it('returns a digest when a result contains a vulnerability', () => {
		const resultWithVuln: EvaluationResult = {
			...result,
			vulnerabilities: [highRecentVuln()],
		};

		const digest = createDigestForSeverity(
			team,
			'high',
			[ownershipRecord],
			[resultWithVuln],
			60,
		);

		assert.ok(digest);
		assert.match(digest.message, /leftpad/);
	});

	void it('recognises that an SBT dependency could come from Maven', () => {
		const vuln: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'jackson',
			urls: ['example.com'],
			ecosystem: 'maven',
		};

		const resultWithVuln: EvaluationResult = {
			...result,
			vulnerabilities: [vuln],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithVuln],
				60,
			),
		);

		assert.match(message, /sbt or maven/);
	});

	void it('returns the correct digest for the correct team', () => {
		const resultWithVuln: EvaluationResult = {
			...result,
			vulnerabilities: [highRecentVuln()],
		};

		const anotherVuln: RepocopVulnerability = {
			...highRecentVuln(),
			full_name: anotherFullName,
			package: 'rightpad',
		};

		const anotherResultWithVuln: EvaluationResult = {
			...anotherResult,
			vulnerabilities: [anotherVuln],
		};

		const digest = createDigestForSeverity(
			team,
			'high',
			[ownershipRecord, anotherOwnershipRecord],
			[resultWithVuln, anotherResultWithVuln],
			60,
		);

		assert.ok(digest);
		assert.strictEqual(digest.teamSlug, team.slug);
		assert.match(digest.message, /leftpad/);
		assert.doesNotMatch(digest.message, /rightpad/);

		const anotherDigest = createDigestForSeverity(
			anotherTeam,
			'high',
			[ownershipRecord, anotherOwnershipRecord],
			[resultWithVuln, anotherResultWithVuln],
			60,
		);

		assert.ok(anotherDigest);
		assert.strictEqual(anotherDigest.teamSlug, anotherTeam.slug);
		assert.match(anotherDigest.message, /rightpad/);
		assert.doesNotMatch(anotherDigest.message, /leftpad/);
	});

	void it('only returns vulnerabilities created in the last 60 days', () => {
		const included: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'rightpad',
			alert_issue_date: daysAgo(59),
		};

		const excluded: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'oldpad',
			alert_issue_date: daysAgo(61),
		};

		const resultWithVuln: EvaluationResult = {
			...result,
			vulnerabilities: [excluded, included],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithVuln],
				60,
			),
		);

		assert.match(message, /rightpad/);
		assert.doesNotMatch(message, /oldpad/);
	});

	void it('uses a fallback when there is no CVE', () => {
		const noCveVuln: RepocopVulnerability = {
			...highRecentVuln(),
			cves: [],
		};

		const resultWithVuln: EvaluationResult = {
			...result,
			vulnerabilities: [noCveVuln],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithVuln],
				60,
			),
		);

		assert.match(message, /no cve provided/i);
	});

	void it('uses plain package text when there are no valid URLs', () => {
		const noUrlVuln: RepocopVulnerability = {
			...highRecentVuln(),
			urls: [],
		};

		const resultWithVuln: EvaluationResult = {
			...result,
			vulnerabilities: [noUrlVuln],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithVuln],
				60,
			),
		);

		assert.doesNotMatch(message, new RegExp(`\\[${noUrlVuln.package}\\]\\(`));
		assert.match(message, new RegExp(noUrlVuln.package));
	});

	void it('ignores vulnerabilities with a different severity', () => {
		const mediumVuln: RepocopVulnerability = {
			...highRecentVuln(),
			severity: 'medium',
			package: 'medium-package',
		};

		const resultWithMixedVulns: EvaluationResult = {
			...result,
			vulnerabilities: [highRecentVuln(), mediumVuln],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithMixedVulns],
				60,
			),
		);

		assert.match(message, /leftpad/);
		assert.doesNotMatch(message, /medium-package/);
	});
	void it('ignores malware vulnerabilities when passed mixed results', () => {
		const malwareVuln: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'bad-package',
			alert_type: 'malware',
		};

		const resultWithMixedAlerts: EvaluationResult = {
			...result,
			vulnerabilities: [highRecentVuln(), malwareVuln],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithMixedAlerts],
				60,
			),
		);

		assert.match(message, /leftpad/);
		assert.doesNotMatch(message, /bad-package/);
	});
	void it('truncates the message after 20 groups', () => {
		const manyVulns: RepocopVulnerability[] = Array.from(
			{ length: 20 },
			(_, i) => ({
				...highRecentVuln(),
				package: `package-${i}`,
			}),
		);

		const anotherVuln: RepocopVulnerability = {
			...highRecentVuln(),
			full_name: anotherFullName,
			package: 'rightpad',
		};
		const resultWithManyAlerts: EvaluationResult = {
			...result,
			vulnerabilities: [...manyVulns, anotherVuln],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithManyAlerts],
				60,
			),
		);

		assert.match(message, /package-0/);
		assert.doesNotMatch(message, /rightpad/);
		assert.match(message, /and others/);
	});

	void it('consolidates multiple CVEs for the same package into a single message', () => {
		const cveOne: RepocopVulnerability = {
			...highRecentVuln(),
			cves: ['CVE-1'],
		};
		const cveTwo: RepocopVulnerability = {
			...highRecentVuln(),
			cves: ['CVE-2'],
		};

		const resultWithVulns: EvaluationResult = {
			...result,
			vulnerabilities: [cveOne, cveTwo],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithVulns],
				60,
			),
		);

		assert.match(message, /CVE-1/);
		assert.match(message, /CVE-2/);
		// Splitting on the package name confirms it appears exactly once (i.e. one
		// message for the whole group), rather than once per CVE.
		assert.strictEqual(message.split('leftpad').length - 1, 1);
	});

	void it('shows the days left to fix for the soonest-expiring vulnerability in the group', () => {
		const dueSoon: RepocopVulnerability = {
			...highRecentVuln(),
			cves: ['CVE-due-soon'],
			alert_issue_date: daysAgo(28),
		};
		const dueLater: RepocopVulnerability = {
			...highRecentVuln(),
			cves: ['CVE-due-later'],
			alert_issue_date: daysAgo(0),
		};

		const resultWithVulns: EvaluationResult = {
			...result,
			vulnerabilities: [dueLater, dueSoon],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithVulns],
				60,
			),
		);

		const expectedDaysToFix = daysLeftToFix(
			dueSoon.alert_issue_date,
			dueSoon.severity,
			'general',
		);

		// Plain substring check (no regex needed) that the group's displayed
		// deadline matches the soonest-expiring vulnerability, not the other one.
		assert.ok(message.includes(`There are ${expectedDaysToFix} days left`));
		assert.match(message, /CVE-due-soon/);
		assert.match(message, /CVE-due-later/);
	});

	void it('matches the full digest message snapshot for a representative scenario', (t) => {
		// Mock the current date to a known Thursday date to ensure consistent "days left to fix" calculations in the snapshot.
		mock.timers.setTime(new Date('2026-10-08').getMilliseconds());

		const patchableWithTwoCves: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'leftpad',
			cves: ['CVE-100'],
			is_patchable: true,
			within_sla: true,
			alert_issue_date: daysAgo(5),
		};
		const patchableSecondCve: RepocopVulnerability = {
			...patchableWithTwoCves,
			cves: ['CVE-200'],
		};
		const unpatchableWithOneCve: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'rightpad',
			cves: ['CVE-300'],
			is_patchable: false,
			within_sla: true,
			alert_issue_date: daysAgo(2),
		};

		const resultWithVulns: EvaluationResult = {
			...result,
			vulnerabilities: [
				patchableWithTwoCves,
				patchableSecondCve,
				unpatchableWithOneCve,
			],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithVulns],
				60,
			),
		);

		t.assert.snapshot(message);
	});

	void it('matches the full digest message snapshot for a representative scenario - friday', (t) => {
		// Mock the current date to ensure consistent "days left to fix" calculations in the snapshot.
		// Fridays and Saturdays add the remaining weekend days to the "days left to fix" calculation.
		mock.timers.setTime(new Date('2026-10-09').getMilliseconds());

		const patchableWithTwoCves: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'leftpad',
			cves: ['CVE-100'],
			is_patchable: true,
			within_sla: true,
			alert_issue_date: daysAgo(5),
		};
		const patchableSecondCve: RepocopVulnerability = {
			...patchableWithTwoCves,
			cves: ['CVE-200'],
		};
		const unpatchableWithOneCve: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'rightpad',
			cves: ['CVE-300'],
			is_patchable: false,
			within_sla: true,
			alert_issue_date: daysAgo(2),
		};

		const resultWithVulns: EvaluationResult = {
			...result,
			vulnerabilities: [
				patchableWithTwoCves,
				patchableSecondCve,
				unpatchableWithOneCve,
			],
		};

		const message = getMessage(
			createDigestForSeverity(
				team,
				'high',
				[ownershipRecord],
				[resultWithVulns],
				60,
			),
		);

		t.assert.snapshot(message);
	});
});

void describe('createHumanReadableMessage', () => {
	void before(() => {
		// Some tests rely on knowing the current date to calculate remaining days to fix.
		// This can be thrown off when tests are run on Fridays or Weekdays due to the way "days left to fix" is calculated.
		mock.timers.enable({ apis: ['Date'] });
		mock.timers.setTime(new Date('2026-09-09').getMilliseconds());
	});

	void after(() => {
		// remove the timer mocks after this suite completes
		mock.timers.reset();
	});
	void it('creates expected message for a regular vulnerability group', () => {
		const group = groupVulnerabilitiesByPackage([highRecentVuln()])[0]!;
		const message = createHumanReadableMessage(group, 'general');

		assert.strictEqual(
			message,
			'[repo](https://github.com/guardian/repo) contains a high severity vulnerability with a patch, CVE-123, from [leftpad](example.com), introduced via pip. There are 30 days left to resolve the alert.',
		);
	});

	void it('creates expected message for a malware vulnerability group', () => {
		const vuln: RepocopVulnerability = {
			...highRecentVuln(),
			alert_type: 'malware',
		};
		const group = groupVulnerabilitiesByPackage([vuln])[0]!;
		const message = createHumanReadableMessage(group, 'malware');

		assert.strictEqual(
			message,
			'[repo](https://github.com/guardian/repo) contains malware with a patch, CVE-123, from [leftpad](example.com). There is 1 day left to resolve the alert.',
		);
	});

	void it('safely drops "N days left" message when SLA couldn\'t be identified', () => {
		const vuln: RepocopVulnerability = {
			...highRecentVuln(),
			severity: 'unknown',
		};
		const group = groupVulnerabilitiesByPackage([vuln])[0]!;
		const message = createHumanReadableMessage(group, 'general');

		assert.doesNotMatch(
			message,
			/(is|are) \d+ days? left to resolve the alerts?/,
		);
		assert.strictEqual(
			'[repo](https://github.com/guardian/repo) contains a unknown severity vulnerability with a patch, CVE-123, from [leftpad](example.com), introduced via pip. ',
			message,
		);
	});

	void it('compacts the message when 5 or more CVEs are present', () => {
		const vulns: RepocopVulnerability[] = Array.from({ length: 5 }, (_, i) => ({
			...highRecentVuln(),
			cves: [`CVE-${i + 1}`],
		}));
		const group = groupVulnerabilitiesByPackage(vulns)[0]!;
		const message = createHumanReadableMessage(group, 'general');

		assert.match(message, /CVE-1, CVE-2, CVE-3 and 2 more/);
	});
});

void describe('groupVulnerabilitiesByPackage', () => {
	void it('merges multiple CVEs for the same package, repo, and patchable status into one group', () => {
		const cveOne: RepocopVulnerability = {
			...highRecentVuln(),
			cves: ['CVE-1'],
		};
		const cveTwo: RepocopVulnerability = {
			...highRecentVuln(),
			cves: ['CVE-2'],
		};

		const groups = groupVulnerabilitiesByPackage([cveOne, cveTwo]);

		assert.strictEqual(groups.length, 1);
		assert.strictEqual(groups[0]!.vulnerabilities.length, 2);
	});

	void it('keeps groups for the same package separate when patchable status differs', () => {
		const patchable: RepocopVulnerability = {
			...highRecentVuln(),
			is_patchable: true,
		};
		const unpatchable: RepocopVulnerability = {
			...highRecentVuln(),
			is_patchable: false,
		};

		const groups = groupVulnerabilitiesByPackage([patchable, unpatchable]);

		assert.strictEqual(groups.length, 2);
	});

	void it('keeps groups for the same package separate when the repo differs', () => {
		const inFirstRepo: RepocopVulnerability = {
			...highRecentVuln(),
			full_name: fullName,
		};
		const inAnotherRepo: RepocopVulnerability = {
			...highRecentVuln(),
			full_name: anotherFullName,
		};

		const groups = groupVulnerabilitiesByPackage([inFirstRepo, inAnotherRepo]);

		assert.strictEqual(groups.length, 2);
	});

	void it('keeps groups for different packages in the same repo separate', () => {
		const packageOne: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'leftpad',
		};
		const packageTwo: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'rightpad',
		};

		const groups = groupVulnerabilitiesByPackage([packageOne, packageTwo]);

		assert.strictEqual(groups.length, 2);
	});

	void it('selects the vulnerability with the soonest deadline as the representative', () => {
		const dueSoon: RepocopVulnerability = {
			...highRecentVuln(),
			cves: ['CVE-due-soon'],
			alert_issue_date: daysAgo(29),
		};
		const dueLater: RepocopVulnerability = {
			...highRecentVuln(),
			cves: ['CVE-due-later'],
			alert_issue_date: daysAgo(0),
		};

		const groups = groupVulnerabilitiesByPackage([dueLater, dueSoon]);

		assert.strictEqual(groups.length, 1);
		assert.deepStrictEqual(groups[0]!.representative.cves, ['CVE-due-soon']);
	});
});

void describe('removeNonRuntimeVulns', () => {
	void it('removes non-runtime vulnerabilities', () => {
		const runtimeAndDevVulns: RepocopVulnerability[] = [
			highRecentVuln(),
			{ ...highRecentVuln(), scope: 'development', package: 'dev-only' },
		];

		const resultWithVulns: EvaluationResult = {
			...result,
			vulnerabilities: runtimeAndDevVulns,
		};

		const filtered = removeNonRuntimeVulns([resultWithVulns]);

		assert.strictEqual(filtered.length, 1);
		assert.strictEqual(filtered[0]!.vulnerabilities.length, 1);
		assert.strictEqual(filtered[0]!.vulnerabilities[0]!.scope, 'runtime');
		assert.strictEqual(filtered[0]!.vulnerabilities[0]!.package, 'leftpad');
	});

	void it('removes results with no runtime vulnerabilities', () => {
		const devVuln: RepocopVulnerability = {
			...highRecentVuln(),
			scope: 'development',
		};

		const resultWithDevVuln: EvaluationResult = {
			...result,
			vulnerabilities: [devVuln],
		};

		const filtered = removeNonRuntimeVulns([resultWithDevVuln]);

		assert.strictEqual(filtered.length, 0);
	});

	void it('does not mutate the original results', () => {
		const runtimeAndDevVulns: RepocopVulnerability[] = [
			highRecentVuln(),
			{ ...highRecentVuln(), scope: 'development', package: 'dev-only' },
		];

		const resultWithVulns: EvaluationResult = {
			...result,
			vulnerabilities: runtimeAndDevVulns,
		};

		const originalLength = resultWithVulns.vulnerabilities.length;

		void removeNonRuntimeVulns([resultWithVulns]);

		assert.strictEqual(resultWithVulns.vulnerabilities.length, originalLength);
		assert.strictEqual(resultWithVulns.vulnerabilities[1]!.package, 'dev-only');
		assert.strictEqual(
			resultWithVulns.vulnerabilities[1]!.scope,
			'development',
		);
	});
});

void describe('createMalwareDigest', () => {
	void before(() => {
		// Some tests rely on knowing the current date to calculate remaining days to fix.
		// This can be thrown off when tests are run on Fridays or Weekdays due to the way "days left to fix" is calculated.
		mock.timers.enable({ apis: ['Date'] });
		mock.timers.setTime(new Date('2026-09-09').getMilliseconds());
	});

	void after(() => {
		// remove the timer mocks after this suite completes
		mock.timers.reset();
	});
	void it('returns undefined when the total malware count is zero', () => {
		assert.strictEqual(
			createMalwareDigest(team, [ownershipRecord], [result, anotherResult], 60),
			undefined,
		);
	});

	void it('returns a digest when a result contains malware', () => {
		const resultWithMalware: EvaluationResult = {
			...result,
			vulnerabilities: [recentMalware],
		};

		const digest = createMalwareDigest(
			team,
			[ownershipRecord],
			[resultWithMalware],
			60,
		);

		assert.ok(digest);
		assert.strictEqual(digest.teamSlug, team.slug);
		assert.match(digest.message, /bad-package/);
		assert.match(digest.subject, new RegExp(`Malware Digest for ${team.name}`));
	});

	void it('returns the correct malware digest for the correct team', () => {
		const resultWithMalware: EvaluationResult = {
			...result,
			vulnerabilities: [recentMalware],
		};

		const anotherMalware: RepocopVulnerability = {
			...recentMalware,
			full_name: anotherFullName,
			package: 'totally-different-package',
		};

		const anotherResultWithMalware: EvaluationResult = {
			...anotherResult,
			vulnerabilities: [anotherMalware],
		};

		const digest = createMalwareDigest(
			team,
			[ownershipRecord, anotherOwnershipRecord],
			[resultWithMalware, anotherResultWithMalware],
			60,
		);

		assert.ok(digest);
		assert.strictEqual(digest.teamSlug, team.slug);
		assert.match(digest.message, /bad-package/);
		assert.doesNotMatch(digest.message, /totally-different-package/);

		const anotherDigest = createMalwareDigest(
			anotherTeam,
			[ownershipRecord, anotherOwnershipRecord],
			[resultWithMalware, anotherResultWithMalware],
			60,
		);

		assert.ok(anotherDigest);
		assert.strictEqual(anotherDigest.teamSlug, anotherTeam.slug);
		assert.match(anotherDigest.message, /totally-different-package/);
		assert.doesNotMatch(anotherDigest.message, /bad-package/);
	});

	void it('only returns malware created in the last 60 days', () => {
		const excluded: RepocopVulnerability = {
			...recentMalware,
			package: 'old-malware',
			alert_issue_date: daysAgo(61),
		};

		const included: RepocopVulnerability = {
			...recentMalware,
			package: 'recent-malware',
			alert_issue_date: daysAgo(59),
		};

		const resultWithMalware: EvaluationResult = {
			...result,
			vulnerabilities: [excluded, included],
		};

		const message = getMessage(
			createMalwareDigest(team, [ownershipRecord], [resultWithMalware], 60),
		);

		assert.match(message, /recent-malware/);
		assert.doesNotMatch(message, /old-malware/);
	});

	void it('uses a fallback when there is no CVE', () => {
		const malwareWithoutCve: RepocopVulnerability = {
			...recentMalware,
			cves: [],
		};

		const resultWithMalware: EvaluationResult = {
			...result,
			vulnerabilities: [malwareWithoutCve],
		};

		const message = getMessage(
			createMalwareDigest(team, [ownershipRecord], [resultWithMalware], 60),
		);

		assert.match(message, /no cve provided/i);
	});

	void it('uses plain package text when there is no URL', () => {
		const malwareWithoutUrl: RepocopVulnerability = {
			...recentMalware,
			urls: [],
		};

		const resultWithMalware: EvaluationResult = {
			...result,
			vulnerabilities: [malwareWithoutUrl],
		};

		const message = getMessage(
			createMalwareDigest(team, [ownershipRecord], [resultWithMalware], 60),
		);

		assert.doesNotMatch(
			message,
			new RegExp(`\\[${malwareWithoutUrl.package}\\]\\(`),
		);
		assert.match(message, new RegExp(malwareWithoutUrl.package));
	});

	void it('ignores non-malware vulnerabilities', () => {
		const nonMalwareVuln: RepocopVulnerability = {
			...highRecentVuln(),
			package: 'not-malware',
			alert_type: 'general',
		};

		const resultWithMixedAlerts: EvaluationResult = {
			...result,
			vulnerabilities: [recentMalware, nonMalwareVuln],
		};

		const message = getMessage(
			createMalwareDigest(team, [ownershipRecord], [resultWithMixedAlerts], 60),
		);

		assert.match(message, /bad-package/);
		assert.doesNotMatch(message, /not-malware/);
	});

	void it('consolidates multiple CVEs for the same malicious package into a single message', () => {
		const cveOne: RepocopVulnerability = {
			...recentMalware,
			cves: ['CVE-malware-1'],
		};
		const cveTwo: RepocopVulnerability = {
			...recentMalware,
			cves: ['CVE-malware-2'],
		};

		const resultWithMalware: EvaluationResult = {
			...result,
			vulnerabilities: [cveOne, cveTwo],
		};

		const message = getMessage(
			createMalwareDigest(team, [ownershipRecord], [resultWithMalware], 60),
		);

		assert.match(message, /CVE-malware-1/);
		assert.match(message, /CVE-malware-2/);
		// Splitting on the package name confirms it appears exactly once (i.e. one
		// message for the whole group), rather than once per CVE.
		assert.strictEqual(message.split('bad-package').length - 1, 1);
	});

	void it('matches the full digest message snapshot for a representative scenario', (t) => {
		const malwareWithTwoCves: RepocopVulnerability = {
			...recentMalware,
			package: 'bad-package',
			cves: ['CVE-M1'],
			alert_issue_date: daysAgo(0),
		};
		const malwareSecondCve: RepocopVulnerability = {
			...malwareWithTwoCves,
			cves: ['CVE-M2'],
		};

		const resultWithMalware: EvaluationResult = {
			...result,
			vulnerabilities: [malwareWithTwoCves, malwareSecondCve],
		};

		const message = getMessage(
			createMalwareDigest(team, [ownershipRecord], [resultWithMalware], 60),
		);

		t.assert.snapshot(message);
	});
});
