# Azure IPAM Update Guide

## Overview

This guide covers updating an existing Azure IPAM deployment to the latest version. The update keeps your data and configuration, and brings in the latest features, security fixes and bug fixes.

The update script, `update.ps1`, works with every current deployment type. It detects how Azure IPAM is deployed and updates it in the matching way.

> [!IMPORTANT]
> If your deployment uses **Docker Compose**, the legacy deployment method, you can't use the update script. Follow the [Azure IPAM Legacy Migration Guide](/migration/README.md) instead to move to the current deployment architecture. The update script detects Docker Compose deployments and points you to the migration guide.

## Prerequisites

You need the following to update Azure IPAM:

- The Azure subscription containing your Azure IPAM deployment
- The following Azure roles:
  - [Contributor](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#contributor) or [Owner](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#owner) on the resource group containing your Azure IPAM resources
  - [Contributor](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#contributor) or [Owner](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#owner) on the **subscription**, needed only to create the [staging slot](#staging-slots), or to give the managed identity of a deployment created before v3.0.0 its access, because both are deployed at subscription scope
  - For deployments created before v3.0.0, one of the following roles on the Azure IPAM Key Vault, or a scope above it, to give Azure IPAM's managed identity access to the Key Vault (see [Managed Identity Access](#managed-identity-access)):
    - [Owner](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#owner)
    - [User Access Administrator](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#user-access-administrator)
    - [Role Based Access Control Administrator](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/privileged#role-based-access-control-administrator)
    - A [custom role](https://learn.microsoft.com/azure/role-based-access-control/custom-roles) that allows `Microsoft.Authorization/roleAssignments/write`
- [Git](https://git-scm.com/book/en/v2/Getting-Started-Installing-Git), to clone the Azure IPAM repository
- [PowerShell](https://learn.microsoft.com/powershell/scripting/install/install-powershell) 7.2.0 or later
- [Azure PowerShell](https://learn.microsoft.com/powershell/azure/install-azure-powershell) 11.4.0 or later
- [Bicep CLI](https://learn.microsoft.com/azure/azure-resource-manager/bicep/install) 0.40.2 or later
  - Azure PowerShell runs the Bicep CLI on your `PATH`, not the copy Azure CLI keeps for itself
  - Needed only when the update creates the [staging slot](#staging-slots) or gives the managed identity its access, both of which `-SkipInfraUpdate` skips
- [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) 2.35.0 or later
  - Needed only if your deployment uses a private Azure Container Registry

If you can't get the subscription or Key Vault roles, run the update with `-SkipInfraUpdate`, which skips the steps that need them.

> **NOTE:** The update script reads your current configuration, and restarts or redeploys the App Service or Function App, so you need permission to do both.

## Update Methods by Deployment Type

How Azure IPAM is updated depends on how it's deployed:

### Public Azure Container Registry (ACR) Deployments

This is the most common deployment type. For deployments that use the public Azure IPAM registry (`registry.azureipam.com`, or the legacy `azureipam.azurecr.io`), the update restarts your App Service or Function App so it pulls the latest container image.

- **Update method:** container restart
- **Downtime:** a few minutes, while the application restarts
- **Additional requirements:** none

### Private Azure Container Registry (ACR) Deployments

For deployments that use your own Azure Container Registry, the update builds a new container image from the latest code and pushes it to your registry.

- **Update method:** container build and restart
- **Downtime:** a few minutes, while the application restarts after the build
- **Additional requirements:**
  - Sign in to Azure CLI, as described in [Authenticate to Azure CLI](#authenticate-to-azure-cli)
  - For an automated build, the registry must be in the App Service's resource group. Otherwise, the script describes how to update the image yourself.

### Native ZIP Deploy Deployments

For native deployments, which use ZIP Deploy to deploy the Python code to an App Service or Function App without containers.

- **Update method:** ZIP Deploy, downloading the latest GitHub release by default
- **Downtime:** about 5 minutes, while the package deploys
- **Additional requirements:** none, since the script downloads the release itself, or you can give it a local ZIP file

## Pre-Update Considerations

### Backup Recommendation

Before any update, check that your App Service or Function App has recent backups. The update is designed to keep your data and configuration, but a backup means you can restore the App Service or Function App if something goes wrong.

To check your backups:

1. In the Azure portal, open your Azure IPAM App Service or Function App.
2. Select **Settings** → **Backups**.
3. Check that there are recent automatic or custom backups with a status of *Succeeded*.

> **NOTE:** Function Apps on the Consumption or Elastic Premium plans don't support automatic backups. See [Does Azure Functions support automatic backups?](https://learn.microsoft.com/azure/app-service/manage-backup?tabs=portal#does-azure-functions-support-automatic-backups) for the supported plans.

For detailed backup steps, see [Pre-Migration Backup](/migration/README.md#pre-migration-backup) in the migration guide.

> [!IMPORTANT]
> App Service backups include the app's files and configuration, but not Azure IPAM's data, which is in Cosmos DB. Cosmos DB backs up its data separately, as described in [Online backup and on-demand data restore in Azure Cosmos DB](https://learn.microsoft.com/azure/cosmos-db/online-backup-and-restore).

### Version Updates and Compatibility

The update script handles version compatibility for you:

- **Python version updates:** If the new version of Azure IPAM uses a different Python version, the script updates your App Service or Function App configuration. For native deployments, the version comes from the ZIP file being deployed, so it's right whichever copy of the update script you run.
- **Version comparison:** The script compares the version your application runs against the version the update would deploy, using semantic versioning, before it changes anything. When they match, it skips the update and only offers configuration changes. Use `-Force` to update anyway.
  - Native deployments compare against the latest GitHub release, or the ZIP file given with `-ZipFilePath`.
  - Private ACR container deployments compare against the repository, and skip the image build when they match.
  - Public registry container deployments compare against the image's version label, and skip the restart when they match.
  - The running version comes from the application's `/api/status` endpoint. For a stopped container, it's the version label of the image the application runs when started (see [Stopped or Unreachable Applications](#stopped-or-unreachable-applications)).
- **Downgrade protection:** If the new version is *older* than the one running, the update stops rather than rolling you back. Run it again with `-Force` to apply the older version on purpose.
  - The update also stops when the two versions can't be compared, since it can't rule out a rollback. That's the case when the running version can't be read, or when the new version can't be read and the application runs v4.0.0 or later.
  - Every image from v4.0.0 has a version label, so an image without one (or with the unstamped `0.0.0`) is only treated as an update when the application runs a release from before v4.0.0.
  - The change plan is shown before the update stops, so you can review it before running the update again with `-Force`.
  - Switching a container deployment to the standard image, such as from the legacy or development registry to `registry.azureipam.com`, counts as a downgrade if that image is older than the running version (see [Container Images](#container-images)). An image without a version label is from a release before v4.0.0. The image then stays unchanged, and the rest of the update is applied. Run it again with `-Force` to switch the image anyway, unless that image can't read your database.
- **Health check configuration:** A missing health check is added during the update.
- **Database changes:** A release that changes how data is stored prepares the database when it first starts (see [Version Verification](#version-verification)). When an earlier release can't read the result, an instance still running that release normally detects the change within a minute and stops serving. Don't roll back to that release afterwards. Update to the new release again instead.
  - Releases before v4.0.0 can't detect the change. If you run several instances of Azure IPAM yourself, such as replicas in Kubernetes or Container Apps, replace them all at once when you update from one of those releases, rather than one at a time. An instance left running can store Reservations, External Networks and External Subnets in the format those releases used. Azure IPAM reads that format too and converts it during its next successful Reservation check.
  - If a running instance can't confirm the database version for five minutes, it stops serving API requests until it can, and `/api/status` reports `databaseUnavailable`.
  - From v4.0.0, the update stops when the release it would deploy is known to be unable to read your database, even with `-Force`. If only the standard image can't read it, the application keeps its current image and the rest of the update is applied.
  - The script compares the lowest database schema version your data needs, from `requiredSchema` in `/api/status`, with the one the new release supports. It can't check an application that's stopped, isn't responding or runs a release from before v4.0.0, so take care when you use `-Force` with one of those.
  - Going back to a release that can't read your database needs a copy of the data from before the change, restored to Cosmos DB, and that release's code deployed while nothing else writes to the database. Changes made since are lost, so move to a newer release instead wherever you can.
- **Legacy detection:** The script detects Docker Compose deployments, which are deprecated, and points you to the migration guide.

### Stopped or Unreachable Applications

The update script can run against an App Service or Function App that is stopped, or that is running but not responding. Configuration changes, image builds and ZIP deployments are all control-plane operations and work normally, and **a stopped application is left stopped** when the update finishes. The update takes effect when it's next started.

The running version decides whether the update goes ahead (see [Version Updates and Compatibility](#version-updates-and-compatibility)), so it depends on what the script can read:

| Application                     | Running version                                     | Effect                                                                                                           |
|---------------------------------|-----------------------------------------------------|------------------------------------------------------------------------------------------------------------------|
| Running and responding          | From `/api/status`                                  | Compared as usual                                                                                                |
| Running but not responding      | Can't be read                                       | The update stops before changing anything                                                                        |
| Stopped container               | The version label of the image it runs when started | Compared as usual, except for a public registry deployment, which is only compared when its registry is switched |
| Stopped native (ZIP) deployment | Can't be read                                       | The update stops before changing anything                                                                        |

When the update stops, start the application, or check that it's responding, and run the update again. Use `-Force` to update anyway, once you're sure the new release can read your database, which the script can't check here. A native deployment's version can't be read while it's stopped, as it's only recorded inside the deployed package.

If your private registry requires you to sign in, the script can read a stopped container's version only from an Azure Container Registry in the cloud you're signed in to. It tries any other registry without credentials, and the update stops before changing anything if it can't read the version. `-Force` skips this check, but the update can only build images in an Azure Container Registry.

A private ACR image build also takes the container distro from `/api/status`. If it can't be read, supply `-ContainerType Debian` or `-ContainerType RHEL`.

Everything else, including the deployment type, the registry and the full configuration drift comparison, is read from Azure Resource Manager and isn't affected.

> **NOTE:** `/api/status` is read once, and not at all while the application is stopped. The request is bounded to 30 seconds, so a hung container can't stall the update.

> **NOTE:** For public registry container deployments, no restart is performed while the application is stopped, since a stopped application never pulls the image. Start the application to pick up the latest image.

### Container Images

The update script maintains container deployments that run Azure IPAM's own images, and keeps each one on the image a current deployment uses:

| Application  | Image                        |
|--------------|------------------------------|
| App Service  | `<registry>/ipam:latest`     |
| Function App | `<registry>/ipamfunc:latest` |

The registry is `registry.azureipam.com`, or your own Azure Container Registry for a private ACR deployment.

When your application runs another Azure IPAM image, the change plan switches it to the one above:

- **Legacy or development registry:** `azureipam.azurecr.io` and the development registry move to `registry.azureipam.com`.
- **Pinned tag:** A version tag such as `ipam:3.6.0`, or a digest, moves to `latest`. A pinned image never changes, so restarting the application can't update it.
- **Legacy Function image:** Function Apps deployed before v3.0.0 run `ipam-func`, an image of the Azure IPAM engine alone. They move to `ipamfunc`, which serves the same API. The UI stays off, since these deployments have no UI app registration.
- **Other application type's image:** An App Service that runs `ipamfunc`, or a Function App that runs `ipam`, moves to its own image.

On a public registry, the switch is one of the configuration changes. On a private registry, it happens once the new image is built, so the application keeps its current image if the build fails. If you decline the switch, the update stops when it couldn't change anything without it: for a pinned tag and on a private registry.

Any other image, such as one in a repository of your own, may be a build you maintain, so the update stops without changing anything, even with `-Force`. To have the update maintain the application, change its container image to the one above (see [how to configure a custom container in App Service](https://learn.microsoft.com/azure/app-service/configure-custom-container)), then run the update again.

> **NOTE:** Once a private ACR deployment moves from `ipam-func` to `ipamfunc`, nothing uses the `ipam-func` repository in your registry, so you can delete it.

### Managed Identity Access

Deployments created before v3.0.0 connect to Cosmos DB with the account key, which the `COSMOS_KEY` app setting reads from Key Vault, and their Key Vault uses access policies. Current deployments connect with Azure IPAM's managed identity instead. When the update finds a deployment like this, the change plan moves it to the current model:

- Gives the managed identity the **Cosmos DB Built-in Data Contributor** role on the Cosmos DB account
- Adds the `IDENTITY-ID` secret, holding the managed identity's client ID, and gives the managed identity the **Key Vault Secrets User** role
- Switches the Key Vault from access policies to Azure RBAC
- Adds the `MANAGED_IDENTITY_ID` app setting and removes `COSMOS_KEY`

The managed identity gets its roles and secret before the Key Vault switches, and the app settings change only once all of it succeeds. If any step fails, the application keeps using the key, and running the update again completes it (see [Managed Identity Access Failed](#managed-identity-access-failed)).

- **Permissions:** Assigning a role on the Key Vault takes more than Contributor. You need one of the Key Vault roles listed in [Prerequisites](#prerequisites), and Contributor on the subscription, as the change is deployed at subscription scope.
- **Key Vault access:** Access policies stop applying once the Key Vault uses Azure RBAC. If you or your automation manage its secrets, give each a Key Vault role, such as [Key Vault Secrets Officer](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/security#key-vault-secrets-officer). The Key Vault's other settings, including its network rules and tags, don't change. For more about the switch, see [Migrate to Azure role-based access control](https://learn.microsoft.com/azure/key-vault/general/rbac-migration).
- **Customized settings:** `COSMOS_KEY` is removed only while it holds the Key Vault reference the original templates created. If you changed it, it's kept, and Azure IPAM keeps using the key it points to.
- **When the access isn't given:** With `-SkipInfraUpdate`, the change plan leaves this access out and says why. It does the same if the script can't find the managed identity, the Key Vault or the Cosmos DB account, for example because they're in another subscription. The application keeps using the key, and a later update can complete the move.
- **Key Vault reference identity:** The app, and its staging slot if it has one, must read its Key Vault secrets with Azure IPAM's managed identity, as the deployment templates set it up. If either uses another identity, such as its system-assigned identity, switching the Key Vault would stop that identity reading the secrets. In that case, or when the script can't confirm which identity they use, the change plan leaves the access out and says why, and doesn't add the staging slot. To complete the move, check that Azure IPAM's managed identity can read the Key Vault's secrets, so switching doesn't interrupt the application, then set the **Key Vault reference identity** to it and run the update again. For how, see [Access vaults with a user-assigned identity](https://learn.microsoft.com/azure/app-service/app-service-key-vault-references#access-vaults-with-a-user-assigned-identity).

These deployments also have the `CLIENT_ID` and `CLIENT_SECRET` app settings, which current releases replace with `ENGINE_APP_ID` and `ENGINE_APP_SECRET`. The update adds the new settings, and removes the old ones when they hold the same values. If they hold different values, the old ones are kept, since they take precedence.

If Azure IPAM can't read its settings from Key Vault after the update, see [Key Vault Reference Not Resolved (App Service)](/troubleshooting/README.md#key-vault-reference-not-resolved-app-service).

> **NOTE:** The update leaves Cosmos DB key-based authentication enabled, along with the `COSMOS-KEY` secret (see [The Legacy `COSMOS-KEY` Secret](#the-legacy-cosmos-key-secret)). Once Azure IPAM uses its managed identity, you can [disable key-based authentication](https://learn.microsoft.com/azure/cosmos-db/how-to-connect-role-based-access-control) if nothing else uses the keys.

## Authenticate to Azure PowerShell

Before you run `update.ps1`, sign in to [Azure PowerShell](https://learn.microsoft.com/powershell/azure/install-azure-powershell) and select the subscription for your Azure IPAM deployment.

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

> **NOTE:** Set Azure CLI to the same subscription as Azure PowerShell. The script checks this before it changes anything.

For other ways to sign in, see [Sign in with Azure CLI](https://learn.microsoft.com/cli/azure/authenticate-azure-cli).

## Clone the GitHub Repo

```powershell
# Clone the Repository
git clone https://github.com/Azure/ipam.git

# Change to the Update Folder
cd ./ipam/update
```

Run `update.ps1` from this folder, as shown in the following sections.

## Update Scenarios and Usage

### Scenario 1: Standard Update (Public ACR or Native ZIP Deploy)

For most deployments, which use the public registry or native ZIP Deploy, run the script with just the required parameters:

```powershell
# Update with the Required Parameters
./update.ps1 -AppName "<your-ipam-app>" -ResourceGroupName "<your-ipam-rg>"
```

### Scenario 2: Private ACR Update

For deployments that use a private Azure Container Registry, the script detects the registry and builds a new container image:

```powershell
# Update a Private ACR Deployment (Detected Automatically)
./update.ps1 -AppName "<your-ipam-app>" -ResourceGroupName "<your-ipam-rg>"
```

### Scenario 3: ZIP Deploy from Custom Source

To update from a different GitHub user or repository, such as your own fork, optionally with a different ZIP file name:

```powershell
# Update from a Fork
./update.ps1 `
  -AppName "<your-ipam-app>" `
  -ResourceGroupName "<your-ipam-rg>" `
  -GitHubUserName "contoso" `
  -GitHubRepoName "ipam-fork"

# Update from a Fork with a Different ZIP File Name
./update.ps1 `
  -AppName "<your-ipam-app>" `
  -ResourceGroupName "<your-ipam-rg>" `
  -GitHubUserName "contoso" `
  -GitHubRepoName "ipam-fork" `
  -ZipFileName "ipam-custom.zip"
```

### Scenario 4: ZIP Deploy from Local File

To update from a local ZIP file, for testing or a custom build:

```powershell
# Update from a Local ZIP File
./update.ps1 `
  -AppName "<your-ipam-app>" `
  -ResourceGroupName "<your-ipam-rg>" `
  -ZipFilePath "./ipam-custom.zip"
```

### Scenario 5: ZIP Deploy with a Custom Download Folder (Optional)

By default, the script keeps the ZIP file in a temporary folder, where a later run reuses it as long as it still matches the release. Give it a folder of your own only if you want to choose where it's downloaded:

```powershell
# Update with a Custom Download Folder (the Folder Must Already Exist)
./update.ps1 `
  -AppName "<your-ipam-app>" `
  -ResourceGroupName "<your-ipam-rg>" `
  -AssetFolder "./assets"
```

## Update Script Parameters

| Parameter            | Type   | Required | Description                                                                                |
|----------------------|--------|----------|--------------------------------------------------------------------------------------------|
| `-AppName`           | String | Yes      | Name of your existing Azure IPAM App Service or Function App                               |
| `-ResourceGroupName` | String | Yes      | Resource group containing your App Service or Function App                                 |
| `-GitHubUserName`    | String | No       | GitHub user or organization to download the release from **<sup>1</sup>**                  |
| `-GitHubRepoName`    | String | No       | GitHub repository to download the release from **<sup>1</sup>**                            |
| `-ZipFileName`       | String | No       | ZIP file name to download from GitHub **<sup>1</sup>**                                     |
| `-ZipFilePath`       | String | No       | Path to local ZIP file for deployment **<sup>1</sup>**                                     |
| `-AssetFolder`       | String | No       | Folder to download the ZIP file to **<sup>1</sup>** **<sup>2</sup>**                       |
| `-ContainerType`     | String | No       | Container distro (`Debian` or `RHEL`) to build. Overrides auto-detection **<sup>3</sup>**  |
| `-SkipInfraUpdate`   | Switch | No       | Skips infrastructure changes: the `staging` slot and the managed identity's access         |
| `-Force`             | Switch | No       | Skips confirmation prompts and redeploys even if already up to date **<sup>4</sup>**       |
| `-Debug`             | Switch | No       | Writes verbose Azure deployment logs to `logs/debug_[timestamp].log`                       |

> **NOTE 1:** Only for native (non-container) deployments, which take their code either from a GitHub release (`-GitHubUserName`, `-GitHubRepoName`, `-ZipFileName` and `-AssetFolder`) or from a ZIP file (`-ZipFilePath`). You can't combine the two. A container deployment ignores the release parameters and says so, since public registry deployments pull the latest published image and private ACR deployments build from your local copy of the repository. If you pass `-ZipFilePath` for a container deployment, the update stops without changing anything, even with `-Force`, because the file can't be deployed to a container.

> **NOTE 2:** If you don't specify a folder, the script uses `azure-ipam-update` in your temporary folder, and removes the copies it kept there for earlier releases. A folder you specify is never cleaned up.

> **NOTE 3:** Only applies to App Service containers on a private ACR, which rebuild the container image. Other deployments ignore it and say so. When omitted, the distro is taken from the application's status API (`/api/status`), which the update also reads for the running version. Specify it when the application is stopped or not responding, or when the status API reports the wrong distro.

> **NOTE 4:** `-Force` applies **every** detected configuration change without prompting, including changes to your production site that recycle the application. It also bypasses the version comparison entirely, so it deploys a version older than the one running, or one that can't be compared with it. It doesn't deploy a release that's known to be unable to read your database (see [Version Updates and Compatibility](#version-updates-and-compatibility)). A normal (non-forced) run shows the change plan even when the versions stop it, so review one first if you want to see the plan before committing to it. If you run the script unattended, for example from a scheduled job, start it from a PowerShell step or with `pwsh -Command '$ErrorActionPreference = "Stop"; & ./update.ps1 -AppName "<your-ipam-app>" -ResourceGroupName "<your-ipam-rg>" -Force; exit $LASTEXITCODE'` rather than `pwsh -File`, so the job receives the script's exit code (see [PowerShell issue #23887](https://github.com/PowerShell/PowerShell/issues/23887)). Setting `$ErrorActionPreference` first also returns a non-zero exit code when PowerShell rejects the parameters, such as a misspelled name or a combination the script doesn't accept, before the script runs.

## Update Process Flow

The update script works through the following stages, choosing the update method that matches your deployment:

### Application Discovery and Validation

- Verifies the specified App Service or Function App exists in the subscription
- Detects the application type (App Service vs Function App, Container vs Native)
- Checks for legacy Docker Compose deployments (redirects to migration guide if found)
- Determines deployment architecture (Public ACR, Private ACR or Native ZIP Deploy)

### Release Download (Native Deployments)

For native deployments, the script gets the release before it changes anything, so the Python runtime is always set from the code being deployed and a problem with the download leaves your deployment as it was:

- Finds the latest release in the repository set by `-GitHubUserName` and `-GitHubRepoName`, and checks that its ZIP file is attached
- Compares the release's version with the running version, as described in [Version Comparison](#version-comparison), before downloading anything
- Downloads the ZIP file and checks it against the SHA-256 digest GitHub publishes for it
- Reuses the ZIP file from an earlier run when it still matches, so running the update again doesn't download the same release twice
- Stops without changing anything if GitHub can't be reached, the download doesn't match or the release's ZIP file hasn't been uploaded yet, which can happen for a few minutes after a release is published

When the version comparison stops the update, the ZIP file isn't downloaded. The script reads only the release's small version file, which holds the Python version the change plan needs. If GitHub doesn't return it, for example because of its request limit, the script downloads the ZIP file instead.

This stage is skipped when you give the script a ZIP file with `-ZipFilePath`.

### Version Comparison

Before it changes anything, the script compares the version your application runs with the version the update would deploy, as described in [Version Updates and Compatibility](#version-updates-and-compatibility). If the new version is older, or the two can't be compared, it shows the change plan and then stops.

A private ACR deployment also checks everything its image build needs at this point: the registry's resource group, the Azure CLI and the container distro. A problem with any of them stops the update before anything changes.

### Configuration Drift Detection and Remediation

Azure IPAM has evolved since earlier releases, and a deployment created with an older version can differ from what a fresh deployment produces today. Before updating any code, the script compares your deployment against the **current** deployment templates, shows you exactly what differs and asks for approval before changing anything.

Detection is based entirely on the **actual state of your Azure resources**, not on which version you originally deployed, so each difference is evaluated independently. A deployment that is already partially current only sees the items it actually needs.

Drift that may be detected and remediated:

| Item                    | Description                                                                                                                       |
|-------------------------|-----------------------------------------------------------------------------------------------------------------------------------|
| Container image         | Switches the application to Azure IPAM's standard image (see [Container Images](#container-images))                               |
| Runtime stack           | Aligns the Python version with the version the ZIP file being deployed targets                                                    |
| Startup command         | Aligns the App Service startup command with the current release                                                                   |
| Health check            | Configures the `/api/status` health check endpoint if missing                                                                     |
| Managed identity access | Gives the managed identity the Key Vault and Cosmos DB access it needs (see [Managed Identity Access](#managed-identity-access))  |
| App settings            | Adds any missing baseline settings, and removes settings that no longer apply to your deployment type or that releases replaced   |
| Staging slot            | Creates the `staging` deployment slot if missing (see [Staging Slots](#staging-slots))                                            |

Key behaviors:

- **Nothing is changed without your approval.** The full list of changes is displayed first, then you're prompted to continue. Use `-Force` to apply without prompting.
- **Your customizations are preserved.** Existing values are *never* overwritten. Only settings that are missing entirely are added. Settings you've added yourself are never modified or removed.
- **Removal is tightly scoped.** Only settings that Azure IPAM owns *and* that no longer apply to your deployment type can be removed (for example, `SCM_DO_BUILD_DURING_DEPLOYMENT` on an internet-restricted cloud deployment that now uses `WEBSITE_RUN_FROM_PACKAGE`). The same goes for settings a release replaced, and only while removing them leaves the application unchanged (see [Managed Identity Access](#managed-identity-access)). Instance-specific settings, such as storage connection strings, the content share and Application Insights keys, are never touched.
- **Platform-managed settings are left alone.** The `DOCKER_REGISTRY_SERVER_*` settings are only required for registries that use stored credentials. Azure IPAM pulls its images anonymously (public registry) or with a managed identity (private ACR), so App Service adds and removes these settings on its own, and the update script doesn't manage them.
- **Production and the staging slot get the same Azure IPAM configuration.** When a staging slot exists, the settings Azure IPAM manages are applied to both. When the update creates the slot, it copies production's app settings to it, including ones you've added yourself. Settings you add or change on production after that aren't copied to the slot (see [Staging Slots](#staging-slots)).
- **An image change never downgrades.** If the standard image is older than the running version, the image stays unchanged, as described in [Version Updates and Compatibility](/update/README.md#version-updates-and-compatibility).
- **Safe to re-run.** A converged deployment reports *"Configuration is up to date, no changes required"* and moves straight to the code update.

> **NOTE:** Applying configuration changes recycles the application, so expect a brief interruption. Production is converged **before** the staging slot, so a newly created slot inherits the corrected configuration rather than the old one.

Use `-SkipInfraUpdate` to skip infrastructure changes: creating the staging slot and giving the managed identity of a deployment created before v3.0.0 its access. Legacy Docker Compose deployments aren't handled here. The script points them to the [migration guide](/migration/README.md).

### Deployment Type Detection and Processing

#### For Public ACR Container Deployments

- Detects use of public Azure Container Registry (`registry.azureipam.com`, or the legacy `azureipam.azurecr.io`) by examining `LinuxFxVersion`
- Compares the running version against the version label on the registry image before any configuration change, and **skips the restart when already up to date** (override with `-Force`)
- Restarts the application to pull the latest container image from the registry
- If the image was switched during drift remediation, the application is already recycling and pulling the new image, so no additional restart is performed
- Nothing is built or deployed, so the update ends here

#### For Private ACR Container Deployments

- Compares the running version against the repository before any configuration change, and **skips the image build when already up to date** (override with `-Force`)
- When an image will be built, checks everything the build needs before any configuration change:
  - Locates the private ACR in the App Service's resource group
    - The script only attempts an automated build when the registry is in that resource group; if it is located elsewhere, the script outlines the manual image-update steps and stops (see [Container Build Failures](#container-build-failures))
  - Verifies Azure CLI version (minimum `2.35.0`) and authentication status
  - Ensures Azure PowerShell and Azure CLI contexts match
  - Resolves the container distribution type (Debian/RHEL), either from `-ContainerType` or from the application's `/api/status` endpoint
    - App Service containers only; Function containers use a fixed Dockerfile
    - If it can't be resolved, the script explains why and stops, listing the `-ContainerType` values to choose from
- Builds new container images using `az acr build` with appropriate Dockerfile
- Tags images with both the current version and `latest` (`ipam:<version>` + `ipam:latest`, or `ipamfunc:<version>` + `ipamfunc:latest`) and pushes them to the private registry
- Switches the application to the image it just built, when the change plan includes that switch (see [Container Images](#container-images)), which restarts it
- Otherwise restarts the application, unless it was already stopped
- Captures and logs build errors if container build fails

#### For Native ZIP Deploy Deployments

- Compares the currently running version (via the `/api/status` endpoint) against the latest GitHub release, or the ZIP file given with `-ZipFilePath`, and **skips the deployment if already up to date**
  - Use `-Force` to redeploy anyway
  - The deployment isn't skipped when the configuration changes switch the Python runtime or the run-from-package setting, as the deployed code has to match them
- Deploys the ZIP file from the [Release Download](#release-download-native-deployments) stage, or the one given with `-ZipFilePath`
- Stops before deploying if the App Service or Function App doesn't run the Python version the ZIP file targets, which happens only if you declined the configuration changes
- Performs ZIP Deploy to App Service using PowerShell cmdlets
- Falls back to Kudu API if standard ZIP Deploy using Azure PowerShell fails
- Handles retry logic for deployment failures (3 attempts)

### Restart and Validation

- Restarts the App Service or Function App
- Implements retry logic for restart failures
- Provides status updates throughout the process

## Staging Slots

Current Azure IPAM deployments provision a **`staging` [deployment slot](https://learn.microsoft.com/azure/app-service/deploy-staging-slots)** alongside the production site.

This additional deployment slot:

- Runs on the **same App Service plan** at no additional plan cost
- Reuses the **same managed identity**, so it inherits Key Vault and Cosmos DB access automatically
- Is created **disabled** so it consumes no runtime capacity until needed
- Gets the same Azure IPAM configuration as production, as groundwork for future **slot-swap** upgrades (deploy to the slot, validate, then swap)

When the update can't create the slot, it leaves it out, says why and updates everything else as normal. The slot needs:

- **A suitable plan:** Deployment slots need an App Service plan in the Standard tier or higher, so an app on a lower tier, such as Basic, doesn't get one.
- **Azure IPAM's managed identity for image pulls:** If a container app pulls its image from a private registry with a managed identity, it must be the one Azure IPAM uses, as the deployment templates set it up. The slot pulls its image with that identity, which may not have access to the registry if production uses another. To get the slot, give Azure IPAM's managed identity permission to pull from the registry, set the app to pull with it and run the update again. For how, see [Use managed identity to pull an image from Azure Container Registry](https://learn.microsoft.com/azure/app-service/configure-custom-container#use-managed-identity-to-pull-an-image-from-azure-container-registry).

When you run `update.ps1` against an older deployment that predates slots, the script auto-detects the missing slot and includes it in the change plan (see [Configuration Drift Detection and Remediation](#configuration-drift-detection-and-remediation)). Use `-SkipInfraUpdate` to bypass it, or `-Force` to add it without the confirmation prompt.

> **NOTE:** Adding the slot is **additive**, so production isn't changed. The new slot gets a copy of production's app settings, including ones you've added yourself, plus any Azure IPAM settings production is missing. A Function App's slot gets its own content share rather than production's, so deploying to the slot can't overwrite production's code.

> [!IMPORTANT]
> Before you swap slots yourself, check that the `staging` slot has the app settings you've added or changed on production since the slot was created, such as `IPAM_UI_URL` or an Application Insights connection string. The update script doesn't copy them to the slot, and app settings move with the code in a swap, so a setting the slot lacks is removed from production. For what a swap moves, see [Which settings are swapped](https://learn.microsoft.com/azure/app-service/deploy-staging-slots#which-settings-are-swapped).

### Virtual Network Integration on the Staging Slot

If your production App Service or Function App uses **regional virtual network integration**, the update adds the same integration to the new slot. If it can't, for example because of subnet capacity, delegation or permissions, the slot is still created **without** virtual network integration, and the script reports the production subnet's details, with its full resource ID in the log, so you can add it yourself.

To add virtual network integration to the `staging` slot yourself:

#### Azure Portal

1. Open your App Service or Function App, select **Deployment slots**, then select the **staging** slot.
2. Select **Networking**, then add virtual network integration.
3. Select the **same virtual network and subnet** as the production site, then select **Connect**.

#### Azure CLI

```bash
az webapp vnet-integration add \
  --resource-group "<your-ipam-rg>" \
  --name "<your-ipam-app>" \
  --slot staging \
  --vnet "/subscriptions/<subscription-id>/resourceGroups/<vnet-rg>/providers/Microsoft.Network/virtualNetworks/<vnet-name>" \
  --subnet "<subnet-name>"
```

#### Azure PowerShell

```powershell
# Full Resource ID of the Production Site's Subnet
$subnetId = "/subscriptions/<subscription-id>/resourceGroups/<vnet-rg>/providers/Microsoft.Network/virtualNetworks/<vnet-name>/subnets/<subnet-name>"

$slot = Get-AzResource `
  -ResourceGroupName "<your-ipam-rg>" `
  -ResourceType "Microsoft.Web/sites/slots" `
  -ResourceName "<your-ipam-app>/staging"

$slot.Properties | Add-Member -NotePropertyName "virtualNetworkSubnetId" -NotePropertyValue $subnetId -Force

$slot | Set-AzResource -Force
```

> **NOTE:** The subnet must be delegated to **`Microsoft.Web/serverFarms`**. The Azure CLI command adds the delegation for you. With the Azure portal or Azure PowerShell, make sure the delegation is in place first.

> [!IMPORTANT]
> If your production site routes all outbound traffic through the virtual network (the `vnetRouteAllEnabled` site property, shown in the portal under **Networking** → **Outbound traffic configuration**), apply the same setting to the `staging` slot. Otherwise, outbound connections that depend on the virtual network, such as to a Cosmos DB account or Key Vault reachable only through private endpoints, could break after a slot swap.

> **NOTE:** Regional virtual network integration is configured **per slot**. The slot stays disabled until you explicitly start and swap it, so this can be completed at any time before your first slot-based upgrade.

## Changes Not Made Automatically

Some differences between older and current deployments are deliberately left alone, either because they are harmless or because changing them requires permissions well beyond what the update script needs to do its job.

### The Legacy `COSMOS-KEY` Secret

Deployments created before v3.0.0 keep the Cosmos DB account key in a `COSMOS-KEY` secret in Key Vault, which their `COSMOS_KEY` app setting reads. Once the update moves Azure IPAM to its managed identity (see [Managed Identity Access](#managed-identity-access)), Azure IPAM no longer uses the secret, but the update leaves it in place.

Removing a secret is a Key Vault **data-plane** operation. Once Azure IPAM's Key Vault uses Azure RBAC, only the Azure IPAM managed identity has a data-plane role (**Key Vault Secrets User**). Nobody else has data-plane access by default, including the person who deployed Azure IPAM. Removing the secret therefore means granting yourself **Key Vault Secrets Officer** first, which is a deliberate, auditable decision rather than something an update script should do on your behalf.

If you want to remove it:

1. Assign yourself the [Key Vault Secrets Officer](https://learn.microsoft.com/azure/role-based-access-control/built-in-roles/security#key-vault-secrets-officer) role on the Azure IPAM Key Vault.
2. Confirm nothing uses the secret, such as a `COSMOS_KEY` app setting or your own automation.
3. Remove it:

   ```powershell
   Remove-AzKeyVaultSecret -VaultName "<your-ipam-kv>" -Name "COSMOS-KEY"
   ```

4. Remove the role assignment you gave yourself in step 1.

> **NOTE:** Azure IPAM Key Vaults have soft delete and purge protection enabled, so the secret is recoverable for 90 days with `Undo-AzKeyVaultSecretRemoval`.

> [!IMPORTANT]
> Removing the secret deletes a *stored copy* of the key, but does **not** revoke it. The Cosmos DB account key itself remains valid. If the value may have been exposed, [rotate the Cosmos DB key](https://learn.microsoft.com/azure/cosmos-db/how-to-rotate-keys) as well.

### Microsoft Entra Implicit Grant Flow

UI app registrations created by older Azure IPAM versions have the implicit grant flow enabled (**Access tokens** and **ID tokens**). Current deployments no longer set these.

This has **no effect** in Azure IPAM's configuration. These settings apply to the *Web* platform, while Azure IPAM only registers a *Single-page application* redirect URI and signs in with the authorization code flow with PKCE. You don't need to do anything, but security tools may flag it. To clear it:

1. Select **Microsoft Entra ID** → **App registrations** → your Azure IPAM **UI** application.
2. Select **Authentication**.
3. Under **Implicit grant and hybrid flows**, clear both **Access tokens** and **ID tokens**.
4. Select **Save**.

> **NOTE:** The update script doesn't change Microsoft Entra objects, because that needs app registration permissions that infrastructure operators often don't have.

## Monitoring the Update Process

### Update Logs

The update script writes detailed logs to the `logs` folder:

- **Update log:** `logs/update_[timestamp].log`, a full transcript of the console output
- **Detail log:** `logs/detail_[timestamp].log`, a structured log with error details if something goes wrong
- **Debug log:** `logs/debug_[timestamp].log`, verbose Azure deployment logs, written only with `-Debug`

### Container Build Monitoring (Private ACR)

For private ACR deployments, the container build works like this:

1. **Build start:** The script runs `az acr build` with the `--no-logs` parameter and reports that the build is queued.
2. **Build progress:** You can follow the build in the Azure portal, in the container registry's task runs.
3. **Errors:** If the build fails, the script gets the build ID from the output and fetches the detailed error logs through the REST API.

### ZIP Deploy Monitoring (Native Deployments)

For native deployments:

1. **Download:** Before changing anything, the script finds the latest release through the GitHub API, then downloads its ZIP file and checks its SHA-256 digest, or reuses the copy from an earlier run.
2. **Upload:** The script first tries `Publish-AzWebApp`, and falls back to the Kudu API if that fails.
3. **Completion:** Allow about 5 minutes for ZIP Deploy to finish, as the script's output notes.

## Post-Update Verification

After the update, check your Azure IPAM deployment.

### Application Health Check

Check that the application is running and healthy:

![Check App Service Health](./images/app_service_health.png)

### Version Verification

Check that the update worked by calling the status API:

```powershell
# Check the Version with the Status API
$ipamHost = "<your-ipam-host>"
$status = Invoke-RestMethod -Uri "https://$ipamHost/api/status" -Method Get
Write-Host "Current Version: $($status.version)"
```

Example output:

```text
Current Version: 4.0.0
```

Example of the full response body:

```json
{
  "status": "OK",
  "version": "4.0.0",
  "stack": "AppContainer",
  "environment": "AZURE_PUBLIC",
  "startTime": "2026-03-13T16:54:15Z",
  "serverTime": "2026-03-13T17:02:41Z",
  "mode": "production",
  "requiredSchema": 1,
  "container": {
    "imageId": "debian",
    "imageVersion": "13",
    "imageCodename": "trixie",
    "imagePrettyName": "Debian GNU/Linux 13 (trixie)"
  }
}
```

`startTime` is when the engine instance that answered started, and `serverTime` is its current time, both in UTC. To confirm the application restarted, note `serverTime` before you restart it, then check that `startTime` is later. Comparing two `startTime` values isn't enough when the application runs on more than one instance, as each instance reports its own.

`requiredSchema` is the lowest database schema version a release must support to read your data. It's `null` until Azure IPAM has read it from the database. The update script uses it to avoid deploying a release that can't (see [Version Updates and Compatibility](#version-updates-and-compatibility)).

`mode` tells you whether Azure IPAM is serving its API:

| Mode | Meaning |
|------|---------|
| `production` | Serving normally |
| `upgrading` | Preparing its database for the release you've deployed. This happens once after an update that changes how data is stored, and on a new deployment's first start. It usually completes within a few minutes, and Azure IPAM resumes serving as soon as it does |
| `upgradeFailed` | Preparing the database stopped on an error. `/api/health` reports the cause and the Application Log contains the full error. See [Database Preparation Failed (Update)](/troubleshooting/README.md#database-preparation-failed-update) |
| `staging` | Running on a deployment slot that hasn't been swapped into production yet |
| `incompatible` | This release is too old for the data in the database, which a later release has changed in a way this one can't read. An instance that's already running normally switches to this mode within a minute of the change. Update to the later release |
| `databaseUnavailable` | Azure IPAM can't access its Cosmos DB database, or hasn't been able to confirm the version of its data for five minutes, and checks again every minute. `/api/health` reports the cause and the Application Log contains the full error. See [Database Unavailable](/troubleshooting/README.md#database-unavailable) |

In every mode except `production`, every API route except `/api/status` and `/api/health` returns `503 Service Unavailable`, and the interface shows a notice explaining why it isn't available. It loads automatically once Azure IPAM is serving again. While `upgrading` or `databaseUnavailable`, the response includes a `Retry-After` header with the number of seconds to wait before trying again. New modes may be added.

> **NOTE:** Until v5.0.0, `container` also repeats these details under the names earlier releases used. Those names are deprecated, so read the names shown here. See [Deprecated Names](/api/README.md#deprecated-names).

Check that the version matches the latest release on the [Azure IPAM releases page](https://github.com/Azure/ipam/releases).

### Functionality Testing

Run some basic checks:

- Sign in to Azure IPAM
- Check that your existing Spaces and Blocks are there
- Try some basic tasks, such as viewing networks and Reservations
- Check that the API responds as expected

## Troubleshooting

### Common Issues and Solutions

#### Application Not Found

The update stops before changing anything, with this message:

```text
❌ Application not found in current subscription!
```

The script can't find the App Service or Function App named by `-AppName` and `-ResourceGroupName` in the subscription Azure PowerShell uses. This also happens when Azure PowerShell isn't signed in.

1. Check that `-AppName` and `-ResourceGroupName` are correct.
2. Sign in to Azure PowerShell, and set it to the subscription containing your Azure IPAM deployment, as described in [Authenticate to Azure PowerShell](#authenticate-to-azure-powershell).

#### Azure PowerShell and Azure CLI Use Different Subscriptions

For a private ACR deployment, the update stops before changing anything, with this message:

```text
❌ Azure PowerShell and Azure CLI must be set to the same context! Nothing was changed.
```

Check both, and set Azure CLI to the subscription Azure PowerShell uses, as described in [Authenticate to Azure CLI](#authenticate-to-azure-cli):

```powershell
# Check the Azure PowerShell Context
Get-AzContext
```

```bash
# Check the Azure CLI Context
az account show
```

#### Container Build Failures

The private ACR container build fails, or the script can't build the image because the registry is outside the App Service's resource group.

1. Review the build error in the script's output and in `logs/detail_[timestamp].log`.
2. Check that the account you signed in to Azure CLI with can push to the registry, and that the registry has enough storage.
3. Review the registry's task runs in the Azure portal.
4. Check that the application's `/api/status` endpoint responds, since the script uses it to detect the container distro. If it can't respond, specify `-ContainerType`.
5. Build and push the image yourself, as described in [Building and Updating Production Container Images Using a Private ACR](/development/README.md#building-and-updating-production-container-images-using-a-private-acr).

> **NOTE:** The update script only builds the image automatically when the private ACR is in the **same resource group** as the App Service. If it's in a different resource group, the script skips the build and points you here. Build and push a new image yourself, as described in the Development Guide, then restart the App Service or Function App so it pulls the new image.

#### ZIP Deploy Failures

ZIP Deploy fails for a native deployment.

1. Check the script's output. It retries with the Kudu API if `Publish-AzWebApp` fails.
2. Check the App Service deployment logs in the Azure portal.
3. Check that the App Service plan has enough storage space.
4. Make sure the GitHub release contains the ZIP file name you specified (`ipam.zip` by default).
5. If the script reports that GitHub is limiting requests from your network, run it again later, or download the release yourself and pass it with `-ZipFilePath`.

#### Legacy Docker Compose Detection

The update stops before changing anything, with this message:

```text
Manual Migration Required
This deployment uses the legacy Docker Compose configuration, which is no longer
supported and cannot be updated automatically.

To migrate to the current single-container deployment, follow the migration guide:
  https://azure.github.io/ipam/#/migration/README
```

Follow the [Azure IPAM Legacy Migration Guide](/migration/README.md) instead of using the update script.

#### Managed Identity Access Failed

The update stops after *Granting the managed identity access to Key Vault and Cosmos DB* fails:

```text
🔧 Granting the managed identity access to Key Vault and Cosmos DB... ❌ Failed
⚠️ 11:52:52 AM - Error: Code=AuthorizationFailed; Message=The client '<client-id>' with object id '<object-id>' does not have authorization to perform action 'Microsoft.Resources/deployments/validate/action' over scope '/subscriptions/<subscription-id>' or the scope is invalid. If access was recently granted, please refresh your credentials.
ℹ️ The application's configuration wasn't changed; once the problem is resolved, run the update again
```

The update gives the managed identity of a deployment created before v3.0.0 its access before it changes anything else (see [Managed Identity Access](#managed-identity-access)), so the application is unchanged and keeps using the Cosmos DB key. A role or secret added before the failure stays, which does no harm, and running the update again repeats the whole step.

Find the cause in the error the script shows, which is also in `logs/detail_[timestamp].log`, then run the update again.

- **`AuthorizationFailed`:** The signed-in account is missing a role from the [Prerequisites](#prerequisites). Assigning the role on the Key Vault needs one of the Key Vault roles listed there, and the deployment needs Contributor on the subscription. Ask for them, or have someone who has them run the update. To update without moving to the managed identity for now, run the update with `-SkipInfraUpdate`.
- **`RoleAssignmentExists`:** The managed identity already has the **Key Vault Secrets User** role on the Key Vault, through an assignment added outside the update, and Azure doesn't allow a second assignment of the same role. The error gives the existing assignment's ID, without hyphens. Remove that assignment as shown below, then run the update again, which adds its own.

##### Azure PowerShell

```powershell
# Remove the Role Assignment Named in the Error
$keyVault = Get-AzKeyVault -ResourceGroupName "<your-ipam-rg>" -VaultName "<your-ipam-kv>"

Get-AzRoleAssignment -Scope $keyVault.ResourceId |
  Where-Object { $_.RoleAssignmentName.Replace("-", "") -eq "<role-assignment-id>" } |
  Remove-AzRoleAssignment
```

##### Azure CLI

```bash
# Remove the Role Assignment Named in the Error
az role assignment delete \
  --ids "/subscriptions/<subscription-id>/resourceGroups/<your-ipam-rg>/providers/Microsoft.KeyVault/vaults/<your-ipam-kv>/providers/Microsoft.Authorization/roleAssignments/<role-assignment-id>"
```

### Health Check Issues

If configuring the health check fails:

1. Check your permissions on the App Service or Function App.
2. Check that the `/api/status` endpoint responds.
3. If needed, configure the health check yourself in the Azure portal.

### Getting Help

If you run into a problem this guide doesn't cover:

1. **Review the logs:** Check the script's output and the log files described in [Update Logs](#update-logs).
2. **Check the prerequisites:** Make sure you have the [required roles](#prerequisites).
3. **Check the Troubleshooting guide:** See [Troubleshooting](/troubleshooting/README.md) for problems with Azure IPAM itself.
4. **Check Azure status:** Check that Azure services are working on the [Azure status](https://azure.status.microsoft/status) page.
5. **Report an issue:** [Report an issue](https://github.com/Azure/ipam/issues/new?template=bug_report.yml) on GitHub, and please include the relevant log files and error messages.

## Update Best Practices

### Maintenance Windows

- Schedule updates during maintenance windows to reduce the impact
- For container deployments, expect a few minutes of downtime while the application restarts
- For ZIP deployments, allow up to 10 minutes for the whole update, including about 5 minutes of downtime while the package deploys
- After an update that changes how data is stored, allow a few more minutes while Azure IPAM prepares its database. The interface shows *Preparing the database* and the API returns `503` until it completes, as described in [Version Verification](/update/README.md#version-verification)
- Once the new release is serving, Azure IPAM reloads the page for anyone who had it open during the update, or prompts them to reload it, so their browser doesn't continue to run the previous release's interface

### Testing Updates

- Test updates in a development or test environment first
- Check that everything works there before updating production
- Take a backup before updating critical production environments

### Frequency Recommendations

- Review and apply updates monthly, or as security fixes are released
- Watch the [Azure IPAM repository](https://github.com/Azure/ipam) for release notifications
  - See [GitHub's guide on configuring repository watch settings](https://docs.github.com/en/subscriptions-and-notifications/get-started/configuring-notifications#configuring-your-watch-settings-for-an-individual-repository) to set up custom notifications for releases only

### Rollback Planning

- Make sure recent backups are available before updating
- Know how to back up and restore your App Service or Function App
- Consider taking a manual backup before major version updates
- After an update that changes how data is stored, an earlier release may no longer run against the database (see [Version Updates and Compatibility](#version-updates-and-compatibility))

---

For additional information about Azure IPAM deployment and management, refer to the [Deployment Guide](/deployment/README.md)
