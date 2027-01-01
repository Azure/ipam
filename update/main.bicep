// Global parameters
targetScope = 'subscription'

// Existing Azure IPAM deployment details (discovered + verified by update.ps1 before deployment)
type resourceObject = {
  appServiceName: string
  appServiceRG: string
  appServicePlanId: string
  managedIdentityId: string
  managedIdentityClientId: string
  cosmosDbUri: string
  databaseName: string
  containerName: string
  keyVaultUri: string
  linuxFxVersion: string
  isFunction: bool
  deployAsContainer: bool
  acrUseManagedIdentity: bool
  runFromPackage: bool
}

// Azure IPAM's managed identity and the resources it needs access to (discovered by update.ps1)
type identityObject = {
  principalId: string
  clientId: string
  keyVaultName: string
  keyVaultRG: string
  cosmosAccountName: string
  cosmosAccountRG: string
}

@description('Deployment Location')
param location string = deployment().location

@description('Azure Cloud Enviroment')
param azureCloud string = 'AZURE_PUBLIC'

@description('Replicate production vNet integration onto the slot (set false to create a bare slot)')
param replicateVnet bool = true

// update.ps1 supplies each of the following only when that change is part of the update, so one
// deployment makes only the changes it's given

@description('Existing Azure IPAM Resource Details, to create the staging slot')
param resourceDetails resourceObject?

@description('Azure IPAM Managed Identity, to give it the Key Vault and Cosmos DB access a current deployment has')
param identity identityObject?

// App Service staging slot (additive: creates the slot only, production site is untouched)
module appServiceSlot './modules/appServiceSlot.bicep' = if (resourceDetails.?isFunction == false) {
  name: 'appServiceSlotModule'
  scope: resourceGroup(resourceDetails!.appServiceRG)
  params: {
    location: location
    azureCloud: azureCloud
    appServiceName: resourceDetails!.appServiceName
    appServicePlanId: resourceDetails!.appServicePlanId
    managedIdentityId: resourceDetails!.managedIdentityId
    managedIdentityClientId: resourceDetails!.managedIdentityClientId
    cosmosDbUri: resourceDetails!.cosmosDbUri
    databaseName: resourceDetails!.databaseName
    containerName: resourceDetails!.containerName
    keyVaultUri: resourceDetails!.keyVaultUri
    deployAsContainer: resourceDetails!.deployAsContainer
    acrUseManagedIdentity: resourceDetails!.acrUseManagedIdentity
    runFromPackage: resourceDetails!.runFromPackage
    linuxFxVersion: resourceDetails!.linuxFxVersion
    replicateVnet: replicateVnet
  }
}

// Function App staging slot (additive: creates the slot only, production site is untouched)
module functionAppSlot './modules/functionAppSlot.bicep' = if (resourceDetails.?isFunction == true) {
  name: 'functionAppSlotModule'
  scope: resourceGroup(resourceDetails!.appServiceRG)
  params: {
    location: location
    azureCloud: azureCloud
    functionAppName: resourceDetails!.appServiceName
    functionPlanId: resourceDetails!.appServicePlanId
    managedIdentityId: resourceDetails!.managedIdentityId
    managedIdentityClientId: resourceDetails!.managedIdentityClientId
    cosmosDbUri: resourceDetails!.cosmosDbUri
    databaseName: resourceDetails!.databaseName
    containerName: resourceDetails!.containerName
    keyVaultUri: resourceDetails!.keyVaultUri
    deployAsContainer: resourceDetails!.deployAsContainer
    acrUseManagedIdentity: resourceDetails!.acrUseManagedIdentity
    runFromPackage: resourceDetails!.runFromPackage
    linuxFxVersion: resourceDetails!.linuxFxVersion
    replicateVnet: replicateVnet
  }
}

// Key Vault secret and role for the managed identity, given before the Key Vault switches to Azure RBAC
module keyVaultAccess './modules/keyVaultAccess.bicep' = if (identity != null) {
  name: 'keyVaultAccessModule'
  scope: resourceGroup(identity!.keyVaultRG)
  params: {
    keyVaultName: identity!.keyVaultName
    identityPrincipalId: identity!.principalId
    identityClientId: identity!.clientId
  }
}

// Key Vault switched from access policies to Azure RBAC, keeping every other setting. It comes last, as access
// policies stop applying once it's done, so they stay in effect if either role can't be given.
//
// A new role can take several minutes to take effect, and the application can't read its secrets until it does.
// That's accepted rather than making every update wait, and the troubleshooting guide covers it.
module keyVaultRbac './modules/keyVaultRbac.bicep' = if (identity != null) {
  name: 'keyVaultRbacModule'
  scope: resourceGroup(identity!.keyVaultRG)
  dependsOn: [
    cosmosAccess
  ]
  params: {
    keyVaultName: identity!.keyVaultName
    location: keyVaultAccess!.outputs.location
    tags: keyVaultAccess!.outputs.tags
    properties: keyVaultAccess!.outputs.properties
  }
}

// Cosmos DB data-plane role for the managed identity
module cosmosAccess './modules/cosmosAccess.bicep' = if (identity != null) {
  name: 'cosmosAccessModule'
  scope: resourceGroup(identity!.cosmosAccountRG)
  params: {
    cosmosAccountName: identity!.cosmosAccountName
    principalId: identity!.principalId
  }
}

// Outputs (written as conditionals so a skipped slot module is never referenced, whichever Bicep version compiles them)
output stagingSlotHostName string = resourceDetails.?isFunction == true
  ? functionAppSlot!.outputs.stagingSlotHostName
  : resourceDetails.?isFunction == false ? appServiceSlot!.outputs.stagingSlotHostName : ''
output vnetReplicated bool = resourceDetails.?isFunction == true
  ? functionAppSlot!.outputs.vnetReplicated
  : resourceDetails.?isFunction == false ? appServiceSlot!.outputs.vnetReplicated : false
