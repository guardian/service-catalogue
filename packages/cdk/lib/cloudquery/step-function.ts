import type { GuStack } from '@guardian/cdk/lib/constructs/core';
import type { GuSecurityGroup } from '@guardian/cdk/lib/constructs/ec2';
import type { ISecurityGroup } from 'aws-cdk-lib/aws-ec2';
import type { Cluster } from 'aws-cdk-lib/aws-ecs';
import { PropagatedTagSource } from 'aws-cdk-lib/aws-ecs';
import type { Schedule } from 'aws-cdk-lib/aws-events';
import { Rule } from 'aws-cdk-lib/aws-events';
import { SfnStateMachine } from 'aws-cdk-lib/aws-events-targets';
import {
	Choice,
	Condition,
	DefinitionBody,
	Fail,
	IntegrationPattern,
	JsonPath,
	StateMachine,
	Succeed,
} from 'aws-cdk-lib/aws-stepfunctions';
import {
	EcsFargateLaunchTarget,
	EcsRunTask,
} from 'aws-cdk-lib/aws-stepfunctions-tasks';
import type { CloudqueryTask } from './task';

export interface CloudqueryStepFunctionProps {
	/**
	 * The name of the state machine.
	 */
	name: string;

	cluster: Cluster;

	/**
	 * The tasks to run, in order.
	 * Each is a regular CloudQuery task definition, so can also be run individually, e.g. via the CLI.
	 */
	tasks: CloudqueryTask[];

	schedule: Schedule;

	/**
	 * When false, the schedule is created but disabled.
	 */
	enabled: boolean;

	dbAccess: GuSecurityGroup;
	additionalSecurityGroups?: ISecurityGroup[];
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
		} = props;

		const [first, ...rest] = tasks.map(
			(task) =>
				new EcsRunTask(scope, `${id}-${task.name}`, {
					stateName: task.name,
					cluster,
					taskDefinition: task,
					launchTarget: new EcsFargateLaunchTarget(),
					subnets: { subnets: cluster.vpc.privateSubnets },
					securityGroups: [dbAccess, ...additionalSecurityGroups],
					propagatedTagSource: PropagatedTagSource.TASK_DEFINITION,
					integrationPattern: IntegrationPattern.RUN_JOB,
					resultPath: JsonPath.DISCARD,
				}),
		);

		if (!first) {
			throw new Error(`${name} needs at least one task`);
		}

		const failed = new Fail(scope, `${id}-Failed`, {
			stateName: 'One or more tasks failed',
		});
		const succeeded = new Succeed(scope, `${id}-Succeeded`, {
			stateName: 'All tasks succeeded',
		});
		const outcome = new Choice(scope, `${id}-Outcome`, {
			stateName: 'Check outcome',
		})
			.when(Condition.isPresent('$.errors'), failed)
			.otherwise(succeeded);

		const states = [first, ...rest];
		states.forEach((state, index) => {
			const next = states[index + 1] ?? outcome;
			state.next(next);
			// Record the failure, and carry on with the next task, preserving previous behaviour.
			state.addCatch(next, {
				resultPath: `$.errors.${tasks[index]?.name}`,
			});
		});

		super(scope, id, {
			stateMachineName: `${name}-${scope.stage}`,
			definitionBody: DefinitionBody.fromChainable(first),
		});

		new Rule(scope, `${id}-Schedule`, {
			schedule,
			enabled,
			targets: [new SfnStateMachine(this)],
		});
	}
}
