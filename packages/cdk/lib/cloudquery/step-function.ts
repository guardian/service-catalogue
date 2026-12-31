import type { GuStack } from '@guardian/cdk/lib/constructs/core';
import type { GuSecurityGroup } from '@guardian/cdk/lib/constructs/ec2';
import { Arn, Aws, Fn } from 'aws-cdk-lib';
import type { ISecurityGroup } from 'aws-cdk-lib/aws-ec2';
import type { Cluster } from 'aws-cdk-lib/aws-ecs';
import type { Schedule } from 'aws-cdk-lib/aws-events';
import { Rule } from 'aws-cdk-lib/aws-events';
import { SfnStateMachine } from 'aws-cdk-lib/aws-events-targets';
import { Effect, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import {
	Choice,
	Condition,
	CustomState,
	DefinitionBody,
	Fail,
	StateMachine,
	Succeed,
} from 'aws-cdk-lib/aws-stepfunctions';
import { Construct } from 'constructs';
import type { MaintenanceTask } from './maintenance-task';
import type { CloudqueryTask } from './task';

/**
 * Anything that can be run as a step: a CloudQuery sync, or a maintenance task.
 */
export type StepTask = CloudqueryTask | MaintenanceTask;

export interface CloudqueryStepFunctionProps {
	/**
	 * The name of the state machine.
	 */
	name: string;

	cluster: Cluster;

	/**
	 * The tasks to run, in order.
	 * Each is a regular task definition, so can also be run individually, e.g. via the CLI.
	 */
	tasks: StepTask[];

	schedule: Schedule;

	/**
	 * When false, the schedule is created but disabled.
	 */
	enabled: boolean;

	dbAccess: GuSecurityGroup;
	additionalSecurityGroups?: ISecurityGroup[];

	/**
	 * The number of times each task is attempted, including the first attempt.
	 * @default 2
	 */
	maxAttempts?: number;
}

/**
 * Runs CloudQuery tasks one after another, rather than relying on staggered schedules.
 *
 * A failing task does not prevent the following tasks from running,
 * but does cause the overall execution to fail once all tasks have been attempted.
 */
export class CloudqueryStepFunction extends StateMachine {
	constructor(scope: GuStack, id: string, props: CloudqueryStepFunctionProps) {
		const {
			name,
			cluster,
			tasks,
			schedule,
			enabled,
			dbAccess,
			additionalSecurityGroups = [],
			maxAttempts = 2,
		} = props;

		/*
		These are CustomStates rather than EcsRunTask. The latter renders the list of subnets,
		which is only known at deploy time, using a CloudFormation custom resource.
		That brings a Lambda, and an asset parameter that must be supplied when deploying the stack.

		Instead, the subnets are joined into a string, and split back into a list when the state runs.
		*/
		const securityGroupIds = [dbAccess, ...additionalSecurityGroups].map(
			(group) => group.securityGroupId,
		);
		const subnetIds = Fn.join(
			',',
			cluster.vpc.privateSubnets.map((subnet) => subnet.subnetId),
		);

		const stateScope = new Construct(scope, `${id}-States`);

		const [first, ...rest] = tasks.map(
			(task) =>
				new CustomState(stateScope, task.name, {
					stateJson: {
						Type: 'Task',
						Resource: `arn:${Aws.PARTITION}:states:::ecs:runTask.sync`,
						Parameters: {
							Cluster: cluster.clusterArn,
							TaskDefinition: task.taskDefinitionArn,
							LaunchType: 'FARGATE',
							PropagateTags: 'TASK_DEFINITION',
							NetworkConfiguration: {
								AwsvpcConfiguration: {
									'Subnets.$': `States.StringSplit('${subnetIds}', ',')`,
									SecurityGroups: securityGroupIds,
								},
							},
						},
						ResultPath: null,
					},
				}),
		);

		if (!first) {
			throw new Error(`${name} needs at least one task`);
		}

		const failed = new Fail(stateScope, 'Failed', {
			stateName: 'One or more tasks failed',
		});
		const succeeded = new Succeed(stateScope, 'Succeeded', {
			stateName: 'All tasks succeeded',
		});
		const outcome = new Choice(stateScope, 'Outcome', {
			stateName: 'Check outcome',
		})
			.when(Condition.isPresent('$.errors'), failed)
			.otherwise(succeeded);

		const states = [first, ...rest];
		states.forEach((state, index) => {
			const next = states[index + 1] ?? outcome;
			state.next(next);
			// Step Functions' maxAttempts counts retries, not the first attempt.
			state.addRetry({
				errors: ['States.ALL'],
				maxAttempts: Math.max(maxAttempts - 1, 0),
			});
			// Record the failure, and carry on with the next task, preserving previous behaviour.
			state.addCatch(next, {
				resultPath: `$.errors.${tasks[index]?.name}`,
			});
		});

		super(scope, id, {
			stateMachineName: `${name}-${scope.stage}`,
			definitionBody: DefinitionBody.fromChainable(first),
		});

		tasks.forEach((task) => {
			this.addToRolePolicy(
				new PolicyStatement({
					effect: Effect.ALLOW,
					actions: ['ecs:RunTask'],
					resources: [
						Arn.format(
							{
								service: 'ecs',
								resource: 'task-definition',
								resourceName: `${task.family}:*`,
							},
							scope,
						),
					],
				}),
			);
			this.addToRolePolicy(
				new PolicyStatement({
					effect: Effect.ALLOW,
					actions: ['iam:PassRole'],
					resources: [
						task.taskRole.roleArn,
						...(task.executionRole ? [task.executionRole.roleArn] : []),
					],
				}),
			);
		});

		this.addToRolePolicy(
			new PolicyStatement({
				effect: Effect.ALLOW,
				actions: ['ecs:StopTask', 'ecs:DescribeTasks'],
				resources: ['*'],
			}),
		);

		this.addToRolePolicy(
			new PolicyStatement({
				effect: Effect.ALLOW,
				actions: ['ecs:TagResource'],
				resources: [
					Arn.format(
						{
							service: 'ecs',
							resource: 'task',
							resourceName: `${cluster.clusterName}/*`,
						},
						scope,
					),
				],
				conditions: {
					StringEquals: { 'ecs:CreateAction': 'RunTask' },
				},
			}),
		);

		// Required to wait for the task to complete, see https://docs.aws.amazon.com/step-functions/latest/dg/ecs-iam.html
		this.addToRolePolicy(
			new PolicyStatement({
				effect: Effect.ALLOW,
				actions: ['events:PutTargets', 'events:PutRule', 'events:DescribeRule'],
				resources: [
					Arn.format(
						{
							service: 'events',
							resource: 'rule',
							resourceName: 'StepFunctionsGetEventsForECSTaskRule',
						},
						scope,
					),
				],
			}),
		);

		new Rule(scope, `${id}-Schedule`, {
			schedule,
			enabled,
			targets: [new SfnStateMachine(this)],
		});
	}
}
