# Troubleshooting

This page covers common problems with deploying and running Azure IPAM. Each entry describes the symptoms, how to confirm the cause and how to fix it. If your problem isn't listed, [report an issue](https://github.com/Azure/ipam/issues/new?template=bug_report.yml). When an error in the logs doesn't tell you enough on its own, [Diagnostic Logging](#diagnostic-logging) adds detail to what Azure IPAM logs.

The Azure PowerShell and Azure CLI commands on this page assume you're signed in to the cloud and subscription where Azure IPAM is deployed. See [Authenticate to Azure PowerShell](/deployment/README.md#authenticate-to-azure-powershell) and [Authenticate to Azure CLI](/deployment/README.md#authenticate-to-azure-cli).

## Diagnostic Logging

When Azure IPAM logs an error with a traceback, the traceback shows where the error happened. Diagnostic logging adds the value of each variable at every step of the traceback, which usually shows what Azure IPAM was working on when it failed. It changes how much detail each error includes, not which messages are logged.

Diagnostic logging is off by default, because those values can include sensitive data, such as the access token of the user whose request failed. Turn it on only while you're troubleshooting, and turn it off when you've finished. While it's on, Azure IPAM logs a warning each time it starts as a reminder.

> **WARNING:** With diagnostic logging on, variable values are written to the Application Log, to the engine's log file and to the Log Analytics workspace your deployment sends its logs to, where they're kept for the workspace's retention period. Only share logs collected with diagnostic logging on with people you'd trust with that data.

Diagnostic logging is controlled by the `IPAM_DIAGNOSTIC_LOGGING` app setting. Set it to `true` to turn diagnostic logging on, and remove it to turn diagnostic logging off. Changing an app setting restarts Azure IPAM, so the change takes effect straight away.

### Turn Diagnostic Logging On or Off

#### Azure Portal

1. Navigate to your Azure IPAM **App Service** or **Function App** → **Settings** → **Environment variables** → **App settings**.
2. To turn diagnostic logging on, select **Add**, enter `IPAM_DIAGNOSTIC_LOGGING` as the **Name** and `true` as the **Value**, then select **Apply**.

   ![Diagnostic Logging App Setting](./images/diagnostic_logging_app_setting_add.png)
   ![Diagnostic Logging App Setting](./images/diagnostic_logging_app_setting.png)

3. To turn diagnostic logging off, select the delete icon next to `IPAM_DIAGNOSTIC_LOGGING`.
4. Select **Apply**, then confirm the restart.

#### Azure PowerShell

Turn diagnostic logging on:

```powershell
# Use your Function App's name for a Function App deployment
$resourceGroupName = "<your-ipam-rg>"
$appName = "<your-ipam-app>"

# Set-AzWebApp replaces every app setting, so start from the current ones
$settings = @{}
(Get-AzWebApp -ResourceGroupName $resourceGroupName -Name $appName).SiteConfig.AppSettings | ForEach-Object { $settings[$_.Name] = $_.Value }

$settings["IPAM_DIAGNOSTIC_LOGGING"] = "true"

Set-AzWebApp -ResourceGroupName $resourceGroupName -Name $appName -AppSettings $settings | Out-Null
```

Turn diagnostic logging off:

```powershell
# Use your Function App's name for a Function App deployment
$resourceGroupName = "<your-ipam-rg>"
$appName = "<your-ipam-app>"

# Set-AzWebApp replaces every app setting, so start from the current ones
$settings = @{}
(Get-AzWebApp -ResourceGroupName $resourceGroupName -Name $appName).SiteConfig.AppSettings | ForEach-Object { $settings[$_.Name] = $_.Value }

$settings.Remove("IPAM_DIAGNOSTIC_LOGGING")

Set-AzWebApp -ResourceGroupName $resourceGroupName -Name $appName -AppSettings $settings | Out-Null
```

#### Azure CLI

Turn diagnostic logging on:

```bash
# App Service
az webapp config appsettings set --resource-group "<your-ipam-rg>" --name "<your-ipam-app>" --settings IPAM_DIAGNOSTIC_LOGGING=true --output none

# Function App
az functionapp config appsettings set --resource-group "<your-ipam-rg>" --name "<your-ipam-app>" --settings IPAM_DIAGNOSTIC_LOGGING=true --output none
```

Turn diagnostic logging off:

```bash
# App Service
az webapp config appsettings delete --resource-group "<your-ipam-rg>" --name "<your-ipam-app>" --setting-names IPAM_DIAGNOSTIC_LOGGING --output none

# Function App
az functionapp config appsettings delete --resource-group "<your-ipam-rg>" --name "<your-ipam-app>" --setting-names IPAM_DIAGNOSTIC_LOGGING --output none
```

## New-AzRoleAssignment (Failed)

### Symptoms

Deploying Azure IPAM fails with an error similar to the following:

![New-AzRoleAssignment Failure](./images/new_az_role_assignment_error.png)

If the deployment finished without the Engine's **Reader** role assignment, Azure IPAM then shows the symptoms described in [Access Denied (Engine Reader Role)](#access-denied-engine-reader-role).

### Verify

The deployment assigns the Engine's service principal the **Reader** role on the [Root Management Group](https://learn.microsoft.com/azure/governance/management-groups/overview#root-management-group-for-each-directory), which needs permission to create role assignments there. To check your access, open **Management groups** in the Azure portal.

If you can't select **Tenant Root Group**, you don't have access to it at all.

![Cannot Select Tenant Root Group](./images/cannot_click_tenant_root_group.png)

Otherwise, select **Tenant Root Group** → **Access control (IAM)** → **View my access** to see the roles assigned to you.

![Insufficient Tenant Root Group Permissions](./images/tenant_root_group_permissions.png)

In this example, the user only has the **Reader** role, which can't create role assignments.

### Resolve

Ask your Azure administrator for one of the following roles on the Root Management Group:

- [Owner](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#owner)
- [User Access Administrator](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#user-access-administrator)
- [Role Based Access Control Administrator](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#role-based-access-control-administrator)
- A [custom role](https://learn.microsoft.com/azure/role-based-access-control/custom-roles) that allows `Microsoft.Authorization/roleAssignments/write`

### Notes

For everything a deployment needs, see [Prerequisites](/deployment/README.md#prerequisites) in the deployment guide.

## New-MgOauth2PermissionGrant (Failed)

### Symptoms

Deploying Azure IPAM fails with an error similar to the following:

![New-MgOauth2PermissionGrant Failure](./images/new_mg_oauth2_permission_grant_error.png)

When you first sign in to Azure IPAM, you're asked to consent to the permissions it requests.

![Permissions Requested](./images/permissions_requested.png)

### Verify

Creating the Azure IPAM [app registrations](https://learn.microsoft.com/entra/identity-platform/app-objects-and-service-principals#application-registration) and [granting admin consent](https://learn.microsoft.com/entra/identity/enterprise-apps/grant-admin-consent?pivots=portal) for their API permissions needs one of the Microsoft Entra roles listed in the deployment [Prerequisites](/deployment/README.md#prerequisites): Cloud Application Administrator, Application Administrator or Global Administrator.

In Microsoft Entra ID, open your user and check its [assigned roles](https://learn.microsoft.com/entra/identity/role-based-access-control/manage-roles-portal).

![Global Admin Missing](./images/global_admin_role_missing.png)

In this example, the user has none of those roles.

### Resolve

Ask your Microsoft Entra administrator for one of those roles.

If different teams in your organization manage Microsoft Entra ID and Azure infrastructure, use the two-part deployment instead. Someone with one of those roles creates the app registrations, then gives the generated `main.parameters.json` file to the team deploying the infrastructure:

1. [Azure Identities (Only) Deployment](/deployment/README.md#azure-identities-only-deployment)
2. [Infrastructure Stack (Only) Deployment](/deployment/README.md#infrastructure-stack-only-deployment)

### Notes

For everything a deployment needs, see [Prerequisites](/deployment/README.md#prerequisites) in the deployment guide.

## DisableKeyBasedMetadataWriteAccess (Cosmos DB)

### Symptoms

This only affects Azure IPAM versions earlier than v3.0.0. You see one or more of the following:

- Spaces, Blocks, virtual networks, subnets and endpoints fail to load
- In the browser's developer tools, requests to `me` return HTTP 502

![Data Fails To Load and HTTP 502 Responses](./images/fail_to_load_me_502.png)

- An error in the Application Log for the App Service stating *Operation '...' on resource '...' is not allowed through Azure Cosmos DB endpoint*

![Cosmos DB Not Allowed Through Endpoint](./images/cosmos_db_not_allowed.png)

### Verify

Check whether `DisableKeyBasedMetadataWriteAccess` is set on the Cosmos DB account.

#### Azure PowerShell

```powershell
Get-AzCosmosDBAccount -ResourceGroupName "<your-ipam-rg>" -Name "<your-ipam-cosmos>"
```

![disableKeyBasedMetadataWriteAccess Azure PowerShell](./images/disableKeyBasedMetadataWriteAccess_powershell.png)

#### Azure CLI

```bash
az cosmosdb show --resource-group "<your-ipam-rg>" --name "<your-ipam-cosmos>"
```

![disableKeyBasedMetadataWriteAccess Azure CLI](./images/disableKeyBasedMetadataWriteAccess_cli.png)

### Resolve

Set `DisableKeyBasedMetadataWriteAccess` to `false`.

#### Azure PowerShell

```powershell
Update-AzCosmosDBAccount -ResourceGroupName "<your-ipam-rg>" -Name "<your-ipam-cosmos>" -DisableKeyBasedMetadataWriteAccess $false
```

#### Azure CLI

```bash
az cosmosdb update --resource-group "<your-ipam-rg>" --name "<your-ipam-cosmos>" --disable-key-based-metadata-write-access false
```

### Notes

An [Azure Policy](https://learn.microsoft.com/azure/governance/policy/overview) may have set it. See *Azure Cosmos DB key based metadata write access should be disabled* in the [Azure Policy built-in definitions for Azure Cosmos DB](https://learn.microsoft.com/azure/cosmos-db/policy-reference#azure-cosmos-db). You may need to ask your policy administrator for an exemption for Azure IPAM.

Azure IPAM v3.0.0 and later use Cosmos DB [role-based access control](https://learn.microsoft.com/azure/cosmos-db/how-to-connect-role-based-access-control) instead of account keys, so this setting doesn't affect them.

## Update Not Applied (ZIP Deploy)

### Symptoms

- An update completes successfully and the App Service restarts, but the application continues to run the previous version
- Fixes known to be present in the ZIP Deploy archive are missing from the running application
- Errors reported before the update continue to appear in the Application Log afterwards, unchanged
- Repeating the update produces the same result

### Verify

This applies to internet-restricted cloud deployments, which run the application directly from a ZIP package instead of building it on the server. The `WEBSITE_RUN_FROM_PACKAGE` app setting is set to `1`, uploaded packages are stored in `/home/data/SitePackages`, and a file named `packagename.txt` records which one is mounted as `/home/site/wwwroot`.

If `packagename.txt` isn't updated during a deployment, the App Service continues to mount the package it names, no matter how many times you redeploy.

Connect to the App Service over SSH and inspect the package directory:

#### SSH

```bash
cat /home/data/SitePackages/packagename.txt; echo
ls -la /home/data/SitePackages/
```

The output looks similar to this:

```text
$ cat /home/data/SitePackages/packagename.txt
20260918213614.zip
$ ls -la /home/data/SitePackages/
total 241149
drwxrwxrwx 2 nobody nogroup     4096 Sep 18 21:36 .
drwxrwxrwx 2 nobody nogroup        0 Aug  4 18:25 ..
-rwxrwxrwx 1 nobody nogroup 52081184 Sep  7 20:33 20260907203226.zip
-rwxrwxrwx 1 nobody nogroup 38584320 Sep  9 22:58 20260909225755.zip
-rwxrwxrwx 1 nobody nogroup 52081184 Sep  9 23:08 20260909230755.zip
-rwxrwxrwx 1 nobody nogroup 52081627 Sep 10 16:39 20260910163920.zip
-rwxrwxrwx 1 nobody nogroup 52091397 Sep 18 21:36 20260918213614.zip
-rwxrwxrwx 1 nobody nogroup       18 Sep 18 21:36 packagename.txt
```

Packages are named for the time they were uploaded, in the form `yyyyMMddHHmmss.zip`. If the name recorded in `packagename.txt` predates your most recent deployment, that deployment didn't take effect. In the example above, `packagename.txt` names the most recent upload, so the latest deployment is the one running.

If `/home/data/SitePackages` doesn't exist, the App Service doesn't run from a package and this issue doesn't apply. When it does, the SSH welcome banner shows `WEBSITE_RUN_FROM_PACKAGE : set`.

Archives produced by Azure IPAM v4.0.0 and later carry a manifest at their root. Where one is present, it identifies the running build directly:

```bash
cat /home/site/wwwroot/build.json
```

For example (the `packages` list is shortened here):

```text
{
  "built": "2026-09-18T21:31:19.4880092Z",
  "app": "4.0.0",
  "python": "3.12",
  "pipPlatform": "manylinux2014_x86_64",
  "glibcCeiling": "2.17",
  "glibcObserved": "2.17",
  "nativeModules": 24,
  "manifestOnly": false,
  "packages": {
    "fastapi-0.141.1": "py3-none-any",
    "azure_identity-1.25.3": "py3-none-any",
    ...
  }
}
```

The `built` timestamp records when the archive was built, so it identifies the archive that's running. This is useful in environments where you can't copy deployment logs off the system. Because the archive is uploaded after it's built, `built` is earlier than the package name in `packagename.txt`. Archives produced before v4.0.0 don't contain this file. For those, compare the name in `packagename.txt` with the time you uploaded the archive.

### Resolve

Redeploy with the Azure IPAM update script, supplying the archive explicitly. Run the following from the `update` folder:

```powershell
# Deploy a Specific Archive to an Existing Deployment
./update.ps1 -AppName "<your-ipam-app>" -ResourceGroupName "<your-ipam-rg>" -ZipFilePath "./ipam.zip"
```

The update script uploads through the ZIP Deploy APIs, which place the package in `/home/data/SitePackages` and update `packagename.txt`. Deployment methods that perform a server-side build write to `/home/site/wwwroot` instead, and that content is hidden beneath the read-only package mount.

Confirm that the active package advanced:

```bash
cat /home/data/SitePackages/packagename.txt
```

To return to an earlier build, redeploy that archive the same way.

### Notes

The five most recently deployed packages are retained as a cache. You can change this with the `SCM_MAX_ZIP_PACKAGE_COUNT` app setting. See the [Environment variables and app settings reference](https://learn.microsoft.com/azure/app-service/reference-app-settings#deployment) for details.

Running directly from a package is only used for internet-restricted clouds, where the App Service can't reach a package index to install the Python dependencies. Deployments in all other clouds build the application on the server and are unaffected by this issue.

Microsoft doesn't support running from a package for Python apps on App Service, because the platform expects its build automation to create the virtual environment. Azure IPAM ships its dependencies inside the archive and adds them to `PYTHONPATH` at startup instead. As a result, `Could not find virtual environment directory /home/site/wwwroot/antenv` appears in the Application Log on every start. This is expected and isn't an error.

## Database Preparation Failed (Update)

### Symptoms

- After an update, Azure IPAM shows *Database preparation failed* instead of loading
- The API returns `503` with *Azure IPAM couldn't prepare its database. An administrator can identify the cause in /api/health and the Application Log.*
- `/api/status` reports `mode` as `upgradeFailed`
- The `schema` check returned by `/api/health` isn't `ok`, stating that the database update failed, with the time, the step and the type of error
- An error in the Application Log stating *Schema convergence to v… failed in step …*, followed by the error and where it occurred

![Database Preparation Failed](./images/database_preparation_failed.png)

### Verify

After an update that changes how data is stored, Azure IPAM converts its existing data before it serves its API again. The `schema` check in `/api/health` reports the progress of that conversion and, if it failed, identifies the step and the type of error. The Application Log contains the full error, which describes what the step couldn't process, such as a stored value in a format it doesn't recognize.

### Resolve

Restart Azure IPAM. When it starts, it retries the update and keeps the work already completed. Deploying a newer release also retries it. Once the update completes, Azure IPAM loads for anyone who has it open, without them reloading the page.

#### Azure PowerShell

```powershell
# Restart Azure IPAM
Restart-AzWebApp -ResourceGroupName "<your-ipam-rg>" -Name "<your-ipam-app>"
```

#### Azure CLI

```bash
# Restart Azure IPAM
az webapp restart --resource-group "<your-ipam-rg>" --name "<your-ipam-app>"
```

If the update fails again with the same error, [report an issue](https://github.com/Azure/ipam/issues/new?template=bug_report.yml) on GitHub and include the error from the Application Log.

### Notes

A temporary error, such as Cosmos DB throttling requests or a brief network interruption, doesn't stop the update. `mode` remains `upgrading`, `/api/health` reports the error and when the next attempt is scheduled, and Azure IPAM retries automatically, waiting longer after each consecutive error, up to five minutes.

While the update runs, `/api/health` reports when it started and when it last reported progress. A large database or a Cosmos DB account with low throughput takes longer, but the update isn't limited to a fixed time.

## Unsupported IPv6 Address Space (Update)

### Symptoms

- A notification titled *Unsupported IPv6 address space detected* appears in the notification center, listing the IPv6 address space
- When Azure IPAM is opened, Spaces and Blocks may appear empty for every user, with an error stating *Internal Server Error*
- API calls whose response includes an External Network with an IPv6 CIDR, such as `GET /api/spaces`, fail with `500` and *Internal Server Error*
- Errors in the Application Log stating *Exception in ASGI application*, followed by `ResponseValidationError` and *Value error, invalid IPv4 network format*

### Verify

Azure IPAM supports IPv4 address space only, and rejects IPv6 when it's entered. Address space stored by an earlier release can still be IPv6, such as a Block with the CIDR `2001:db8::/32`. A request whose response would include an External Network with an IPv6 CIDR fails.

Select the notification in the notification center to see the IPv6 address space. Blocks, External Networks, External Subnets and endpoints are listed by name, with their CIDR or IP address. Reservations are listed only by the Block they're in, since a Reservation's ID is only shown to its creator and to administrators. `GET /api/notifications` returns the same list in the notification's `affectedItems`, with the Space, Block, External Network, External Subnet, endpoint and address of each item (see [Notifications](/api/README.md#notifications)). **Download as CSV** saves it with a column for each.

### Resolve

> **WARNING:** Deleting IPv6 address space permanently deletes all of it present when the deletion runs, including any added since the notification appeared. Everything recorded within each item is deleted with it, including historical Reservations, and Azure IPAM can't undo it. Cosmos DB backs up its data automatically, so data deleted by mistake can be restored into a new Cosmos DB account, as far back as the account's backups go. By default, that's a backup every 4 hours, keeping the latest two. See [Periodic backup and restore](https://learn.microsoft.com/azure/cosmos-db/periodic-backup-restore-introduction) and [Continuous backup with point-in-time restore](https://learn.microsoft.com/azure/cosmos-db/continuous-backup-restore-introduction).

An Azure IPAM administrator can delete it from the notification:

1. In the notification center, select the notification titled *Unsupported IPv6 address space detected*, and read the warning.
2. To keep a copy of the list, select **Download as CSV**.
3. Select **Delete**, then **Delete permanently**.

To delete it through the API instead, make the notification's `resolve` request. The Azure PowerShell example needs PowerShell 7 or later, for `Invoke-RestMethod -Authentication Bearer`, and Azure PowerShell 11.5 or later, for the `-AsSecureString` parameter of `Get-AzAccessToken`.

```powershell
$ipamHost = "<your-ipam-host>"

$accessToken = (Get-AzAccessToken -ResourceUrl "api://<engine-app-id>" -AsSecureString).Token

Invoke-RestMethod `
  -Method Post `
  -Uri "https://$ipamHost/api/notifications/unsupported-address-space/resolve" `
  -Authentication Bearer `
  -Token $accessToken
```

You can also call `POST /api/notifications/{notificationId}/resolve` from the interactive API documentation at `https://<your-ipam-host>/api/docs`, as described in [Using the Swagger UI](/api/README.md#using-the-swagger-ui).

The deletion covers all IPv6 address space present when it runs, one Space at a time. If it stops partway, for example because a Space was modified during it, the Spaces already processed stay that way, and running the deletion again completes it. Once no IPv6 address space remains, the notification clears and Spaces load again. The Application Log records each item deleted as a warning. The CSV lists what the notification showed when you downloaded it. Recreate any address space you still need using IPv4.

### Notes

Deleting a Block, External Network or External Subnet deletes everything recorded within it. A Block with an IPv6 CIDR can still hold settled IPv4 Reservations, as a Block keeps them when its CIDR changes, and they're deleted with it.

Only items whose CIDR or IP address is valid IPv6 are listed, and they're deleted with everything recorded within them. A value that's neither IPv4 nor IPv6, such as one edited directly in Cosmos DB, is left as it is.

Deleting IPv6 address space doesn't change anything in Azure. A virtual network tagged with the ID of a deleted Reservation keeps its tag, and Azure IPAM ignores it.

## SSH Connection Fails (Container Deployments)

### Symptoms

Azure IPAM is deployed as a container, and opening an SSH session to it fails. For example, selecting **SSH** under **Development Tools** for the App Service in the Azure portal reports that the connection was closed, or `az webapp ssh` can't connect.

![App Service SSH](./images/app_service_ssh.png)

![SSH Connection Closed](./images/ssh_connection_closed.png)

### Verify

The Azure IPAM container images run as a non-root user (UID `1001`, GID `0`), and an SSH server can't run under a non-root user. Tools that depend on an SSH server inside the container can't connect:

- **Debian** images (the default) run as a non-root user and no longer include an SSH server starting with v4.0.0
- **RHEL** images have always run as a non-root user, so SSH has never been available in any version, even though earlier versions included an SSH server

Confirm that the App Service is running a container:

#### Azure PowerShell

```powershell
(Get-AzWebApp -ResourceGroupName "<your-ipam-rg>" -Name "<your-ipam-app>").SiteConfig.LinuxFxVersion
```

#### Azure CLI

```bash
az webapp config show --resource-group "<your-ipam-rg>" --name "<your-ipam-app>" --query linuxFxVersion --output tsv
```

A value beginning with `DOCKER|` indicates a container deployment. Function App container deployments also report `DOCKER|` but aren't affected (see the notes below).

### Resolve

Use the shell access provided by your hosting platform. These tools connect through the platform instead of an SSH server inside the container:

| Platform | Command | Reference |
| -------- | ------- | --------- |
| App Service | `az webapp exec --resource-group "<your-ipam-rg>" --name "<your-ipam-app>"` | [Open a container shell](https://learn.microsoft.com/azure/app-service/configure-linux-open-ssh-session?pivots=container-linux) |
| Container Apps | `az containerapp exec --resource-group "<your-ipam-rg>" --name "<your-ipam-container-app>"` | [Connect to a container console](https://learn.microsoft.com/azure/container-apps/container-console) |
| Kubernetes (AKS) | `kubectl exec -it "<pod-name>" -- /bin/bash` | [Get a shell to a running container](https://kubernetes.io/docs/tasks/debug/debug-application/get-shell-running-container/) |
| Docker | `docker exec -it "<container-name>" /bin/bash` | [docker container exec](https://docs.docker.com/reference/cli/docker/container/exec/) |

`az webapp exec` is in preview and needs Azure CLI 2.90.0 or later.

For App Service, you can also open the new terminal in the browser. The **SSH** option under **Development Tools** may still use the legacy connection and fail. Instead, select **Development Tools** → **Advanced Tools** → **Go**, then **SSH** → **Application**, and then **Try the new terminal** at the top of the page. If these steps have changed, see the linked App Service documentation.

![App Service Advanced Tools](./images/app_service_advanced_tools.png)

![Try The New Terminal](./images/kudu_try_new_terminal.png)

![New Terminal Session](./images/new_terminal_session.png)

The shell runs as the same non-root user as Azure IPAM. Where root access is required, Docker accepts `--user 0` on `docker exec`, and Kubernetes can attach an [ephemeral debug container](https://kubernetes.io/docs/tasks/debug/debug-application/debug-running-pod/#ephemeral-container) with `kubectl debug`.

Useful locations inside the container:

| Path                 | Contents                                                                                           |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| `/ipam/app`          | Engine application code                                                                            |
| `/ipam/dist/env.js`  | UI configuration written at startup (`/tmp/dist/env.js` when `/ipam/dist` isn't writable)          |
| `/tmp/logs/ipam.log` | Engine log file, unless overridden with the `IPAM_LOGFILE_LOCATION` environment variable           |

### Notes

Running without root privileges or an SSH server limits what can be reached if the application is ever compromised, and allows the images to run on platforms that require non-root containers.

This only applies to App Service (web app) container deployments. Code deployments (a `linuxFxVersion` beginning with `PYTHON|`) run on the App Service built-in Python image, which provides its own SSH server, so SSH continues to work as before.

Function App container deployments use Microsoft's Azure Functions base image, which runs as root and includes its own SSH server, so SSH continues to work as before. `az webapp exec` doesn't support Function Apps.

The commands above are maintained by each platform. Refer to the linked documentation for current options and requirements.

## Key Vault Reference Not Resolved (App Service)

### Symptoms

One or more of the following, depending on which app setting can't be resolved:

- **`ENGINE_APP_SECRET`:** a notification titled *Azure IPAM's client secret isn't configured* appears in the notification center, and actions that read from Azure fail with an error stating *Azure IPAM's client secret isn't configured. Its Key Vault reference couldn't be resolved.*
- **`ENGINE_APP_ID` or `TENANT_ID`:** signing in to Azure IPAM fails, and each API request made with a token logs an error naming the setting and returns `500` with an error stating *Azure IPAM is unable to validate access tokens due to a configuration issue. Please contact your administrator.*
- **`UI_APP_ID`:** the Azure IPAM interface doesn't load, and its address returns `404 Not Found`, while the API at `/api/docs` still responds
- **`MANAGED_IDENTITY_ID`:** Azure IPAM can't sign in to Cosmos DB, so it shows *Database unavailable* instead of loading, as described in [Database Unavailable](#database-unavailable), and the cause in the Application Log is *No User Assigned or Delegated Managed Identity found for specified ClientId/ResourceId/PrincipalId.*

Each time Azure IPAM starts, before it connects to Cosmos DB, it logs an error to the Application Log naming each app setting whose Key Vault reference couldn't be resolved. It does this even when the problem keeps it from serving:

```text
2026-11-27 22:34:34.941 | ERROR    | app.config_check:log_config_check:113 - Azure IPAM's configuration check failed: Unresolved Key Vault references: MANAGED_IDENTITY_ID.
```

If Azure IPAM is running and you can sign in, the `config` check returned by `/api/health` isn't `ok`, and names each app setting whose Key Vault reference couldn't be resolved.

On the App Service or Function App's **Environment variables** page, an app setting whose **Source** is **Key vault** shows an error.

![Key Vault Reference Error](./images/key_vault_reference_error.png)

### Verify

Azure IPAM reads its identifiers and secret from Key Vault through [Key Vault references](https://learn.microsoft.com/azure/app-service/app-service-key-vault-references) (`ENGINE_APP_SECRET`, `ENGINE_APP_ID`, `UI_APP_ID`, `TENANT_ID` and `MANAGED_IDENTITY_ID`). When a reference can't be resolved, App Service passes the reference text itself to Azure IPAM in place of the value.

#### Azure Portal

Navigate to your Azure IPAM **App Service** or **Function App** → **Settings** → **Environment variables** → **App settings**, and select any setting with an error to see its details.

#### Azure PowerShell

```powershell
$path = "/subscriptions/<subscription-id>/resourceGroups/<your-ipam-rg>/providers/Microsoft.Web/sites/<your-ipam-app>/config/configreferences/appsettings?api-version=2022-03-01"

((Invoke-AzRestMethod -Method GET -Path $path).Content | ConvertFrom-Json).value |
  Select-Object name, @{ Name = "status"; Expression = { $_.properties.status } }, @{ Name = "details"; Expression = { $_.properties.details } }
```

#### Azure CLI

```bash
az rest --method get \
  --url "/subscriptions/<subscription-id>/resourceGroups/<your-ipam-rg>/providers/Microsoft.Web/sites/<your-ipam-app>/config/configreferences/appsettings?api-version=2022-03-01" \
  --query "value[].{setting: name, status: properties.status, details: properties.details}" \
  --output table
```

Every reference should report a status of `Resolved`.

### Resolve

| Status                   | Likely Cause                                                                                    | Resolution                                                                                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AccessToKeyVaultDenied` | The managed identity has lost access, or the Key Vault firewall is blocking App Service          | Assign the Azure IPAM managed identity the **Key Vault Secrets User** role on the Key Vault, and review the Key Vault's **Networking** settings                 |
| `SecretNotFound`         | The secret has been deleted or disabled                                                         | Recover the secret (soft delete keeps it for 90 days) or re-enable it. For `ENGINE-SECRET`, you can also [rotate the secret](/maintenance/README.md#rotate-the-secret) |
| `VaultNotFound`          | The Key Vault has been deleted or renamed                                                       | Recover the Key Vault (soft delete keeps it for 90 days). If it was recreated under a different name, the app settings' Key Vault references need to point to it |

If you've just updated or migrated Azure IPAM and the status is `AccessToKeyVaultDenied`, the role may already be assigned. A new role assignment can take several minutes to take effect, so wait before you continue.

After fixing the cause, select **Pull reference values** on the **Environment variables** page so the references are resolved again, then restart the App Service or Function App so Azure IPAM loads the values.

### Notes

The deployment configures the App Service or Function App to use the Azure IPAM managed identity, rather than a system-assigned identity, to read from Key Vault (the `keyVaultReferenceIdentity` site property). If that property has been changed, the references are resolved with the wrong identity.

## Access Denied (Engine Reader Role)

### Symptoms

- A notification titled *Azure IPAM doesn't have access to Azure* appears in the notification center
- When Azure IPAM is opened, Spaces and Blocks appear empty for every user, with an error stating *Azure IPAM doesn't have permission to read Azure resources. An administrator needs to restore its Reader role.* Administrators' views of subscriptions, virtual networks, subnets and endpoints are empty too, while other users still see the Azure resources they have access to
- Actions that check address space against Azure, such as creating a Reservation or associating virtual networks with a Block, fail with the same error
- Reservations stay waiting even after a matching virtual network has been created and tagged
- Errors in the Application Log for the App Service stating *Azure IPAM can't reach Azure as itself*, and *Azure Resource Graph query failed*, followed by *Access is denied to the requested resource. The user might not have enough permission*
- The `arm` check returned by `/api/health` isn't `ok`, reporting the same error

### Verify

Azure IPAM reads your Azure environment through the Engine's own **Reader** role assignment for administrators, and for its own work such as calculating utilization and checking for overlapping address space. Other users see Azure resources through their own permissions, which is why their views keep working. Check the Engine's role assignment by following [Check Reader Access](/maintenance/README.md#check-reader-access).

### Resolve

Restore the Engine's **Reader** role assignment by following [Restore Reader Access](/maintenance/README.md#restore-reader-access).

### Notes

A deployment where the role assignment was never created shows the same symptoms. See [New-AzRoleAssignment (Failed)](#new-azroleassignment-failed).

If the Engine was given **Reader** on a Management Group other than the Root Management Group (using `-MgmtGroupId`), Azure IPAM never sees resources outside that Management Group. This is expected.

## Database Unavailable

### Symptoms

- Azure IPAM shows *Database unavailable* instead of loading
- The API returns `503` with *Azure IPAM can't access its database. An administrator can identify the cause in /api/health and the Application Log.*
- `/api/status` reports `mode` as `databaseUnavailable`
- The `cosmos` check returned by `/api/health` isn't `ok`, stating *Unable to read from Cosmos DB*, with the HTTP status code when Cosmos DB returned one
- An error in the Application Log stating *Azure IPAM can't access its database, so its API is unavailable. It tries again every minute.*, followed by the cause, logged again each time Azure IPAM tries

![Database Unavailable](./images/database_unavailable.png)

### Verify

Each time Azure IPAM starts, it checks that it can sign in to Cosmos DB and read its database. When it can't, it serves only its interface, `/api/status` and `/api/health`, and checks again every minute. The error in the Application Log ends with the cause, after *Cause:*:

```text
2026-12-14 08:22:40.758 | ERROR    | app.database_check:log_database_unavailable:89 - Azure IPAM can't access its database, so its API is unavailable. It tries again every minute. See https://azure.github.io/ipam/#/troubleshooting/README?id=database-unavailable for help. Cause: ServiceRequestError: Cannot connect to host <your-ipam-cosmos>.documents.azure.com:443 ssl:default [Name or service not known]
```

### Resolve

Match the cause in the Application Log to a row below:

| Cause Contains | Likely Cause | Resolution |
| -------------- | ------------ | ---------- |
| *Request is blocked because principal*, naming an RBAC permission | The managed identity no longer has its Cosmos DB role | See [Access Denied (Cosmos DB Data Role)](#access-denied-cosmos-db-data-role) |
| *This is blocked by your Cosmos DB account firewall settings* | The Cosmos DB account's firewall doesn't allow Azure IPAM | Review the Cosmos DB account's **Networking** settings. See [Configure IP Firewall - Azure Cosmos DB](https://learn.microsoft.com/azure/cosmos-db/how-to-configure-firewall) |
| *Cannot connect to host*, with *Name or service not known* | `COSMOS_URL` doesn't name an existing Cosmos DB account, or the account has been deleted | Check that `COSMOS_URL` matches the **URI** shown on the Cosmos DB account's **Overview** page |
| *No User Assigned or Delegated Managed Identity found* | `MANAGED_IDENTITY_ID` doesn't name a managed identity assigned to the App Service or Function App, usually because its Key Vault reference isn't resolved | See [Key Vault Reference Not Resolved (App Service)](#key-vault-reference-not-resolved-app-service). If it's resolved, check that the Azure IPAM managed identity is still assigned to the App Service or Function App |

Once the cause is fixed, Azure IPAM starts serving at its next check, without a restart, and the interface loads for anyone who has it open. Changing an app setting restarts Azure IPAM, which checks again as it starts.

### Notes

Azure IPAM checks its database only as it starts. If Cosmos DB becomes unavailable while Azure IPAM is serving, requests that need it fail with an error until it's available again.

## Access Denied (Cosmos DB Data Role)

### Symptoms

- Azure IPAM shows *Database unavailable* instead of loading, as described in [Database Unavailable](#database-unavailable)
- The cause in the Application Log is *(Forbidden) Request blocked by Auth*, stating that the principal *does not have required RBAC permissions to perform action [Microsoft.DocumentDB/databaseAccounts/readMetadata]*
- The `cosmos` check returned by `/api/health` states *Unable to read from Cosmos DB (HTTP 403).*

![Cosmos DB Request Blocked](./images/cosmos_db_request_blocked.png)

```text
2026-12-14 08:06:24.726 | ERROR    | app.database_check:log_database_unavailable:89 - Azure IPAM can't access its database, so its API is unavailable. It tries again every minute. See https://azure.github.io/ipam/#/troubleshooting/README?id=database-unavailable for help. Cause: CosmosHttpResponseError: (Forbidden) Request blocked by Auth <your-ipam-cosmos> : Request is blocked because principal [<principal-id>] does not have required RBAC permissions to perform action [Microsoft.DocumentDB/databaseAccounts/readMetadata] on resource [/]. Learn more: https://aka.ms/cosmos-native-rbac.
```

### Verify

Azure IPAM's managed identity reads and writes its data through the **Cosmos DB Built-in Data Contributor** role on the Cosmos DB account. Cosmos DB role assignments are separate from Azure role assignments, so they don't appear on the account's **Access control (IAM)** page. Check that the managed identity still has one.

#### Azure PowerShell

```powershell
# Find the Managed Identity's Principal ID
$principalId = (Get-AzUserAssignedIdentity -ResourceGroupName "<your-ipam-rg>" -Name "<your-ipam-identity>").PrincipalId

# List the Scope of Its Cosmos DB Built-in Data Contributor Assignments
Get-AzCosmosDBSqlRoleAssignment -ResourceGroupName "<your-ipam-rg>" -AccountName "<your-ipam-cosmos>" |
  Where-Object { $_.PrincipalId -eq $principalId -and $_.RoleDefinitionId -like "*/00000000-0000-0000-0000-000000000002" } |
  Select-Object Scope
```

```text
Scope
-----
/subscriptions/<subscription-id>/resourceGroups/<your-ipam-rg>/providers/Microsoft.DocumentDB/databaseAccounts/<your-ipam-cosmos>
```

#### Azure CLI

```bash
# Find the Managed Identity's Principal ID
principalId=$(az identity show --resource-group "<your-ipam-rg>" --name "<your-ipam-identity>" --query principalId --output tsv)

# List the Scope of Its Cosmos DB Built-in Data Contributor Assignments
az cosmosdb sql role assignment list \
  --resource-group "<your-ipam-rg>" \
  --account-name "<your-ipam-cosmos>" \
  --query "[?principalId=='$principalId' && ends_with(roleDefinitionId, '00000000-0000-0000-0000-000000000002')].scope" \
  --output tsv
```

```text
/subscriptions/<subscription-id>/resourceGroups/<your-ipam-rg>/providers/Microsoft.DocumentDB/databaseAccounts/<your-ipam-cosmos>
```

Each command lists the Cosmos DB account, or Azure IPAM's database within it, when the managed identity has the role. If it lists nothing, the role assignment has been removed.

### Resolve

Assign the role to the managed identity again, using the principal ID found above. Azure IPAM checks again every minute, so it starts serving shortly after the role takes effect, without a restart.

#### Azure PowerShell

```powershell
# Assign Cosmos DB Built-in Data Contributor
New-AzCosmosDBSqlRoleAssignment `
  -ResourceGroupName "<your-ipam-rg>" `
  -AccountName "<your-ipam-cosmos>" `
  -RoleDefinitionId "00000000-0000-0000-0000-000000000002" `
  -Scope "/" `
  -PrincipalId $principalId
```

#### Azure CLI

```bash
# Assign Cosmos DB Built-in Data Contributor
az cosmosdb sql role assignment create \
  --resource-group "<your-ipam-rg>" \
  --account-name "<your-ipam-cosmos>" \
  --role-definition-id "00000000-0000-0000-0000-000000000002" \
  --scope "/" \
  --principal-id "$principalId"
```

A scope of `/` covers the whole Cosmos DB account, as the deployment templates assign it.

### Notes

The role assignment can be removed by a cleanup script or policy, or by someone who doesn't recognize it. Deleting and recreating the managed identity has the same effect, as the new identity has a different principal ID.

Deployments created before v3.0.0 connect to Cosmos DB with the account key, so they don't need this role until the update moves them to the managed identity. See [Managed Identity Access](/update/README.md#managed-identity-access).

## Timeouts Reaching Azure (Network)

### Symptoms

- Azure IPAM is slow to load, and Spaces, Blocks, virtual networks, subnets and endpoints then appear empty for every user, with an error stating *Azure IPAM couldn't reach Azure Resource Manager.* or *Azure IPAM couldn't reach Microsoft Entra ID.*
- Actions that read from Azure, such as creating a Reservation or associating virtual networks with a Block, fail with the same error
- If the problem lasts for more than a few minutes, a notification titled *Azure IPAM can't reach Azure* appears in the notification center
- Errors in the Application Log for the App Service stating *Error communicating with Azure*, followed by details of the failed connection to Microsoft Entra ID or Azure Resource Manager
- The `arm` check returned by `/api/health` isn't `ok`, reporting that it timed out or the same error

### Verify

Azure IPAM needs outbound HTTPS (TCP 443) access to Microsoft Entra ID and Azure Resource Manager:

| Azure Cloud          | Microsoft Entra ID                          | Azure Resource Manager                 |
| -------------------- | ------------------------------------------- | -------------------------------------- |
| Azure Public         | `login.microsoftonline.com`                 | `management.azure.com`                 |
| Azure US Government  | `login.microsoftonline.us`                  | `management.usgovcloudapi.net`         |
| Azure China          | `login.chinacloudapi.cn`                    | `management.chinacloudapi.cn`          |
| Azure US Gov Secret  | `login.microsoftonline.microsoft.scloud`    | `management.azure.microsoft.scloud`    |

Open a shell inside Azure IPAM (see [SSH Connection Fails (Container Deployments)](#ssh-connection-fails-container-deployments) for how), and test each endpoint for your cloud:

```bash
python -c "import socket; socket.create_connection(('login.microsoftonline.com', 443), timeout=10); print('OK')"
python -c "import socket; socket.create_connection(('management.azure.com', 443), timeout=10); print('OK')"
```

A `timed out` error points to a firewall problem, and `Name or service not known` to a DNS problem.

### Resolve

Allow outbound HTTPS to the endpoints above through any firewall, network virtual appliance or proxy in the path. With Azure Firewall, the `AzureActiveDirectory` and `AzureResourceManager` [service tags](https://learn.microsoft.com/azure/virtual-network/service-tags-overview) cover them.

If the App Service or Function App uses virtual network integration with custom DNS, make sure those DNS servers can resolve public Azure endpoints.

### Notes

This happens most often in deployments that route all outbound traffic through a virtual network. See [Virtual Network Integration on the Staging Slot](/update/README.md#virtual-network-integration-on-the-staging-slot) in the update guide.

## AADSTS53003 (Engine Blocked by Conditional Access)

### Symptoms

- A notification titled *Conditional Access is blocking Azure IPAM* appears in the notification center
- When Azure IPAM is opened, Spaces and Blocks appear empty for every user, with an error stating *Conditional Access blocked Azure IPAM from signing in to Azure (AADSTS53003).* Administrators' views of virtual networks, subnets and endpoints are empty too. Depending on how the policy is configured, other users' views of Azure resources may also be affected
- Actions that read from Azure, such as creating a Reservation or associating virtual networks with a Block, fail with the same error
- Errors in the Application Log for the App Service stating *Azure IPAM can't reach Azure as itself*, and *Azure authentication failed*, followed by `AADSTS53003` and *Access has been blocked by Conditional Access policies. The access policy does not allow token issuance*
- The `arm` check returned by `/api/health` isn't `ok`, reporting the same error

### Verify

A [Conditional Access policy for workload identities](https://learn.microsoft.com/entra/identity/conditional-access/workload-identity) is blocking the Engine's sign-in.

Navigate to **Microsoft Entra ID** → **Monitoring** → **Sign-in logs** → **Service principal sign-ins**, and filter to the Engine application. Sign-ins are grouped by application, so expand a row with a failed sign-in, select one of the sign-ins listed under it, then select **Conditional Access** to see which policy blocked it.

### Resolve

Ask whoever manages Conditional Access in your organization to do one of the following:

- Exclude the Engine's service principal from the policy, under **Assignments** → **Users or workload identities** → **Exclude**
- If the policy only allows sign-ins from certain locations, add the App Service or Function App's outbound IP addresses (shown under **Networking** → **Outbound addresses**) to a trusted [named location](https://learn.microsoft.com/entra/identity/conditional-access/concept-assignment-network)

### Notes

Changing Conditional Access policies requires the [Conditional Access Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#conditional-access-administrator) or [Security Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#security-administrator) role.

## AADSTS65001 (Engine Consent Missing)

### Symptoms

- A notification titled *Azure IPAM's admin consent is missing* appears in the notification center, once a user who isn't an Azure IPAM administrator has tried to view their Azure resources
- For users who aren't Azure IPAM administrators, views of subscriptions, virtual networks, subnets and endpoints are empty, with an error stating *Azure IPAM is unable to access Azure on your behalf because its admin consent is missing (AADSTS65001). Please contact your administrator.* Spaces and Blocks, and administrators' views of Azure resources, keep working
- Other requests these users make that read from Azure on their behalf, such as listing the virtual networks that can be associated with a Block, fail with the same error
- Errors in the Application Log for the App Service stating *Azure IPAM can't access Azure on behalf of users*, and *Azure authentication failed*, followed by `AADSTS65001` and *The user or administrator has not consented to use the application with ID '...'*
- The `arm` check returned by `/api/health` stays `ok`, because Azure IPAM's own access to Azure isn't affected

### Verify

Azure IPAM reads Azure on behalf of users who aren't Azure IPAM administrators, using the [on-behalf-of flow](https://learn.microsoft.com/entra/identity-platform/v2-oauth2-on-behalf-of-flow), so each user sees only the Azure resources they have access to. That needs [tenant-wide admin consent](https://learn.microsoft.com/entra/identity-platform/v2-oauth2-on-behalf-of-flow#gaining-consent-for-the-middle-tier-application) for the Engine's **user_impersonation** permission on **Azure Service Management**, which the deployment grants. Check that it still exists:

#### Azure Portal

Navigate to **Microsoft Entra ID** → **App registrations** → your Azure IPAM **Engine** application → **API permissions**. Admin consent is missing if the **Status** column for **user_impersonation** is empty rather than showing *Granted for* followed by your tenant's name.

![Engine API Permissions Admin Consent](./images/engine_api_permissions_admin_consent.png)

#### Azure PowerShell

```powershell
$engineAppId = "<engine-app-id>"

# Microsoft Graph's address depends on the cloud you're signed in to
$graphUrl = (Get-AzContext).Environment.ExtendedProperties.MicrosoftGraphUrl

# List the Engine's Admin Consent
$engineSp = Get-AzADServicePrincipal -ApplicationId $engineAppId
$grants = ((Invoke-AzRestMethod -Method GET -Uri "$graphUrl/v1.0/servicePrincipals/$($engineSp.Id)/oauth2PermissionGrants").Content | ConvertFrom-Json).value
$grants | Where-Object consentType -eq "AllPrincipals" | Select-Object @{ Name = "resource"; Expression = { (Get-AzADServicePrincipal -ObjectId $_.resourceId).DisplayName } }, scope
```

#### Azure CLI

```bash
az ad app permission list-grants --id "<engine-app-id>" --show-resource-name --query "[?consentType=='AllPrincipals'].{resource:resourceDisplayName, scope:scope}" --output table
```

Admin consent is missing if nothing is returned. When it's granted, both list `user_impersonation` for `Windows Azure Service Management API`.

If the Engine's service principal is missing too, see [AADSTS7000229 (Engine Service Principal Missing)](#aadsts7000229-engine-service-principal-missing) instead. Deleting the service principal also removes its admin consent, so users who aren't Azure IPAM administrators get this error then too.

### Resolve

Grant admin consent to the Engine app registration again.

#### Azure Portal

On the Engine's **API permissions** page, select **Grant admin consent for** followed by your tenant's name, then select **Yes** ([Grant admin consent in App registrations](https://learn.microsoft.com/entra/identity/enterprise-apps/grant-admin-consent#grant-admin-consent-in-app-registrations-pane)).

#### Azure PowerShell

The Engine requests access to a single API, Azure Service Management, which has a different application ID in some clouds, so the example reads it from the Engine's app registration. The grant should return `201`:

```powershell
$engineAppId = "<engine-app-id>"

# Microsoft Graph's address depends on the cloud you're signed in to
$graphUrl = (Get-AzContext).Environment.ExtendedProperties.MicrosoftGraphUrl

# Find the Engine and Azure Service Management
$engineSp = Get-AzADServicePrincipal -ApplicationId $engineAppId
$resourceAppId = (Get-AzADApplication -ApplicationId $engineAppId).RequiredResourceAccess[0].ResourceAppId
$resourceSp = Get-AzADServicePrincipal -ApplicationId $resourceAppId

# Grant Admin Consent
$grant = @{ clientId = $engineSp.Id; consentType = "AllPrincipals"; resourceId = $resourceSp.Id; scope = "user_impersonation" } | ConvertTo-Json
(Invoke-AzRestMethod -Method POST -Uri "$graphUrl/v1.0/oauth2PermissionGrants" -Payload $grant).StatusCode
```

#### Azure CLI

```bash
az ad app permission admin-consent --id "<engine-app-id>"
```

Then check that admin consent exists, as described under **Verify** above.

> **NOTE:** These steps were verified in Azure Public. In other Azure clouds, Azure Service Management can have a different name and application ID from those shown here. If granting admin consent doesn't resolve the error, [open an issue](https://github.com/Azure/ipam/issues/new?template=bug_report.yml).

### Notes

The notification is based on the requests Azure IPAM handles, since Azure IPAM can't check consent without a user to act for. It appears once a request on a user's behalf fails, and stays until a later one succeeds or Azure IPAM restarts. After granting admin consent, the notification clears the next time a user who isn't an Azure IPAM administrator views their Azure resources. If Azure IPAM runs on more than one instance, each one keeps its own record, so the notification can come and go between requests until every instance has handled a successful one.

Admin consent can be revoked under **Enterprise applications** → the Engine application → **Permissions** → **Admin consent** ([Review permissions granted to enterprise applications](https://learn.microsoft.com/entra/identity/enterprise-apps/manage-application-permissions)). It's sometimes revoked deliberately, for example during a review of application permissions. Check with whoever manages Microsoft Entra ID in your organization before granting it again.

Granting admin consent requires [Cloud Application Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#cloud-application-administrator), [Application Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#application-administrator) or [Privileged Role Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#privileged-role-administrator) ([Grant tenant-wide admin consent to an application](https://learn.microsoft.com/entra/identity/enterprise-apps/grant-admin-consent)).

## AADSTS700016 (Engine Application Not Found)

### Symptoms

- Signing in to Azure IPAM fails for every user. Azure IPAM shows *Unable to sign in*, with `invalid_resource` and `AADSTS500011` (*The resource principal named api://... was not found in the tenant named ...*), or `AADSTS650054` for a user who was already signed in
- Errors in the Application Log for the App Service stating *Azure IPAM can't reach Azure as itself*, and *Azure authentication failed*, followed by `AADSTS700016` and *Application with identifier '...' was not found in the directory '...'*
- API calls to Azure IPAM fail with `AADSTS500011`, because Microsoft Entra ID can no longer issue access tokens for it

![Unable to Sign In (Application Not Found)](./images/unable_to_sign_in_application_not_found.png)

### Verify

The Engine app registration has been deleted, or Azure IPAM is using the wrong application ID.

First, confirm the Key Vault references resolve, since an unresolved `ENGINE_APP_ID` reference produces this error too. See [Key Vault Reference Not Resolved (App Service)](#key-vault-reference-not-resolved-app-service).

Then check that the app registration exists:

#### Azure PowerShell

```powershell
Get-AzADApplication -ApplicationId "<engine-app-id>"
```

#### Azure CLI

```bash
az ad app show --id "<engine-app-id>"
```

If the app registration is missing, look for it under **Microsoft Entra ID** → **App registrations** → **Deleted applications**. Deleting an app registration also deletes its service principal.

![Deleted Applications](./images/deleted_applications.png)

If the app registration exists, check that its **Application (client) ID** matches the `ENGINE-ID` secret in Key Vault.

### Resolve

Deleted app registrations can be restored for 30 days. Select the Engine application under **Deleted applications**, then select **Restore app registration**.

Restoring the app registration usually restores its service principal too, but not always. When it doesn't, the Azure portal reports that the application's *app instance in Enterprise Applications was not restored*, and restoring the app registration another way, such as through Microsoft Graph, leaves its service principal deleted. Check that the service principal exists by following [AADSTS7000229 (Engine Service Principal Missing)](#aadsts7000229-engine-service-principal-missing), and restore it as described there if it doesn't.

After restoring, confirm the Engine still has its Azure access by following [Check Reader Access](/maintenance/README.md#check-reader-access).

If the application no longer appears under **Deleted applications**, it has been permanently deleted. The app registrations must be recreated with the [Azure Identities (Only) Deployment](/deployment/README.md#azure-identities-only-deployment). The new registrations have different IDs, so the `ENGINE-ID`, `UI-ID` and `ENGINE-SECRET` secrets in Key Vault, and the UI app registration's redirect URI, must then be updated to match. [Open an issue](https://github.com/Azure/ipam/issues/new?template=bug_report.yml) if you need help.

### Notes

Restoring an application requires [Application Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#application-administrator), [Cloud Application Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#cloud-application-administrator), or ownership of the application. See [Restore a recently deleted application](https://learn.microsoft.com/entra/identity-platform/howto-restore-app) and [Restore a soft deleted enterprise application](https://learn.microsoft.com/entra/identity/enterprise-apps/restore-application) for details.

## AADSTS7000112 (Engine Application Disabled)

### Symptoms

- Signing in to Azure IPAM fails for every user. Azure IPAM shows *Unable to sign in*, with `invalid_resource` and `AADSTS500014` (*The service principal for resource 'api://...' is disabled.*)
- Errors in the Application Log for the App Service stating *Azure IPAM can't reach Azure as itself*, and *Azure authentication failed*, followed by `AADSTS7000112` and *Application '...' is disabled.*
- API calls to Azure IPAM fail with `AADSTS500014`, because Microsoft Entra ID no longer issues access tokens for it

![Unable to Sign In (Application Disabled)](./images/unable_to_sign_in_application_disabled.png)

### Verify

Microsoft Entra ID has stopped issuing tokens for the Engine application in one of [three ways](https://learn.microsoft.com/entra/identity/enterprise-apps/deactivate-app-registration#comparison-with-other-options), and more than one can apply:

- **Sign-in disabled:** Sign-in to its enterprise application (service principal) has been disabled in your tenant.
- **Deactivated:** Its app registration has been deactivated.
- **Disabled by Microsoft:** Microsoft has disabled the application.

#### Azure Portal

Navigate to **Microsoft Entra ID** → **Enterprise applications** → your Azure IPAM **Engine** application → **Properties**. **Activation status** shows **Deactivated** in all three cases ([Activation status](https://learn.microsoft.com/entra/identity/enterprise-apps/application-properties#activation-status)).

![Engine Enterprise Application](./images/engine_enterprise_app.png)
![Engine Enterprise Application Properties](./images/engine_enterprise_app_properties.png)

If **Enabled for users to sign-in?** is **No**, sign-in has been disabled. If it's **Yes** but **Activation status** still shows **Deactivated**, the toggle isn't the cause: the app registration has been deactivated, or Microsoft has disabled the application.

![Engine Enterprise Application Properties (Deactivated)](./images/engine_enterprise_app_properties_deactivated.png)

To check whether the app registration has been deactivated, look for the Engine application under **Microsoft Entra ID** → **App registrations** → **Deactivated applications**. Whether Microsoft has disabled the application can only be checked with Azure PowerShell or Azure CLI.

#### Azure PowerShell

```powershell
$engineAppId = "<engine-app-id>"

# Microsoft Graph's address depends on the cloud you're signed in to
$graphUrl = (Get-AzContext).Environment.ExtendedProperties.MicrosoftGraphUrl

# Service Principal
(Invoke-AzRestMethod -Method GET -Uri "$graphUrl/v1.0/servicePrincipals(appId='$engineAppId')?`$select=accountEnabled,disabledByMicrosoftStatus").Content | ConvertFrom-Json | Select-Object accountEnabled, disabledByMicrosoftStatus

# App Registration
(Invoke-AzRestMethod -Method GET -Uri "$graphUrl/v1.0/applications(appId='$engineAppId')?`$select=isDisabled").Content | ConvertFrom-Json | Select-Object isDisabled
```

#### Azure CLI

```bash
appId="<engine-app-id>"

# Service Principal
az ad sp show --id "$appId" --query "{accountEnabled:accountEnabled, disabledByMicrosoftStatus:disabledByMicrosoftStatus}"

# App Registration
az ad app show --id "$appId" --query isDisabled
```

`accountEnabled` is `false` when sign-in has been disabled, `isDisabled` is `true` when the app registration has been deactivated, and `disabledByMicrosoftStatus` has a value when Microsoft has disabled the application. `isDisabled` and `disabledByMicrosoftStatus` are empty for an application that has never been deactivated or disabled by Microsoft.

### Resolve

Undo each one that applies. Re-enabling sign-in doesn't reactivate the app registration, and reactivating the app registration doesn't re-enable sign-in.

#### Azure Portal

- **Sign-in disabled:** On the Engine's enterprise application **Properties**, set **Enabled for users to sign-in?** to **Yes**, then select **Save**.
- **Deactivated:** Under **Microsoft Entra ID** → **App registrations** → **Deactivated applications**, select the Engine's app registration, select **Activate**, then confirm.

![Engine App Registration Deactivated](./images/engine_app_registration_deactivated.png)
![Engine App Registration Activate](./images/engine_app_registration_activate.png)

#### Azure PowerShell

The reactivation should return `204`:

```powershell
$engineAppId = "<engine-app-id>"

# Microsoft Graph's address depends on the cloud you're signed in to
$graphUrl = (Get-AzContext).Environment.ExtendedProperties.MicrosoftGraphUrl

# Re-Enable Sign-In
Update-AzADServicePrincipal -ApplicationId $engineAppId -AccountEnabled

# Reactivate the App Registration
(Invoke-AzRestMethod -Method PATCH -Uri "$graphUrl/v1.0/applications(appId='$engineAppId')" -Payload '{"isDisabled": false}').StatusCode
```

#### Azure CLI

```bash
appId="<engine-app-id>"

# Re-Enable Sign-In
az ad sp update --id "$appId" --set accountEnabled=true

# Reactivate the App Registration
az ad app update --id "$appId" --set isDisabled=false
```

If Microsoft has disabled the application, you can't re-enable it yourself. See [If you believe Microsoft disabled an application in error](https://learn.microsoft.com/entra/identity/enterprise-apps/protect-against-consent-phishing#if-you-believe-microsoft-disabled-an-application-in-error).

Changes can take a while to reach Microsoft Entra ID. Activating an app registration can take up to 60 minutes to take effect.

### Notes

Applications are sometimes disabled or deactivated deliberately, for example by a security team responding to an alert. Check with whoever manages Microsoft Entra ID in your organization before reversing it.

Re-enabling sign-in and reactivating an app registration both require [Cloud Application Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#cloud-application-administrator), [Application Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#application-administrator) or ownership of the application. See [Disable user sign-in for application](https://learn.microsoft.com/entra/identity/enterprise-apps/disable-user-sign-in-portal) and [Deactivate an app registration](https://learn.microsoft.com/entra/identity/enterprise-apps/deactivate-app-registration) for details.

## AADSTS7000215 (Engine Secret Invalid)

### Symptoms

- A notification titled *Azure IPAM's client secret isn't valid* appears in the notification center
- When Azure IPAM is opened, Spaces, Blocks, virtual networks, subnets and endpoints all appear empty for every user, with an error stating *Azure IPAM's client secret isn't valid (AADSTS7000215). An administrator needs to check the secret it's using.* Pages that were already open keep showing the data loaded before the problem started
- Actions that read from Azure, such as creating a Reservation or associating virtual networks with a Block, fail with the same error
- Errors in the Application Log for the App Service stating *Azure IPAM can't reach Azure as itself*, and *Azure authentication failed*, followed by `AADSTS7000215` and *Invalid client secret provided. Ensure the secret being sent in the request is the client secret value, not the client secret ID*
- The `arm` check returned by `/api/health` isn't `ok`, reporting the same error

### Verify

Microsoft Entra ID doesn't recognize the secret Azure IPAM is using. Check the following, in order:

1. **The Key Vault reference resolves.** If App Service can't read `ENGINE-SECRET` from Key Vault, it passes the reference text to Azure IPAM in place of the secret. See [Key Vault Reference Not Resolved (App Service)](#key-vault-reference-not-resolved-app-service).
2. **The secret matches one on the Engine app registration.** Follow [Check When the Secret Expires](/maintenance/README.md#check-when-the-secret-expires). If no client secret on the app registration shares its first three characters with `ENGINE-SECRET`, the stored value is wrong. A common cause is storing the **Secret ID** instead of the **Value**.

### Resolve

If a matching secret exists on the app registration, Azure IPAM hasn't loaded it yet. This happens when the old secret is removed during a rotation before Azure IPAM loads the new one. Refresh Azure IPAM's Key Vault references, then restart the App Service or Function App, as described in [Rotate the Secret](/maintenance/README.md#rotate-the-secret). Restarting on its own isn't enough, because App Service caches Key Vault reference values for up to a day.

Otherwise, create a new client secret and store it in Key Vault by following [Rotate the Secret](/maintenance/README.md#rotate-the-secret).

### Notes

Removing the old secret is the last step of a rotation for this reason. Wait until [the rotation is confirmed](/maintenance/README.md#confirm-the-rotation) before removing it.

## AADSTS7000222 (Engine Secret Expired)

### Symptoms

- A notification titled *Azure IPAM's client secret has expired* appears in the notification center
- When Azure IPAM is opened, Spaces, Blocks, virtual networks, subnets and endpoints all appear empty for every user, with an error stating *Azure IPAM's client secret has expired (AADSTS7000222). An administrator needs to rotate it.* Pages that were already open keep showing the data loaded before the problem started
- Actions that read from Azure, such as creating a Reservation or associating virtual networks with a Block, fail with the same error
- Errors in the Application Log for the App Service stating *Azure IPAM can't reach Azure as itself*, and *Azure authentication failed*, followed by `AADSTS7000222` and *The provided client secret keys for app '...' are expired*
- The `arm` check returned by `/api/health` isn't `ok`, reporting the same error

In the Application Log, the first line below is written once when the problem starts, and the second each time a request to Azure fails:

```text
2026-11-16 18:12:04.512 | ERROR    | app.engine_access:_report_change:218 - Azure IPAM can't reach Azure as itself: Azure IPAM's client secret has expired (AADSTS7000222). An administrator needs to rotate it.
2026-11-16 18:12:04.519 | ERROR    | app.routers.common.resource_graph:arg_query_helper:249 - Azure authentication failed (app_only=True): Microsoft Entra ID error '(invalid_client) AADSTS7000222: The provided client secret keys for app '<engine-app-id>' are expired. Visit the Azure portal to create new keys for your app: https://aka.ms/NewClientSecret, or consider using certificate credentials for added security: https://aka.ms/certCreds. Trace ID: <trace-id> Correlation ID: <correlation-id> Timestamp: 2026-11-17 02:12:04Z'
```

### Verify

The Engine app registration's client secret has passed its expiration date. Follow [Check When the Secret Expires](/maintenance/README.md#check-when-the-secret-expires) and confirm that the secret Azure IPAM is using has an **Expires** date in the past.

### Resolve

Create a new client secret and switch Azure IPAM over to it by following [Rotate the Secret](/maintenance/README.md#rotate-the-secret). Because the old secret has already expired, Azure IPAM is unavailable until the new one is in place.

### Notes

To be warned ahead of time in the future, see [Get Notified Before the Secret Expires](/maintenance/README.md#get-notified-before-the-secret-expires).

## AADSTS7000229 (Engine Service Principal Missing)

### Symptoms

- Signing in to Azure IPAM fails for every user. Azure IPAM shows *Unable to sign in*, with `invalid_client` and `AADSTS650052` (*The app is trying to access a service '...'(...) that your organization '...' lacks a service principal for.*)
- A notification titled *Azure IPAM's service principal is missing* is returned by `GET /api/notifications`. Users can't sign in to see it, but Azure PowerShell and Azure CLI can still get access tokens for Azure IPAM, so API calls made with them still reach it
- API calls that read from Azure fail. When Azure IPAM reads from Azure as itself, such as for Spaces and Blocks, the error states *Azure IPAM's service principal is missing (AADSTS7000229).* When it reads from Azure on behalf of a user who isn't an Azure IPAM administrator, the error is the one for [AADSTS65001 (Engine Consent Missing)](#aadsts65001-engine-consent-missing), because the Engine's admin consent was deleted with its service principal
- Errors in the Application Log for the App Service stating *Azure IPAM can't reach Azure as itself*, and *Azure authentication failed*, followed by `AADSTS7000229` and *The client application ... is missing service principal in the tenant ...*
- The `arm` check returned by `/api/health` isn't `ok`, reporting the same error

![Unable to Sign In (Service Principal Missing)](./images/unable_to_sign_in_service_principal_missing.png)

### Verify

The Engine app registration exists, but its service principal (enterprise application) has been deleted. Check that the app registration exists and its service principal doesn't:

#### Azure PowerShell

```powershell
Get-AzADApplication -ApplicationId "<engine-app-id>"
Get-AzADServicePrincipal -ApplicationId "<engine-app-id>"
```

#### Azure CLI

```bash
az ad app show --id "<engine-app-id>"
az ad sp show --id "<engine-app-id>"
```

The app registration is returned, while the service principal isn't. Azure CLI reports *Resource '...' does not exist or one of its queried reference-property objects are not present.* for the service principal.

If the app registration is missing too, see [AADSTS700016 (Engine Application Not Found)](#aadsts700016-engine-application-not-found).

### Resolve

Deleted service principals can be restored for 30 days. Restoring one brings back the Engine's admin consent and Reader role assignment with it. The Azure portal doesn't list deleted service principals, so restore it with Azure PowerShell or Azure CLI.

#### Azure PowerShell

The restore should return `200`:

```powershell
$engineAppId = "<engine-app-id>"

# Microsoft Graph's address depends on the cloud you're signed in to
$graphUrl = (Get-AzContext).Environment.ExtendedProperties.MicrosoftGraphUrl

# Find the Deleted Service Principal
$deleted = Invoke-AzRestMethod -Method GET -Uri "$graphUrl/v1.0/directory/deletedItems/microsoft.graph.servicePrincipal?`$filter=appId eq '$engineAppId'"
$servicePrincipal = ($deleted.Content | ConvertFrom-Json).value | Select-Object -First 1

# Restore It
(Invoke-AzRestMethod -Method POST -Uri "$graphUrl/v1.0/directory/deletedItems/$($servicePrincipal.id)/restore").StatusCode
```

If `$servicePrincipal` is empty, the service principal has been permanently deleted. Create a new one instead:

```powershell
New-AzADServicePrincipal -ApplicationId "<engine-app-id>"
```

#### Azure CLI

```bash
appId="<engine-app-id>"

# Microsoft Graph's address depends on the cloud you're signed in to
graphUrl=$(az cloud show --query endpoints.microsoftGraphResourceId --output tsv)
graphUrl=${graphUrl%/}

# Find the Deleted Service Principal
spId=$(az rest --method get --url "$graphUrl/v1.0/directory/deletedItems/microsoft.graph.servicePrincipal?\$filter=appId eq '$appId'" --query "value[0].id" --output tsv)

# Restore It
az rest --method post --url "$graphUrl/v1.0/directory/deletedItems/$spId/restore"
```

If `spId` is empty, the service principal has been permanently deleted. Create a new one instead:

```bash
az ad sp create --id "<engine-app-id>"
```

After restoring, confirm the Engine still has its Azure access by following [Check Reader Access](/maintenance/README.md#check-reader-access).

A new service principal starts without the Engine's admin consent and Reader role assignment, as both were deleted with the old one. Restore them:

1. Grant admin consent to the **Engine** app registration, then to the **UI** app registration, unless you deployed with `-DisableUI`. For each, navigate to **Microsoft Entra ID** → **App registrations** → the application → **API permissions**, select **Grant admin consent for** followed by your tenant's name, then select **Yes** ([Grant admin consent in App registrations](https://learn.microsoft.com/entra/identity/enterprise-apps/grant-admin-consent#grant-admin-consent-in-app-registrations-pane)). The Engine's consent lets it access Azure on users' behalf, and the UI's consent lets users sign in to the Engine.

   ![Engine API Permissions Admin Consent](./images/engine_api_permissions_admin_consent.png)

2. Restore the Engine's **Reader** role assignment by following [Restore Reader Access](/maintenance/README.md#restore-reader-access). The new service principal has a different object ID, so the old assignment no longer applies. It's listed as *Identity not found* and can be removed ([Role assignments with identity not found](https://learn.microsoft.com/azure/role-based-access-control/troubleshooting#symptom---role-assignments-with-identity-not-found)).

### Notes

Restoring a service principal requires [Cloud Application Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#cloud-application-administrator), [Application Administrator](https://learn.microsoft.com/entra/identity/role-based-access-control/permissions-reference#application-administrator) or ownership of the service principal ([Restore a soft deleted enterprise application](https://learn.microsoft.com/entra/identity/enterprise-apps/restore-application)). Creating a new one and granting admin consent require Cloud Application Administrator or Application Administrator ([Create an enterprise application from a multitenant application](https://learn.microsoft.com/entra/identity/enterprise-apps/create-service-principal-cross-tenant), [Grant tenant-wide admin consent to an application](https://learn.microsoft.com/entra/identity/enterprise-apps/grant-admin-consent)).
