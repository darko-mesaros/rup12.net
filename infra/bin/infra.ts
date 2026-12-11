import { App } from 'aws-cdk-lib';
import { ViewCounterStack } from '../lib/view-counter-stack';

const app = new App();

new ViewCounterStack(app, 'Rup12ViewCounter', {
	// Account comes from the CLI credentials, so no account ID lives in this public repo.
	env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-west-2' },
	description: 'rup12.net page view counter table and Amplify environment roles',
	appName: 'rup12',
});
