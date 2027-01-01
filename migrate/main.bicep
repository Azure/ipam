// Global parameters
targetScope = 'subscription'

// Existing Resource Object for Migration
type resourceObject = {
  appService: {
    appServiceName: string
    appServiceRG: string
  }
  appServicePlan: {
    appServicePlanName: string
    appServicePlanRG: string
  }
  cosmosAccount: {
    cosmosAccountName: string
    cosmosAccountRG: string
    cosmosContainerName: string
    cosmosDatabaseName: string
  }
  keyVault: {
    keyVaultName: string
    keyVaultRG: string
  }
  logAnalytics: {
    workspaceName: string
    workspaceRG: string
  }
  managedIdentity: {
    managedIdentityName: string
    managedIdentityRG: string
  }
  containerRegistry: {
    containerRegistryName: string?
    containerRegistryRG: string?
  }
}

@description('Deployment Location')
param location string = deployment().location

@description('Azure Cloud Enviroment')
param azureCloud string = 'AZURE_PUBLIC'

@description('Flag to Deploy Private Container Registry')
param privateAcr bool = false

@description('IPAM Resources')
param resourceDetails resourceObject

@description('Which resources to send logs and metrics to the workspace. migrate.ps1 turns off any that already sends them through another diagnostic setting, which Azure Monitor won\'t allow twice.')
param diagnostics object = {
  site: true
  plan: true
  cosmos: true
  keyVault: true
}

// Log Analytics Workspace
module logAnalyticsWorkspace './modules/logAnalyticsWorkspace.bicep' ={
  name: 'logAnalyticsWorkspaceModule'
  scope: resourceGroup(resourceDetails.logAnalytics.workspaceRG)
  params: {
    location: location
    workspaceName: resourceDetails.logAnalytics.workspaceName
  }
}

// Managed Identity
resource managedIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' existing = {
  name: resourceDetails.managedIdentity.managedIdentityName
  scope: resourceGroup(resourceDetails.managedIdentity.managedIdentityRG)
}

// Key Vault secret and role for the managed identity, given before the Key Vault switches to Azure RBAC
module keyVault './modules/keyVault.bicep' = {
  name: 'keyVaultModule'
  scope: resourceGroup(resourceDetails.keyVault.keyVaultRG)
  params: {
    keyVaultName: resourceDetails.keyVault.keyVaultName
    identityPrincipalId:  managedIdentity.properties.principalId
    identityClientId:  managedIdentity.properties.clientId
    workspaceId: logAnalyticsWorkspace.outputs.workspaceId
    deployDiagnostics: diagnostics.keyVault
  }
}

// Key Vault switched from access policies to Azure RBAC, keeping every other setting. It waits for Cosmos DB too,
// as access policies stop applying once it's done, so they stay in effect if either role can't be given.
//
// A new role can take several minutes to take effect, and the application can't read its secrets until it does.
// That's accepted rather than making every migration wait, and the troubleshooting guide covers it.
module keyVaultRbac './modules/keyVaultRbac.bicep' = {
  name: 'keyVaultRbacModule'
  scope: resourceGroup(resourceDetails.keyVault.keyVaultRG)
  dependsOn: [
    cosmos
  ]
  params: {
    keyVaultName: keyVault.outputs.keyVaultName
    location: keyVault.outputs.location
    tags: keyVault.outputs.tags
    properties: keyVault.outputs.properties
  }
}

// Cosmos DB
module cosmos './modules/cosmos.bicep' = {
  name: 'cosmosModule'
  scope: resourceGroup(resourceDetails.cosmosAccount.cosmosAccountRG)
  params: {
    cosmosAccountName: resourceDetails.cosmosAccount.cosmosAccountName
    workspaceId: logAnalyticsWorkspace.outputs.workspaceId
    principalId: managedIdentity.properties.principalId
    deployDiagnostics: diagnostics.cosmos
  }
}

// Container Registry
resource containerRegistry 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = if (privateAcr) {
  name: resourceDetails.containerRegistry.containerRegistryName!
  scope: resourceGroup(resourceDetails.containerRegistry.containerRegistryRG!)
}

// The App Service as it stands, whose tags, identities and app settings the migration keeps
resource existingAppService 'Microsoft.Web/sites@2025-03-01' existing = {
  name: resourceDetails.appService.appServiceName
  scope: resourceGroup(resourceDetails.appService.appServiceRG)
}

// App Service (its Key Vault references are resolved once the Key Vault uses Azure RBAC)
module appService './modules/appService.bicep' = {
  scope: resourceGroup(resourceDetails.appService.appServiceRG)
  name: 'appServiceModule'
  dependsOn: [
    keyVaultRbac
  ]
  params: {
    location: location
    azureCloud: azureCloud
    appServiceName: resourceDetails.appService.appServiceName
    appServicePlanName: resourceDetails.appServicePlan.appServicePlanName
    keyVaultUri: keyVault.outputs.keyVaultUri
    cosmosDbUri: cosmos.outputs.cosmosDocumentEndpoint
    databaseName: resourceDetails.cosmosAccount.cosmosDatabaseName
    containerName: resourceDetails.cosmosAccount.cosmosContainerName
    managedIdentityId: managedIdentity.id
    managedIdentityClientId: managedIdentity.properties.clientId
    workspaceId: logAnalyticsWorkspace.outputs.workspaceId
    privateAcr: privateAcr
    privateAcrUri: privateAcr ? containerRegistry!.properties.loginServer : ''
    existingTags: existingAppService.?tags ?? {}
    existingIdentity: existingAppService.?identity ?? {}
    existingAppSettings: list('${existingAppService.id}/config/appsettings', '2025-03-01').properties
    diagnostics: {
      site: diagnostics.site
      plan: diagnostics.plan
    }
  }
}

// Outputs
// output suffix string = uniqueString(guid)
// output subscriptionId string = subscription().subscriptionId
// output resourceGroupName string = resourceGroup.name
// output appServiceName string = deployAsFunc ? resourceNames.functionName : resourceNames.appServiceName
// output appServiceHostName string = deployAsFunc ? functionApp.outputs.functionAppHostName : appService.outputs.appServiceHostName
// output acrName string = privateAcr ? containerRegistry.outputs.acrName : ''
// output acrUri string = privateAcr ? containerRegistry.outputs.acrUri : ''
