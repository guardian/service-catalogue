import type { AppIdentity, GuStack } from '@guardian/cdk/lib/constructs/core';
import { Tags } from 'aws-cdk-lib';
import {
	ContainerDependencyCondition,
	FargateTaskDefinition,
	FireLensLogDriver,
	FirelensLogRouterType,
	LogDrivers,
} from 'aws-cdk-lib/aws-ecs';
import type { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { DatabaseInstance } from 'aws-cdk-lib/aws-rds';
import { getEcrImage, getImageDigest, Images } from './images';
import { guardDutyImagePullPolicies } from './policies';

export interface MaintenanceTaskProps extends AppIdentity {
	/**
	 * The name of the task.
	 * This will get added to the `Name` tag of the task definition.
	 */
	name: string;

	/**
	 * The task connects as the `maintenance` Postgres user, using IAM authentication.
	 * That user has MAINTAIN, but no read or write, privileges.
	 * @see packages/common/prisma/migrations/20261229130000_maintenance_user
	 */
	db: DatabaseInstance;

	/**
	 * The maintenance query to run, such as `VACUUM...` or `REFRESH MATERIALIZED VIEW...`.
	 */
	queryString: string;

	/**
	 * The name of the Kinesis stream to send logs to.
	 */
	loggingStreamName: string;

	logShippingPolicy: PolicyStatement;
}

/**
 * Runs a maintenance query on the database.
 * This could be `VACUUM (ANALYZE, TRUNCATE FALSE)` on tables or `REFRESH MATERIALIZED VIEW` on views.
 */
export abstract class MaintenanceTask extends FargateTaskDefinition {
	public readonly name: string;

	constructor(scope: GuStack, id: string, props: MaintenanceTaskProps) {
		const { name, app, db, queryString, loggingStreamName, logShippingPolicy } =
			props;
		const { region, stack, stage } = scope;

		const roleName = `${app}-${stage}-task-${name}`;
		const taskRole = new Role(scope, roleName, {
			assumedBy: new ServicePrincipal('ecs-tasks.amazonaws.com'),
			roleName,
		});

		super(scope, `${id}TaskDefinition`, {
			memoryLimitMiB: 512,
			taskRole,
			family: name,
		});

		// Used by the CLI to find tasks by name.
		Tags.of(this).add('Name', name);

		const fireLensLogDriver = new FireLensLogDriver({
			options: {
				Name: `kinesis_streams`,
				region,
				stream: loggingStreamName,
				retry_limit: '2',
			},
		});

		const user = 'maintenance';
		const tokenDirectory = '/token';
		const tokenVolume = { name: 'token-volume' };
		this.addVolume(tokenVolume);

		// An IAM authentication token is used in place of a password. It is valid for 15 minutes, when connecting.
		const tokenGenerator = this.addContainer(`${id}TokenGenerator`, {
			image: getEcrImage(scope, 'singleton', getImageDigest('singleton')),
			entryPoint: [''],
			command: [
				'/bin/bash',
				'-c',
				`aws rds generate-db-auth-token --hostname ${db.dbInstanceEndpointAddress} --port ${db.dbInstanceEndpointPort} --region ${region} --username ${user} > ${tokenDirectory}/token`,
			],
			dockerLabels: {
				Stack: stack,
				Stage: stage,
				App: app,
				Name: name,
			},
			logging: fireLensLogDriver,
			readonlyRootFilesystem: true,
			essential: false,
		});
		tokenGenerator.addMountPoints({
			containerPath: tokenDirectory,
			sourceVolume: tokenVolume.name,
			readOnly: false,
		});

		const vacuum = this.addContainer(`${id}Container`, {
			image: Images.postgres,
			entryPoint: [''],
			environment: {
				PGUSER: user,
				PGHOST: db.dbInstanceEndpointAddress,
				PGPORT: db.dbInstanceEndpointPort,
				PGDATABASE: 'postgres',
				// RDS requires SSL when using IAM authentication.
				PGSSLMODE: 'require',
				// Passed via the environment so the shell never interprets table names.
				QUERY_STRING: queryString,
			},
			dockerLabels: {
				Stack: stack,
				Stage: stage,
				App: app,
				Name: name,
			},
			command: [
				'/bin/sh',
				'-c',
				[
					// -e so that a failure fails the task, and the step function retries it. -f stops table names being treated as globs.
					'set -ef',
					`export PGPASSWORD="$(cat ${tokenDirectory}/token)"`,
					// `%I` quotes the name as an identifier, as `quote_ident` does, and `\gexec` runs the result.
					`echo "$QUERY_STRING" | psql -v ON_ERROR_STOP=1`,
				].join(';'),
			],
			logging: fireLensLogDriver,
			readonlyRootFilesystem: true,
		});
		vacuum.addMountPoints({
			containerPath: tokenDirectory,
			sourceVolume: tokenVolume.name,
			readOnly: true,
		});
		vacuum.addContainerDependencies({
			container: tokenGenerator,
			condition: ContainerDependencyCondition.SUCCESS,
		});

		const firelensLogRouter = this.addFirelensLogRouter(`${id}Firelens`, {
			image: Images.devxLogs,
			logging: LogDrivers.awsLogs({
				streamPrefix: [stack, stage, app].join('/'),
				logRetention: RetentionDays.ONE_DAY,
			}),
			environment: {
				STACK: stack,
				STAGE: stage,
				APP: app,
				GU_REPO: 'guardian/service-catalogue',
				TASK_NAME: name,
			},
			firelensConfig: {
				type: FirelensLogRouterType.FLUENTBIT,
			},
			readonlyRootFilesystem: true,
		});

		// The log router writes its generated configuration to /init.
		const firelensVolume = { name: 'firelens-volume' };
		this.addVolume(firelensVolume);
		firelensLogRouter.addMountPoints({
			containerPath: '/init',
			sourceVolume: firelensVolume.name,
			readOnly: false,
		});

		this.addToTaskRolePolicy(logShippingPolicy);
		guardDutyImagePullPolicies().forEach((policy) =>
			this.addToExecutionRolePolicy(policy),
		);
		// Only as `maintenance`: without a user, this would be the database's master user.
		db.grantConnect(this.taskRole, user);

		this.name = name;
	}
}

export function validateTableName(name: string): string {
	if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
		throw new Error(`Invalid table name: ${name}`);
	}
	return name;
}

export interface RefreshMaterializedViewTaskProps extends Omit<
	MaintenanceTaskProps,
	'queryString'
> {
	/**
	 * The materialized views to refresh, in order.
	 */
	views: string[];
}

/**
 * Refreshes one or more materialized views.
 */
export class RefreshMaterializedViewTask extends MaintenanceTask {
	constructor(
		scope: GuStack,
		id: string,
		props: RefreshMaterializedViewTaskProps,
	) {
		const { views, ...rest } = props;
		super(scope, id, {
			...rest,
			queryString: views
				.map(validateTableName)
				.map((view) => `REFRESH MATERIALIZED VIEW ${view}`)
				.join('; '),
		});
	}
}

export interface NonBlockingVacuumTaskProps extends Omit<
	MaintenanceTaskProps,
	'queryString'
> {
	/**
	 * The tables to run `VACUUM (ANALYZE, TRUNCATE FALSE)` on.
	 */
	tables: string[];
}

export class NonBlockingVacuumTask extends MaintenanceTask {
	constructor(scope: GuStack, id: string, props: NonBlockingVacuumTaskProps) {
		const { tables, ...rest } = props;
		super(scope, id, {
			...rest,
			queryString: tables
				.map(validateTableName)
				.map((table) => `VACUUM (ANALYZE, TRUNCATE FALSE) ${table}`)
				.join('; '),
		});
	}
}
