# Example Scripts

Standalone scripts for interacting with the Azure IPAM API. These are not used by the [Bicep](../azure-eslz/) or [Terraform](../ipam-terraform/) examples — they are provided as reference implementations for teams that want to integrate Azure IPAM into their own tooling or ad-hoc workflows.

## Scripts

| Script | Language | Description |
|--------|----------|-------------|
| `New-IpamReservation.ps1` | PowerShell | Create a CIDR reservation in a given Space and Block |
| `new-ipam-reservation.sh` | Bash | Create a CIDR reservation in a given Space and Block |
| `get-ipam-token.sh` | Bash | Obtain a bearer token for the Azure IPAM Engine API |

## Prerequisites

**PowerShell scripts** require:

- [PowerShell](https://learn.microsoft.com/powershell/scripting/install/install-powershell) 7.2 or later
- [Azure PowerShell](https://learn.microsoft.com/powershell/azure/install-azure-powershell) (Az module) 11.5 or later, for the `-AsSecureString` parameter of `Get-AzAccessToken`
- An authenticated session (`Connect-AzAccount`)

**Bash scripts** require:

- [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli)
- [curl](https://curl.se/) 7.76 or later, for the `--fail-with-body` option
- [jq](https://jqlang.github.io/jq/) (for JSON parsing)
- An authenticated session (`az login`)

The reservation scripts stop with the API's error message and a non-zero exit code if the request fails, so you can call them from a pipeline.

## Usage

Each script contains configuration variables at the top that you'll need to edit before running (IPAM endpoint, API scope, Space, Block, etc.). See the comments in each script for details.

## Related Documentation

- [API Documentation](../../docs/api/README.md) — Full API reference
- [Automation Patterns](../../docs/automation/README.md) — Common integration strategies
