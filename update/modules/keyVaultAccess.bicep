@description('KeyVault Name')
param keyVaultName string

@description('Managed Identity PrincipalId')
param identityPrincipalId string

@description('Managed Identity ClientId')
param identityClientId string

var keyVaultUser = '4633458b-17de-408a-b874-0445c86b69e6'
var keyVaultUserId = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', keyVaultUser)
var keyVaultUserRoleAssignmentId = guid(keyVaultUser, identityPrincipalId, keyVault.id)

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

resource keyVaultUserAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: keyVaultUserRoleAssignmentId
  scope: keyVault
  properties: {
    principalType: 'ServicePrincipal'
    roleDefinitionId: keyVaultUserId
    principalId: identityPrincipalId
  }
}

// The Key Vault as it stands, which keyVaultRbac.bicep redeploys once the identity has its access
output location string = keyVault.location
output tags object = keyVault.tags ?? {}
output properties object = keyVault.properties