import type { Cluster } from 'aws-cdk-lib/aws-ecs';
import { Effect, PolicyStatement } from 'aws-cdk-lib/aws-iam';

export const listOrgsPolicy = new PolicyStatement({
	effect: Effect.ALLOW,
	resources: ['*'],
	actions: ['organizations:List*'],
});

/**
 * GuardDuty is enabled at the organisation level and runs as a sidecar.
 * These grant the task execution role the permissions needed to pull the GuardDuty image.
 *
 * @see https://docs.aws.amazon.com/guardduty/latest/ug/prereq-runtime-monitoring-ecs-support.html
 */
export function guardDutyImagePullPolicies(): PolicyStatement[] {
	return [
		new PolicyStatement({
			effect: Effect.ALLOW,
			actions: ['ecr:GetAuthorizationToken'],
			resources: ['*'],
		}),
		new PolicyStatement({
			effect: Effect.ALLOW,
			actions: [
				'ecr:BatchCheckLayerAvailability',
				'ecr:GetDownloadUrlForLayer',
				'ecr:BatchGetImage',
			],
			resources: [
				// See https://docs.aws.amazon.com/guardduty/latest/ug/runtime-monitoring-ecr-repository-gdu-agent.html
				'arn:aws:ecr:eu-west-1:694911143906:repository/aws-guardduty-agent-fargate',
			],
		}),
	];
}

/**
 * This role is provisioned in https://github.com/guardian/aws-account-setup.
 *
 * @see https://github.com/guardian/aws-account-setup/blob/main/packages/cdk/lib/service-catalogue-access.ts
 */
export function cloudqueryAccess(accountId: string) {
	return new PolicyStatement({
		effect: Effect.ALLOW,
		resources: [`arn:aws:iam::${accountId}:role/service-catalogue-access`],
		actions: ['sts:AssumeRole'],
	});
}

/**
 * Create a policy statement allowing read access to the given S3 bucket.
 *
 * @param resources a list of S3 bucket ARN resources. E.g.
 * `arn:aws:s3:::my-bucket/foo/*` to allow read access to everything under
 * `/foo`.
 * @returns a policy statement allowing read access to the given S3 bucket
 */
export const readBucketPolicy = (...resources: string[]): PolicyStatement => {
	return new PolicyStatement({
		effect: Effect.ALLOW,
		resources: resources,
		actions: ['s3:GetObject'],
	});
};

/**
 * Create a policy statement allowing read access to the given DynamoDB tables.
 *
 * @param accountId the AWS account ID
 * @param region the AWS region
 * @param tableNames a list of DynamoDB table names
 * @returns a policy statement allowing read access to the given DynamoDB tables.
 */
export const readDynamoDbTablePolicy = (
	accountId: string,
	region: string,
	...tableNames: string[]
): PolicyStatement => {
	return new PolicyStatement({
		effect: Effect.ALLOW,
		// for each table name, create a resource ARN
		resources: tableNames.map(
			(tableName) =>
				`arn:aws:dynamodb:${region}:${accountId}:table/${tableName}`,
		),
		actions: [
			'dynamodb:GetItem',
			'dynamodb:BatchGetItem',
			'dynamodb:Query',
			'dynamodb:Scan',
		],
	});
};

export function singletonPolicy(cluster: Cluster) {
	return new PolicyStatement({
		effect: Effect.ALLOW,
		resources: ['*'],
		conditions: {
			StringEquals: {
				'ecs:cluster': cluster.clusterArn,
			},
		},
		actions: ['ecs:ListTasks'],
	});
}
