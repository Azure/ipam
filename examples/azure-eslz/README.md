# Azure Landing Zone with Azure IPAM Integration

This example shows how to use Azure IPAM in a landing zone you deploy with Bicep. It reserves address space, then creates a virtual network with it:

1. **Reserve:** A Bicep deployment script calls the Azure IPAM API to reserve a CIDR range of the size you need.
2. **Deploy:** The template creates a virtual network with the reserved CIDR range as its address space, and tags it with the Reservation ID (`X-IPAM-RES-ID`).
3. **Settle:** Azure IPAM finds the tagged virtual network and settles the Reservation.

## Architecture

The deployment creates two resource groups and the following resources:

| Resource Group | Resources |
|----------------|-----------|
| `<landing-zone-prefix>-SharedSvcs-rg` | User-assigned managed identity, Log Analytics workspace and Key Vault |
| `<landing-zone-prefix>-NetworkSvcs-rg` | Virtual network and the deployment script that creates the Reservation |

The deployment script uses the managed identity only to get a token for the Azure IPAM API. The identity needs no Azure roles and doesn't need to be an Azure IPAM administrator to create a Reservation. The account you deploy with creates the storage account and container instance that run the script (see [Configure the minimum permissions](https://learn.microsoft.com/azure/azure-resource-manager/bicep/deployment-script-bicep#configure-the-minimum-permissions)).

> **NOTE:** Earlier versions of this example gave the managed identity the **Contributor** role on one of the resource groups they created. Deploying again doesn't remove it. If you've used an earlier version, open **Access control (IAM)** on both of those resource groups and delete the identity's role assignment. You need a role that can delete role assignments, such as **Owner**.

## Prerequisites

- [Azure PowerShell](https://learn.microsoft.com/powershell/azure/install-azure-powershell) or [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli)
- [Bicep CLI](https://learn.microsoft.com/azure/azure-resource-manager/bicep/install) 0.40.2 or later
  - Azure PowerShell runs the Bicep CLI on your `PATH`, but Azure CLI keeps its own copy. If you deploy with Azure CLI, check its version with `az bicep version` and update it with `az bicep upgrade`.
- An Azure IPAM deployment with a Space and Block to reserve address space from
- **Contributor** on the subscription for the account you deploy with

## Parameters

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `landingZonePrefix` | `string` | Yes | Prefix for the names of the resource groups, virtual network, managed identity, Key Vault and Log Analytics workspace. Up to 7 characters, as Azure limits the length of a Key Vault name. |
| `location` | `string` | No | Azure region for the resources. Defaults to the deployment's location. |
| `ipamApiScope` | `string` | Yes | Application ID URI of the Engine app registration, in the form `api://<engine-app-id>` |
| `ipamEndpoint` | `string` | Yes | URL of your Azure IPAM site without a trailing slash, such as `https://ipam.contoso.com` |
| `ipamSpace` | `string` | Yes | Name of the Space that contains the Block |
| `ipamBlock` | `string` | Yes | Name of the Block to reserve address space from |
| `reservationSize` | `int` | No | Size of the Reservation, as a CIDR mask. Defaults to `24`. |

## Deployment

> **WARNING:** Use this example to create a landing zone, not to update one. Deploying the same landing zone again can create a second Reservation and change the virtual network's address space.

Run the following from the `examples/azure-eslz` folder.

### Azure PowerShell

```powershell
# Deploy the Landing Zone
New-AzSubscriptionDeployment `
  -Location "<location>" `
  -TemplateFile "./main.bicep" `
  -landingZonePrefix "<landing-zone-prefix>" `
  -ipamApiScope "api://<engine-app-id>" `
  -ipamEndpoint "https://<your-ipam-host>" `
  -ipamSpace "<space-name>" `
  -ipamBlock "<block-name>" `
  -reservationSize 24
```

### Azure CLI

```bash
# Deploy the Landing Zone
az deployment sub create \
  --location "<location>" \
  --template-file "./main.bicep" \
  --parameters \
    landingZonePrefix="<landing-zone-prefix>" \
    ipamApiScope="api://<engine-app-id>" \
    ipamEndpoint="https://<your-ipam-host>" \
    ipamSpace="<space-name>" \
    ipamBlock="<block-name>" \
    reservationSize=24
```

## Files

| File | Description |
|------|-------------|
| `main.bicep` | Main template, deployed at subscription scope |
| `fetchAddressPrefix.bicep` | Deployment script that creates the Reservation |
| `vnet.bicep` | Virtual network tagged with the Reservation ID |
| `managedIdentity.bicep` | User-assigned managed identity |
| `keyVault.bicep` | Key Vault with Azure RBAC authorization |
| `logAnalytics.bicep` | Log Analytics workspace |

## Standalone Script Examples

To call the Azure IPAM API outside of a Bicep or Terraform deployment, use the PowerShell and Bash scripts in the [`examples/scripts`](../scripts/) folder.

## Related Documentation

- [Automation](../../docs/automation/README.md): Common ways to automate Azure IPAM
- [Reservations in the API guide](../../docs/api/README.md#reservations): Reservation endpoints and example calls
- [Reservations in the How-To](../../docs/how-to/README.md#reservations): Managing Reservations in the UI
