import { Aws, CfnOutput, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';

export interface ViewCounterStackProps extends StackProps {
	/** Amplify Gen 3 app name, as set in amplify.jsonc. */
	appName: string;
}

/**
 * Storage for the post view counter, plus an execution role for each Amplify
 * environment.
 *
 * Why own the roles: the roles Amplify creates carry PowerUserAccess, and
 * `npm ci` plus `npm run build` run with the role's full permissions in every
 * mode. On a public repo that builds pull requests, a hostile dependency or PR
 * would get most of the account. These roles allow only what the site needs.
 */
export class ViewCounterStack extends Stack {
	constructor(scope: Construct, id: string, props: ViewCounterStackProps) {
		super(scope, id, props);

		const { appName } = props;

		// One item per post: { slug: "write-your-mcps-in-rust", views: 123 }.
		// RETAIN because view counts are the only thing here that can't be
		// rebuilt from git.
		const table = new dynamodb.TableV2(this, 'PageViews', {
			tableName: `${appName}-page-views`,
			partitionKey: { name: 'slug', type: dynamodb.AttributeType.STRING },
			billing: dynamodb.Billing.onDemand(),
			pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
			removalPolicy: RemovalPolicy.RETAIN,
		});

		const production = this.environmentRole(appName, 'production');
		const preview = this.environmentRole(appName, 'preview');

		// Only production counts views. /api/track/ increments with UpdateItem
		// ADD, /dashboard/ lists with Scan. Preview builds never touch the table.
		production.addToPolicy(
			new iam.PolicyStatement({
				sid: 'CountViews',
				actions: ['dynamodb:UpdateItem', 'dynamodb:Scan'],
				resources: [table.tableArn],
			}),
		);

		new CfnOutput(this, 'TableName', { value: table.tableName });
		new CfnOutput(this, 'ProductionRoleArn', { value: production.roleArn });
		new CfnOutput(this, 'PreviewRoleArn', { value: preview.roleArn });
	}

	/** A role that only one environment of this app can assume, allowed to write its own logs. */
	private environmentRole(appName: string, environmentName: string): iam.Role {
		// Amplify sets aws:SourceAccount and aws:SourceArn when it assumes the
		// role, so this trust admits only the named environment of this app.
		const environmentArn = `arn:${Aws.PARTITION}:amplifygen3:${this.region}:${this.account}:app/${appName}/environment/${environmentName}`;
		const id = `${environmentName[0]!.toUpperCase()}${environmentName.slice(1)}EnvironmentRole`;

		const role = new iam.Role(this, id, {
			description: `Execution role for the ${appName} Amplify ${environmentName} environment`,
			assumedBy: new iam.PrincipalWithConditions(new iam.ServicePrincipal('amplifygen3.amazonaws.com'), {
				StringEquals: { 'aws:SourceAccount': this.account },
				ArnLike: { 'aws:SourceArn': environmentArn },
			}),
		});

		// Runtime logs go to /aws/amplifygen3/<app>/<env>/runtime-logs.local.
		// A session policy can only narrow a role, so a custom role must allow this.
		role.addToPolicy(
			new iam.PolicyStatement({
				sid: 'WriteOwnLogs',
				actions: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents', 'logs:DescribeLogStreams'],
				resources: [
					`arn:${Aws.PARTITION}:logs:${this.region}:${this.account}:log-group:/aws/amplifygen3/${appName}/${environmentName}/*`,
				],
			}),
		);

		return role;
	}
}
