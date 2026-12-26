@description('KeyVault Name')
param keyVaultName string

@description('Managed Identity PrincipalId')
param identityPrincipalId string

@description('Managed Identity ClientId')
param identityClientId string

@description('Log Analytics Worskpace ID')
param workspaceId string

@description('Whether to send the Key Vault\'s logs and metrics to the workspace. Off when another diagnostic setting already does, which Azure Monitor won\'t allow twice.')
param deployDiagnostics bool = true

var keyVaultUser = '4633458b-17de-408a-b874-0445c86b69e6'
var keyVaultUserId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', keyVaultUser)
var keyVaultUserRoleAssignmentId = guid(keyVaultUser, identityPrincipalId, keyVault.id)

// The existing Key Vault is left as it is here. keyVaultRbac.bicep switches it to Azure RBAC once the
// identity has its secret and role, carrying every other setting forward.
resource keyVault 'Microsoft.KeyVault/vaults@2025-05-01' existing = {
  name: keyVaultName
}

resource identityId 'Microsoft.KeyVault/vaults/secrets@2025-05-01' = {
  parent: keyVault
  name: 'IDENTITY-ID'
  properties: {
    value: identityClientId
  }
}

resource diagnosticSettings 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (deployDiagnostics) {
  name: 'diagSettings'
  scope: keyVault
  properties: {
    logs: [
      {
        categoryGroup: 'allLogs'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
    ]
    metrics: [
      {
        category: 'AllMetrics'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
    ]
    workspaceId: workspaceId
  }
}

resource keyVaultUserAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: keyVaultUserRoleAssignmentId
  scope: keyVault
  properties: {
    principalType: 'ServicePrincipal'
    roleDefinitionId: keyVaultUserId
    principalId: identityPrincipalId
  }
}

output keyVaultName string = keyVault.name
output keyVaultUri string = keyVault.properties.vaultUri

// The Key Vault as it stands, which keyVaultRbac.bicep redeploys once the identity has its access
output location string = keyVault.location
output tags object = keyVault.tags ?? {}
output properties object = keyVault.properties