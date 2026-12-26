# Azure IPAM Legacy Migration Guide

## Overview

This guide covers migrating an Azure IPAM deployment that runs on App Service with Docker Compose to the current single-container deployment. The migration changes how Azure IPAM is deployed in Azure and keeps your data and configuration.

**Migrate now.** Microsoft has deprecated Docker Compose support in App Service and retires it on **March 31, 2027**, so Azure IPAM deployments that use it will stop working and can't receive updates. For details, see the [Docker Compose migration announcement](https://azure.github.io/AppService/2025/04/01/Docker-compose-migration.html).

## Who Should Migrate?

Every Azure IPAM deployment that uses Docker Compose should migrate ***as soon as possible***.

### Check If You Need to Migrate

To check whether your deployment needs to migrate:

1. In the Azure portal, open your Azure IPAM App Service.
2. Select **Deployment** → **Deployment Center**.
3. Find the **Container Type** field.
4. If it shows **Docker Compose (Preview)**, you need to migrate.

![Docker Compose (Preview)](./images/verify_docker_compose.png)

You can also check with Azure PowerShell:

```powershell
$webApp = Get-AzWebApp -ResourceGroupName "<your-ipam-rg>" -Name "<your-ipam-app>"
$webApp.SiteConfig.LinuxFxVersion
```

If the value starts with `COMPOSE|` followed by Base64 content, you need to migrate.

## Prerequisites

You need the following to migrate Azure IPAM:

- The Azure subscription containing your Azure IPAM deployment
- The following Azure roles:
  - [Contributor](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#contributor) or [Owner](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#owner) on the subscription, to discover your Azure IPAM resources and run the subscription-level deployment
  - One of the following roles on the Azure IPAM Key Vault, or a scope above it, to give Azure IPAM's managed identity access to the Key Vault (see [What Changes in My Key Vault?](#what-changes-in-my-key-vault)):
    - [Owner](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#owner)
    - [User Access Administrator](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#user-access-administrator)
    - [Role Based Access Control Administrator](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#role-based-access-control-administrator)
    - A [custom role](https://learn.microsoft.com/azure/role-based-access-control/custom-roles) that allows `Microsoft.Authorization/roleAssignments/write`
- [Git](https://git-scm.com/book/en/v2/Getting-Started-Installing-Git), to clone the Azure IPAM repository
- [PowerShell](https://learn.microsoft.com/powershell/scripting/install/install-powershell) 7.2.0 or later
- [Azure PowerShell](https://learn.microsoft.com/powershell/azure/install-azure-powershell) 11.4.0 or later
- [Bicep CLI](https://learn.microsoft.com/azure/azure-resource-manager/bicep/install) 0.40.2 or later
  - Azure PowerShell runs the Bicep CLI on your `PATH`, but Azure CLI keeps its own copy. If you deploy the templates with Azure CLI, check its version with `az bicep version` and update it with `az bicep upgrade`.
- [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) 2.35.0 or later
  - Needed only if your deployment uses a private Azure Container Registry

> **NOTE:** [Owner](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#owner) on the subscription covers both of the roles above.

## Pre-Migration Backup

**Back up your Azure IPAM App Service before you migrate.** The migration is designed to keep your data and configuration, but a backup means you can restore the App Service if something goes wrong.

> **NOTE:** App Service backups include the app's files and configuration, but not Azure IPAM's data, which is in Cosmos DB. Cosmos DB backs up its data separately, as described in [Online backup and on-demand data restore in Azure Cosmos DB](https://learn.microsoft.com/azure/cosmos-db/online-backup-and-restore).

> **IMPORTANT:** App Service backups are only available in the **Basic, Standard, Premium and Isolated** pricing tiers. If your App Service is on the Free or Shared tier, you can't create backups, so consider moving to a higher tier before you migrate.

### Check App Service Backup Status

First, check your App Service's backup configuration:

1. In the Azure portal, open your App Service.
2. Select **Settings** → **Backups**.
3. Check the backup status:
   - **Automatic backups** are always on for supported pricing tiers, and can't be turned off
   - If **custom backups** are configured, you see their details, including frequency and retention
   - If **custom backups** aren't configured, you see *Backups are not configured for this app*
   - If your App Service is on an unsupported tier, you see *Backups are not available for this pricing tier*

![Backup Status](./images/check_backup_status.png)

### Check Recent Backups

Check the recent backup history, which includes both automatic and custom backups:

1. On the **Backups** page, scroll down to **Backup History**.
2. Review the recent backups:
   - **Status:** recent backups show *Succeeded*
   - **Date:** the backups are recent
   - **Size:** note the size of each backup
   - **Type:** whether each backup is automatic or custom

![Recent Backups](./images/check_recent_backups.png)

> **NOTE:** App Service backs up apps on supported pricing tiers every hour, and these backups can't be turned off. Check that a recent backup succeeded before you migrate.

### Configure Custom Backups (Optional)

To use your own storage account and schedule, set up custom backups before you migrate:

1. In the Azure portal, open your App Service.
2. Select **Settings** → **Backups**.
3. Select **Configure Custom Backups**.
4. Enter the custom backup settings:
   - **Storage Account:** select or create a storage account (required)
   - **Container:** select or create a container, for example `app-backups`
5. To back up on a schedule, select the **Set Schedule** check box:
   - **Repeats Every:** how often to back up (at least daily is recommended)
   - **Start Time:** when the schedule starts
   - **Time Zone:** UTC or your local time zone
   - **Retention:** how long to keep backups (at least 30 days is recommended)
6. Select **Configure** to turn on custom backups.

![Configure Custom Backups](./images/configure_custom_backups.png)

### Create an On-Demand Backup

To run an on-demand backup, first [configure custom backups](#configure-custom-backups-optional), then:

1. In the Azure portal, open your App Service.
2. Select **Settings** → **Backups**.
3. Select **Backup Now** to start the backup.
4. Wait until the backup's status shows *Succeeded*.

![Create On-Demand Backup](./images/create_on_demand_backup.png)

> **IMPORTANT:**
>
> - **Backup Now** is only available once custom backups are configured
> - Make sure you have at least one successful backup before you migrate
> - If a backup fails, fix the problem before you continue with the migration

For more about App Service backups, including their limits and requirements, see [Back up and restore your app in Azure App Service](https://learn.microsoft.com/azure/app-service/manage-backup).

## Authenticate to Azure PowerShell

Before you run `migrate.ps1`, sign in to [Azure PowerShell](https://learn.microsoft.com/powershell/azure/install-azure-powershell) and select the subscription for your Azure IPAM deployment.

### Connect to Azure PowerShell

```powershell
# Sign in Interactively
Connect-AzAccount

# Sign in with Device Code
Connect-AzAccount -UseDeviceAuthentication
```

> **NOTE:** To sign in to a cloud other than the Azure public cloud, such as Azure Government, add the [`-Environment`](https://learn.microsoft.com/powershell/module/az.accounts/connect-azaccount#-environment) parameter to `Connect-AzAccount`.

### Set the Active Subscription for Azure PowerShell

```powershell
# Set Azure PowerShell Context
Set-AzContext -Subscription "<subscription-name-or-id>"

# Example with Subscription ID
Set-AzContext -Subscription "28b502e2-323f-4e57-98db-743459176557"

# Example with Subscription Name
Set-AzContext -Subscription "Contoso IPAM Subscription"
```

For other ways to sign in, see [Sign in to Azure from Azure PowerShell](https://learn.microsoft.com/powershell/azure/authenticate-azureps).

## Authenticate to Azure CLI

If Azure IPAM uses a private Azure Container Registry, which it does when deployed with `-PrivateACR`, also sign in to [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli). The script uses `az acr build` to build the container image in that registry. Otherwise, you can skip this section.

### Connect to Azure CLI

```bash
# Sign in Interactively
az login

# Sign in with Device Code
az login --use-device-code
```

> **NOTE:** To sign in to a cloud other than the Azure public cloud, run [`az cloud set`](https://learn.microsoft.com/cli/azure/manage-clouds-azure-cli) before `az login`.

### Set the Active Subscription for Azure CLI

```bash
# Set Azure CLI Active Subscription
az account set --subscription "<subscription-name-or-id>"

# Example with Subscription ID
az account set --subscription "28b502e2-323f-4e57-98db-743459176557"

# Example with Subscription Name
az account set --subscription "Contoso IPAM Subscription"
```

> **IMPORTANT:** Set Azure CLI to the same subscription as Azure PowerShell. The script checks this when it starts.

For other ways to sign in, see [Sign in with Azure CLI](https://learn.microsoft.com/cli/azure/authenticate-azure-cli).

## Clone the GitHub Repo

```powershell
# Clone the Repository
git clone https://github.com/Azure/ipam.git

# Change to the Migrate Folder
cd ./ipam/migrate
```

Run `migrate.ps1` from this folder, as shown in the following sections.

## Migration Methods

The migration script can find your Azure IPAM resources in two ways. Choose the one that fits your deployment:

- **Auto-discovery (recommended):** The script finds your Azure IPAM resources from the existing App Service's configuration. This is the simplest method for most deployments.
- **Manual resource specification:** You list the resources in a JSON file. Use this when your Azure IPAM resources are spread across several resource groups, or when auto-discovery fails. All of the resources must be in the same subscription.

## Migration Script Parameters

| Parameter            | Type   | Required             | Description                                                                                                                     |
|----------------------|--------|----------------------|---------------------------------------------------------------------------------------------------------------------------------|
| `-AppName`           | String | Yes **<sup>4</sup>** | Name of your existing Azure IPAM App Service                                                                                    |
| `-ResourceGroupName` | String | Yes **<sup>4</sup>** | Resource group containing your App Service                                                                                      |
| `-JsonFile`          | String | No                   | Path to your JSON resource file, for [manual resource specification](#migration-process-method-2-manual-resource-specification) |
| `-ContainerType`     | String | No                   | Container distro (`Debian` or `RHEL`) to build. Overrides auto-detection **<sup>3</sup>**                                       |
| `-NoVerify`          | Switch | No                   | Skips checking that the resources exist **<sup>1</sup>**                                                                        |
| `-Force`             | Switch | No                   | Skips confirmation prompts **<sup>2</sup>**                                                                                     |
| `-Debug`             | Switch | No                   | Writes verbose Azure deployment logs to `logs/debug_[timestamp].log`                                                            |

> **NOTE 1:** Use with caution, since this skips safety checks.

> **NOTE 2:** Recommended for automated deployments only. If you run the script unattended, for example from a pipeline, start it from a PowerShell step or with `pwsh -Command '$ErrorActionPreference = "Stop"; & ./migrate.ps1 -AppName "<your-ipam-app>" -ResourceGroupName "<your-ipam-rg>" -Force; exit $LASTEXITCODE'` rather than `pwsh -File`, so the job receives the script's exit code (see [PowerShell issue #23887](https://github.com/PowerShell/PowerShell/issues/23887)). Setting `$ErrorActionPreference` first also returns a non-zero exit code when PowerShell rejects the parameters, such as a misspelled name or a combination the script doesn't accept, before the script runs.

> **NOTE 3:** Only applies to private ACR deployments, which rebuild the container image. When omitted, the distro is taken from the application's status API (`/api/status`). Specify it when the application is stopped or not responding, or when the status API reports the wrong distro.

> **NOTE 4:** Not needed with `-JsonFile`, which names the App Service in its Web App entry. If you give them anyway, they must match that entry.

## Migration Process (Method 1: Auto-Discovery)

### Step 1: Run Auto-Discovery Migration

Run the migration script with auto-discovery:

```powershell
./migrate.ps1 -AppName "<your-ipam-app>" -ResourceGroupName "<your-ipam-rg>"
```

For the optional parameters, see [Migration Script Parameters](#migration-script-parameters).

### Step 2: Monitor Migration Progress

The migration script:

1. **Discovers resources:** finds all of the Azure IPAM resources from your App Service's configuration
2. **Verifies resources:** checks that every resource exists and is accessible
3. **Probes the status API:** finds the current container configuration and application health
4. **Deploys updates:** updates the infrastructure with the Bicep templates
5. **Builds the container** (private ACR only): builds and pushes a new container image
6. **Restarts the App Service:** applies the new configuration

> **NOTE:** Azure IPAM can take up to 5 minutes to become available, while App Service downloads and starts the new container. If the migration also moves Azure IPAM to a later release that changes how data is stored, allow a few more minutes while it prepares its database (see [What Happens to My Existing Data?](#what-happens-to-my-existing-data)).

## Migration Process (Method 2: Manual Resource Specification)

### Step 1: Create Override Configuration File

Copy `migrate/overrides.jsonc` to a new file in the `migrate` folder, for example `resources.jsonc`. Then replace the placeholders in each entry with that resource's name, resource group and subscription. The resource groups can differ from one entry to the next, but every resource must be in the same subscription.

```jsonc
[
  {
    // Web App Resource Details
    "ResourceType": "Microsoft.Web/sites",
    "ResourceName": "<your-ipam-app>",
    "ResourceGroup": "<your-ipam-rg>",
    "Subscription": "<subscription-id>"
  },
  {
    // App Service Plan Resource Details
    "ResourceType": "Microsoft.Web/serverfarms",
    "ResourceName": "<your-ipam-plan>",
    "ResourceGroup": "<your-ipam-rg>",
    "Subscription": "<subscription-id>"
  },
  {
    // Managed Identity Resource Details
    "ResourceType": "Microsoft.ManagedIdentity/userAssignedIdentities",
    "ResourceName": "<your-ipam-identity>",
    "ResourceGroup": "<your-ipam-rg>",
    "Subscription": "<subscription-id>"
  },
  {
    // Log Analytics Workspace Resource Details
    "ResourceType": "Microsoft.OperationalInsights/workspaces",
    "ResourceName": "<your-ipam-workspace>",
    "ResourceGroup": "<your-ipam-rg>",
    "Subscription": "<subscription-id>"
  },
  {
    // Cosmos DB Account Resource Details
    "ResourceType": "Microsoft.DocumentDB/databaseAccounts",
    "ResourceName": "<your-ipam-cosmos>",
    "ResourceGroup": "<your-ipam-rg>",
    "Subscription": "<subscription-id>"
  },
  {
    // Key Vault Resource Details
    "ResourceType": "Microsoft.KeyVault/vaults",
    "ResourceName": "<your-ipam-kv>",
    "ResourceGroup": "<your-ipam-rg>",
    "Subscription": "<subscription-id>"
  }
]
```

If your private ACR is in a different resource group from the App Service, also add the following entry inside the list, after the last entry, with a comma after the entry before it. You don't need it otherwise, since the script finds a public registry, or a private ACR in the App Service's resource group, by itself.

```jsonc
{
  // Container Registry Resource Details
  "ResourceType": "Microsoft.ContainerRegistry/registries",
  "ResourceName": "<your-ipam-acr>",
  "ResourceGroup": "<your-ipam-acr-rg>",
  "Subscription": "<subscription-id>"
}
```

### Step 2: Run Manual Override Migration

Run the migration script with your resource file:

```powershell
./migrate.ps1 -JsonFile "./resources.jsonc"
```

The script migrates the App Service named in the file's Web App entry, so `-AppName` and `-ResourceGroupName` aren't needed. If you give them anyway, they must match that entry, or the script stops before making any changes.

For the optional parameters, see [Migration Script Parameters](#migration-script-parameters).

### Step 3: Monitor Migration Progress

The migration script:

1. **Loads your resource file:** reads the resources you listed
2. **Verifies resources:** checks that every resource exists and is accessible
3. **Probes the status API:** finds the current container configuration and application health
4. **Deploys updates:** updates the infrastructure with the Bicep templates
5. **Builds the container** (private ACR only): builds and pushes a new container image
6. **Restarts the App Service:** applies the new configuration

> **NOTE:** Azure IPAM can take up to 5 minutes to become available, while App Service downloads and starts the new container. If the migration also moves Azure IPAM to a later release that changes how data is stored, allow a few more minutes while it prepares its database (see [What Happens to My Existing Data?](#what-happens-to-my-existing-data)).

## Migration Logs

The migration script writes detailed logs to the `logs` folder:

- **Migration log:** `logs/migrate_[timestamp].log`, a full transcript of the console output
- **Detail log:** `logs/detail_[timestamp].log`, a structured log with error details if something goes wrong
- **Debug log:** `logs/debug_[timestamp].log`, verbose Azure deployment logs, written only with `-Debug`

## Migration Validation

### Post-Migration Verification

After the migration, check your Azure IPAM deployment:

1. **Check application health:** Check that the App Service is healthy.

   ![Check App Service Health](./images/app_service_health.png)

2. **Check the container configuration:** Check that the App Service no longer uses Docker Compose, and runs a single container.

   ![App Service Container Model](./images/app_service_container_model.png)

3. **Check the version:** Call the status API, as described in [Version Verification](/update/README.md#version-verification). `mode` shows `upgrading` while Azure IPAM prepares its database, and `production` once it's serving.

4. **Check that Azure IPAM works:** Sign in to Azure IPAM, check that your existing Spaces and Blocks are there, and try some basic tasks, such as viewing networks and Reservations.

5. **Add the staging slot:** Run the update script, as described in the [Azure IPAM Update Guide](/update/README.md), to add the `staging` deployment slot current deployments have. Use the same script for future updates.

## Troubleshooting

### Common Issues and Solutions

#### Azure PowerShell and Azure CLI Use Different Subscriptions

For a private ACR deployment, the script switches Azure CLI to the subscription Azure PowerShell uses. If that fails, the migration stops before changing anything. Check both, and set Azure CLI to the subscription Azure PowerShell uses, as described in [Authenticate to Azure CLI](#authenticate-to-azure-cli):

```powershell
# Check the Azure PowerShell Context
Get-AzContext
```

```bash
# Check the Azure CLI Context
az account show
```

#### Container Build Failures

The private ACR container build fails, or the script can't find the registry.

1. Review the build error in the script's output and in `logs/detail_[timestamp].log`.
2. Check that the account you signed in to Azure CLI with can push to the registry, and that the registry has enough storage.
3. Review the registry's task runs in the Azure portal.
4. Check that the application's `/api/status` endpoint responds, since the script uses it to detect the container distro. If it can't respond, specify `-ContainerType`.
5. Build and push the image yourself, as described in [Building and Updating Production Container Images Using a Private ACR](/development/README.md#building-and-updating-production-container-images-using-a-private-acr).

> **NOTE:** With auto-discovery, the migration script only finds a private ACR in the **same resource group** as the App Service. If it's in a different resource group, the script stops with *Container Registry Not Detected*. Add the registry to a resource file, as described in [Migration Process (Method 2: Manual Resource Specification)](#migration-process-method-2-manual-resource-specification), and run the migration again.

#### App Service Fails to Start After Migration

1. Check that the migration finished without errors.
2. Check the migration logs, and the deployment logs in the Azure portal.
3. Check the App Service logs in the Azure portal.

### Getting Help

If you run into a problem this guide doesn't cover:

1. **Review the logs:** Check the script's output and the log files described in [Migration Logs](#migration-logs).
2. **Check the prerequisites:** Make sure you have the [required roles](#prerequisites).
3. **Check the Troubleshooting guide:** See [Troubleshooting](/troubleshooting/README.md) for problems with Azure IPAM itself.
4. **Check Azure status:** Check that Azure services are working on the [Azure status](https://azure.status.microsoft/status) page.
5. **Report an issue:** [Report an issue](https://github.com/Azure/ipam/issues/new?template=bug_report.yml) on GitHub, and please include the relevant log files and error messages.

## Rollback Procedures

If something goes wrong with the migration, you can restore the App Service from a backup taken before you ran the migration script. This puts back its Docker Compose configuration:

1. In the Azure portal, open your App Service.
2. Select **Settings** → **Backups**.
3. Find a backup from **before** you ran the migration script.
4. Select **Restore** for that backup.
5. Select the **existing** deployment slot, and select **Restore Site Configuration**.
6. The restore can take *up to 30 minutes*, and stops and starts the App Service while it runs.

![Restore From Backup](./images/restore_from_backup.png)

A restore puts back the App Service only. The changes the migration made to other resources, such as the Key Vault (see [What Changes in My Key Vault?](#what-changes-in-my-key-vault)), stay in place.

> **IMPORTANT:** A restore doesn't roll back Azure IPAM's data. If the release you migrated to prepared its database when it started (see [What Happens to My Existing Data?](#what-happens-to-my-existing-data)), an earlier release may not run against it, as described in [Version Updates and Compatibility](/update/README.md#version-updates-and-compatibility). Before you restore, make sure the Docker Compose deployment will run the same release:
>
> - **Public registry:** We publish the Docker Compose images with each release, so a configuration that uses their `latest` tags runs the latest release when it starts.
> - **Private ACR:** Build the Docker Compose images from the same release first, as described in [Building and Updating Production Container Images Using a Private ACR](/development/README.md#building-and-updating-production-container-images-using-a-private-acr).

## FAQ

### How Long Does the Migration Take?

Most migrations take 10 to 15 minutes, depending on:

- Number of resources to migrate
- Container build time (for private ACR)
- Network connectivity

### Will There Be Downtime During the Migration?

Yes. Azure IPAM is unavailable while:

- The App Service configuration is updated
- The container image is replaced
- The App Service restarts
- Azure IPAM prepares its database, if the migration moves it to a later release that changes how data is stored (see [What Happens to My Existing Data?](#what-happens-to-my-existing-data))

Expect 10 to 15 minutes of downtime.

### What Happens to My Existing Data?

The migration changes how Azure IPAM is deployed in Azure, not the data it stores:

- The migration doesn't change your Cosmos DB data
- Key Vault secrets are kept, and the migration adds `IDENTITY-ID` (see [What Changes in My Key Vault?](#what-changes-in-my-key-vault))
- App settings are kept, apart from the three described in [What Changes in My App Service?](#what-changes-in-my-app-service)
- User configurations are preserved

The release Azure IPAM runs can change, though. The migration switches the App Service to the current Azure IPAM image: the latest release from the public registry, or for a private ACR, an image built from your copy of the repository. We also publish the images Docker Compose deployments use with each release, so your deployment may already run the same release. To check, call its status API, as described in [Version Verification](/update/README.md#version-verification).

If your deployment runs an earlier release, the migration also updates it. A release that changes how data is stored prepares the database the first time it starts, however Azure IPAM is deployed, as described in [Version Updates and Compatibility](/update/README.md#version-updates-and-compatibility).

### What Changes in My App Service?

The migration changes only what the single-container deployment needs:

- Replaces the Docker Compose configuration with the Azure IPAM container image, and sets the health check path to `/api/status`
- Adds the app settings current deployments use, such as `MANAGED_IDENTITY_ID`, and removes three they don't: `DOCKER_ENABLE_CI` and `DOCKER_REGISTRY_SERVER_URL`, which only Docker Compose used, and `COSMOS_KEY`, as Azure IPAM now connects to Cosmos DB with its managed identity
- Adds Azure IPAM's managed identity, if it's missing, and gives it the **Cosmos DB Built-in Data Contributor** role on the Cosmos DB account

Everything else stays as it is, including:

- Your other app settings, such as any you've added
- The App Service Plan's pricing tier and instance count
- Tags and any other managed identities
- Networking, access restrictions and TLS settings

If your App Service has the `CLIENT_ID` and `CLIENT_SECRET` app settings, which current releases replace with `ENGINE_APP_ID` and `ENGINE_APP_SECRET`, the migration keeps them alongside the new settings. Azure IPAM keeps using them, since they take precedence. The update script, which you run afterwards to add the staging slot, removes them when they hold the same values as their replacements.

The migration sends the App Service's, App Service Plan's, Cosmos DB account's and Key Vault's logs and metrics to the Log Analytics workspace. If a resource already sends them there through a diagnostic setting of your own, the migration keeps yours and says so in its output, as Azure Monitor doesn't allow two settings to send the same logs to the same workspace. On an App Service Plan below the Premium tier, the App Service's file change audit and antivirus scan logs are left out, as only Premium plans and above provide them.

The migration doesn't add the `staging` deployment slot current deployments have. To add it, run the update script afterwards, as described in the [Azure IPAM Update Guide](/update/README.md).

### What Changes in My Key Vault?

The migration gives Azure IPAM's managed identity access to the Key Vault as current deployments do:

- Adds the `IDENTITY-ID` secret, holding the managed identity's client ID
- Gives the managed identity the **Key Vault Secrets User** role
- Switches the Key Vault from access policies to Azure RBAC, if it still uses them

The managed identity gets its role before the Key Vault switches, and the Key Vault's other settings, including its network rules and tags, don't change. Access policies stop applying once the Key Vault uses Azure RBAC, so if you or your automation manage its secrets, give each a Key Vault role, such as [Key Vault Secrets Officer](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/security#key-vault-secrets-officer). For more about the switch, see [Migrate to Azure role-based access control](https://learn.microsoft.com/azure/key-vault/general/rbac-migration).

> **NOTE:** The migration leaves Cosmos DB key-based authentication enabled, along with the `COSMOS-KEY` secret (see [The Legacy `COSMOS-KEY` Secret](/update/README.md#the-legacy-cosmos-key-secret)). Once Azure IPAM uses its managed identity, you can [disable key-based authentication](https://learn.microsoft.com/azure/cosmos-db/how-to-connect-role-based-access-control) if nothing else uses the keys.

### What If My Deployment Uses a Custom Configuration?

The script handles most custom configurations. For more complex ones:

- Use [manual resource specification](#migration-process-method-2-manual-resource-specification)
- Review the script's output carefully
- [Report an issue](https://github.com/Azure/ipam/issues/new?template=bug_report.yml) describing your configuration
