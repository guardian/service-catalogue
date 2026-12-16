/* Canonical list of known status topics. Any topics not in this list are not
 * managed by repocop and do not act as a valid indication of status.
 */
export const knownStatusTopics = [
	'prototype',
	'learning',
	'hackday',
	'testing',
	'documentation',
	'production',
	'interactive',
];

/* Repos that have explicitly been classified as these topics are exempt from
 * the requirement to have an admin team, which is used as an indication of
 * ownership.
 * Any other repos, regardless of topic, need to be owned by a team, or assigned one of these topics.
 */
export const topicsNotRequiringAdminTeam = [
	'prototype',
	'learning',
	'hackday',
	'interactive',
];
