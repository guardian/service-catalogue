import { validateTableName } from './maintenance-task';

describe('validateTableName', () => {
	it.each(['aws_s3_bucket', 'aws_ec2_instance', 'cloudflare_zone'])(
		'accepts the valid table name %s',
		(tableName: string) => {
			expect(() => validateTableName(tableName)).not.toThrow();
		},
	);

	it.each([
		'',
		'aws_s3_bucket!',
		' aws_s3_bucket',
		'aws-s3-bucket',
		'-- injection',
		'123table',
		'table-name',
		'table name',
		'table$name',
		'table;name',
	])('rejects the invalid table name %s', (tableName: string) => {
		expect(() => validateTableName(tableName)).toThrow();
	});
});
