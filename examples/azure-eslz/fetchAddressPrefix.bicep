@description('Deployment Location')
param location string = resourceGroup().location

@description('Managed Identity Resource Id')
param managedIdentityId string

@description('API Scope for Access Token')
param ipamApiScope string

@description('Azure IPAM Endpoint')
param ipamEndpoint string

@description('IPAM Space')
param ipamSpace string

@description('IPAM Block')
param ipamBlock string

@description('Reservation size as a CIDR mask (e.g. 24 for a /24)')
param reservationSize int

var ipamUrl = '${ipamEndpoint}/api/spaces/${ipamSpace}/blocks/${ipamBlock}/reservations'

// The script only gets a token for the Azure IPAM API, so its identity needs no Azure roles. The account running
// the deployment creates the script's storage account and container instance.
// See: https://learn.microsoft.com/azure/azure-resource-manager/bicep/deployment-script-bicep#configure-the-minimum-permissions
resource fetchNetworkPrefix 'Microsoft.Resources/deploymentScripts@2023-08-01' = {
  name: 'fetchNetworkPrefix'
  location: location
  kind: 'AzurePowerShell'
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${managedIdentityId}': {}
    }
  }
  properties: {
    azPowerShellVersion: '15.0'
    timeout: 'PT1H'
    environmentVariables: [
      {
        name: 'IPAM_API_SCOPE'
        value: ipamApiScope
      }
      {
        name: 'IPAM_URL'
        value: ipamUrl
      }
      {
        name: 'RESERVATION_SIZE'
        value: string(reservationSize)
      }
    ]
    scriptContent: '''
      $accessToken = (Get-AzAccessToken -ResourceUrl $Env:IPAM_API_SCOPE).Token

      if ($accessToken -isnot [System.Security.SecureString]) {
        $accessToken = ConvertTo-SecureString $accessToken -AsPlainText -Force
      }

      $body = @{
          'size' = [int]$Env:RESERVATION_SIZE
      } | ConvertTo-Json

      $headers = @{
        'Accept' = 'application/json'
        'Content-Type' = 'application/json'
      }

      $response = Invoke-RestMethod `
        -Method 'Post' `
        -Uri $Env:IPAM_URL `
        -Authentication 'Bearer' `
        -Token $accessToken `
        -Headers $headers `
        -Body $body `
        -SkipHttpErrorCheck `
        -StatusCodeVariable 'statusCode'

      # Azure reports only the status code of a failed request, so include Azure IPAM's explanation
      if ($statusCode -ge 400) {
        throw "Azure IPAM couldn't create the reservation ($statusCode): $($response.error ?? ($response | ConvertTo-Json -Depth 5 -Compress))"
      }

      $DeploymentScriptOutputs = @{}
      $DeploymentScriptOutputs['cidr'] = $response.cidr
      $DeploymentScriptOutputs['reservationId'] = $response.id
    '''
    cleanupPreference: 'Always'
    retentionInterval: 'PT1H'
  }
}

output addressPrefix string = fetchNetworkPrefix.properties.outputs.cidr
output reservationId string = fetchNetworkPrefix.properties.outputs.reservationId
