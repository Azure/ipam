@description('KeyVault Name')
param keyVaultName string

@description('Deployment Location')
param location string

@description('Existing Key Vault Tags')
param tags object

@description('Existing Key Vault Properties')
param properties object

// Deploying a Key Vault replaces its whole definition, so every existing setting, including network rules
// and access policies, is carried forward and only the permission model changes. Access policies are
// ignored under Azure RBAC, so keeping them leaves the switch reversible.
resource keyVault 'Microsoft.KeyVault/vaults@2025-05-01' = {
  name: keyVaultName
  location: location
  tags: tags
  properties: union(properties, {
    enableRbacAuthorization: true
  })
}
