# CloudQuery

Following the [ADR(/proposal)](../ADR/02-cloudquery.md),
and since PRs [#202](https://github.com/guardian/service-catalogue/pull/202) and [#212](https://github.com/guardian/service-catalogue/pull/212),
this repository can be viewed as a set of CloudQuery configuration.

## Implementation

We are using CloudQuery to collect data from:

- AWS
- GitHub
- Fastly
- Galaxies of the Guardian
- Image packages

As it is relatively easy collect data with CloudQuery, we have, largely, opted to collect _all_ the data.
By collecting this extra data, we enable others to answer their questions. For example:

- Which of our EC2 apps still have port 22 open?
- Which of our S3 buckets are publicly available?
- I'm having trouble with a particular AWS service, who else is using it?
- How many break-glass users do we have?

We have implemented CloudQuery to run on AWS ECS,
writing data to [Postgres](https://www.cloudquery.io/docs/plugins/destinations/postgresql/overview).
This is all [defined using GuCDK](../packages/cdk/lib/cloudquery/index.ts).

We have more interest in some data sources than others.
For example, we'd like to know more about AWS Lambdas across the estate than AWS Elastic Beanstalk deployments.
For this reason, we have a number of ECS tasks, each running on their own schedule.

### Postgres

Each ECS task authenticates with Postgres using the root ("postgres") user, using the secret stored in Secrets Manager.

This isn't ideal, as the root user has the ability to control everything in the database and the password is a long-lived secret.
Ideally, we'd instead authenticate with Postgres using [IAM Authentication](https://repost.aws/knowledge-center/rds-postgresql-connect-using-iam).

However this isn't currently practical, as the tokens generated from RDS IAM auth last for maximum 15 minutes, but some Cloudquery jobs
take more than 15 minutes to run, and we must generate and provide the token when the Cloudquery job starts, not at the moment when it
opens a connection to the database. See [this PR](https://github.com/guardian/service-catalogue/pull/220) for a discussion of
some of the problems.

### Grafana

We're using [Grafana](https://metrics.gutools.co.uk/) to create dashboards, joining data across the above sources.
We have connected Grafana with _read-only access_ to the Postgres database.

Unfortunately, Grafana does not support IAM authentication.
We have manually created a user for Grafana with static credentials:

```sql
-- Create users for Grafana CODE and PROD, with readonly access.
-- See https://grafana.com/docs/grafana/latest/datasources/postgres/#database-user-permissions-important

-- Unfortunately Grafana does not support RDS IAM authentication.
-- See https://github.com/grafana/grafana/discussions/48170
CREATE USER grafanareadercode WITH PASSWORD 'REDACTED';
GRANT USAGE ON SCHEMA public TO grafanareadercode;

CREATE USER grafanareaderprod WITH PASSWORD 'REDACTED';
GRANT USAGE ON SCHEMA public TO grafanareaderprod;

-- Provide Grafana with access to any new tables and views as soon as they're created.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO grafanareadercode;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO grafanareaderprod;
```

## API Key
We use a separate API key per each environment, storing them in [AWS Secrets Manager](../packages/cdk/lib/cloudquery/api-key.ts).

### Rotating
To use paid plugins, such as the [AWS plugin](https://hub.cloudquery.io/plugins/source/cloudquery/aws/latest/docs), an API key must be used. 
We typically set the API key to expire every year[^1].

To rotate it:
1. [Generate a new API key](https://docs.cloudquery.io/docs/managing-cloudquery/deployments/generate-api-key) for CODE (naming scheme is typically `service-catalogue-<STAGE>-exp-<MONTH>-<YEAR>`)
2. Update the value in [AWS Secrets Manager](https://eu-west-1.console.aws.amazon.com/secretsmanager/secret?name=%2FCODE%2Fdeploy%2Fservice-catalogue%2Fcloudquery-api-key&region=eu-west-1)
3. [Run an ECS task](../packages/cli/README.md) to verify CODE still works:

    ```bash
    npm -w cli start -- run-task --stage CODE --name AwsOrgWideS3
    ```

4. [Generate a new API key](https://docs.cloudquery.io/docs/managing-cloudquery/deployments/generate-api-key) for PROD
5. Update the value in [AWS Secrets Manager](https://eu-west-1.console.aws.amazon.com/secretsmanager/secret?name=%2FPROD%2Fdeploy%2Fservice-catalogue%2Fcloudquery-api-key&region=eu-west-1)
6. The following day, provided CloudQuery successfully synced data, remove the old API keys from CloudQuery.

## GitHub App
CloudQuery authenticates with GitHub as a GitHub App. GitHub Apps have separate concepts of ownership and installation.

- **Ownership** is about who manages the app. Our app, `com-gu-service-catalogue-ent-<STAGE>`, is owned by the enterprise, so only enterprise users can change its settings, such as its requested permissions, private key or client secret.
- **Installation** is about what permissions the app has been granted. When an app is installed on a target, such as an organisation or a repo, the application owner is given permissions to perform operations on that target. The service catalogue app is installed on the guardian org and on the enterprise, which gives it read access to several org and enterprise APIs. This is how cloudquery authenticates the github API calls it needs to make to collect data.

The credentials are stored in AWS Secrets Manager at `/<STAGE>/deploy/service-catalogue/github-credentials`, as JSON with these keys:

- `app-id` and `private-key` (base64 encoded) are used on all API calls and enable cloudquery to act as the service catalogue app.
- `org-installation-id` is used by tasks that collect organisation data (most of them).
- `enterprise-installation-id` is used by tasks that collect enterprise data.

Each task uses a single installation, so it collects either organisation data or enterprise data, not both.
See [the CDK](../packages/cdk/lib/cloudquery/index.ts) for which installation each task uses.

### How to update permissions

If we want to collect data for a table for which we don't have permissions yet, the process to add the missing permissions is as follows. An enterprise owner needs to update the requested permissions in the configuration of the GitHub app. Once this is saved, enterprise owners and org owners will receive requests to approve the new permissions for their installation of the app. Once these are approved, service catalogue should now be able to access the data.

[^1]: You should receive an email from CloudQuery reminding you to rotate the key. We've also created a repeated event in calendar.
