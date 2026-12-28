# Azure Landing Zone with IPAM Integration

This example demonstrates how to integrate Azure IPAM into a landing zone deployment using Bicep. It automates the full **reserve → deploy → tag** workflow:

1. **Reserve** — A Bicep deployment script calls the Azure IPAM API to reserve a CIDR block of the requested size.
2. **Deploy** — The reserved CIDR is used as the address space for a new Azure virtual network.
3. **Tag** — The virtual network is tagged with the IPAM reservation ID (`X-IPAM-RES-ID`), which allows Azure IPAM to automatically detect and settle the reservation.

## Architecture

The deployment creates two resource groups and the following resources:

| Resource Group | Resources |
|----------------|-----------|
| `{prefix}-SharedSvcs-rg` | User-Assigned Managed Identity, Log Analytics Workspace, Key Vault |
| `{prefix}-NetworkSvcs-rg` | Deployment Script (IPAM reservation), Virtual Network |

The deployment script uses the managed identity only to get a token for the Azure IPAM API. The identity needs no Azure roles and doesn't need to be an Azure IPAM administrator to create a Reservation. The account you deploy with creates the storage account and container instance that run the script (see [Configure the minimum permissions](https://learn.microsoft.com/azure/azure-resource-manager/bicep/deployment-script-bicep#configure-the-minimum-permissions)).

> **NOTE:** Earlier versions of this example gave the managed identity the **Contributor** role on one of the resource groups they created. Deploying again doesn't remove it. If you've used an earlier version, open **Access control (IAM)** on both of those resource groups and delete the identity's role assignment. You need a role that can delete role assignments, such as **Owner**.

## Prerequisites

- [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) or [Azure PowerShell](https://learn.microsoft.com/powershell/azure/install-azure-powershell)
- [Bicep CLI](https://learn.microsoft.com/azure/azure-resource-manager/bicep/install) v0.40.2 or later
  - Azure PowerShell runs the Bicep CLI on your `PATH`, but Azure CLI keeps its own copy. If you deploy with Azure CLI, check its version with `az bicep version` and update it with `az bicep upgrade`.
- A running Azure IPAM instance with at least one Space and Block configured
- **Contributor** on the subscription for the account you deploy with

## Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `landingZonePrefix` | `string` | Yes | Prefix used for all resource names |
| `location` | `string` | No | Azure region (defaults to deployment location) |
| `ipamApiScope` | `string` | Yes | API scope for the IPAM Engine App Registration (e.g., `api://<client-id>`) |
| `ipamEndpoint` | `string` | Yes | Base URL of your IPAM instance (e.g., `https://myipam.azurewebsites.net`) |
| `ipamSpace` | `string` | Yes | IPAM Space containing the target Block |
| `ipamBlock` | `string` | Yes | IPAM Block to reserve address space from |
| `reservationSize` | `int` | No | CIDR mask size for the reservation (default: `24`) |

## Deployment

```bash
az deployment sub create \
  --location eastus \
  --template-file main.bicep \
  --parameters \
    landingZonePrefix='contoso' \
    ipamApiScope='api://xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx' \
    ipamEndpoint='https://myipam.azurewebsites.net' \
    ipamSpace='CoreNetworking' \
    ipamBlock='EastUS' \
    reservationSize=24
```

## Files

| File | Description |
|------|-------------|
| `main.bicep` | Subscription-scoped orchestrator |
| `fetchAddressPrefix.bicep` | Deployment script that calls the IPAM reservation API |
| `vnet.bicep` | Virtual network with IPAM reservation tag |
| `managedIdentity.bicep` | User-assigned managed identity |
| `keyVault.bicep` | Key Vault with Azure RBAC authorization |
| `logAnalytics.bicep` | Log Analytics workspace |

## Standalone Script Examples

The [`examples/scripts/`](../scripts/) directory contains standalone Bash and PowerShell scripts for calling the Azure IPAM API outside of a Bicep or Terraform deployment.

## Related Documentation

- [Automation Patterns](../../docs/automation/README.md) — Common patterns for integrating Azure IPAM into automated workflows
- [API Documentation](../../docs/api/README.md#reservations) — Reservation API endpoints and examples
- [How-To: Reservations](../../docs/how-to/README.md#reservations) — Managing reservations through the UI
