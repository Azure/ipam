@description('Function App Name')
param functionAppName string

@description('Function Plan Name')
param functionPlanName string

@description('CosmosDB URI')
param cosmosDbUri string

@description('CosmosDB Database Name')
param databaseName string

@description('CosmosDB Container Name')
param containerName string

@description('KeyVault URI')
param keyVaultUri string

@description('Deployment Location')
param location string = resourceGroup().location

@description('Azure Cloud Enviroment')
param azureCloud string = 'AZURE_PUBLIC'

@description('Managed Identity Id')
param managedIdentityId string

@description('Managed Identity ClientId')
param managedIdentityClientId string

@description('Storage Account Name')
param storageAccountName string

@description('Log Analytics Workspace ID')
param workspaceId string

@description('Flag to Deploy IPAM as a Container')
param deployAsContainer bool = false

@description('Flag to Deploy Private Container Registry')
param privateAcr bool

@description('Uri for Private Container Registry')
param privateAcrUri string

@description('Flag to Force the ZIP Mount Deployment Shape')
param forceRunFromPackage bool = false

// ACR Uri Variable
var acrUri = privateAcr ? privateAcrUri : 'registry.azureipam.com'

// No server-side build: the ZIP archive ships its own Python dependencies
var runFromPackage = azureCloud == 'AZURE_US_GOV_SECRET' || forceRunFromPackage

// Trust store is a property of the cloud, not of the deployment shape
var includeCloudCerts = azureCloud == 'AZURE_US_GOV_SECRET'

// Current Python Version
var engineVersion = loadJsonContent('../../engine/app/version.json')
var pythonVersion = engineVersion.python

// Shared Function App site configuration (reused by the production site and the staging slot)
var functionAppSiteConfig = {
  acrUseManagedIdentityCreds: privateAcr ? true : false
  acrUserManagedIdentityID: privateAcr ? managedIdentityClientId : null
  linuxFxVersion: deployAsContainer ? 'DOCKER|${acrUri}/ipamfunc:latest' : 'PYTHON|${pythonVersion}'
  healthCheckPath: '/api/status'
  appSettings: concat(
    [
      {
        name: 'AZURE_ENV'
        value: azureCloud
      }
      {
        name: 'COSMOS_URL'
        value: cosmosDbUri
      }
      {
        name: 'DATABASE_NAME'
        value: databaseName
      }
      {
        name: 'CONTAINER_NAME'
        value: containerName
      }
      {
        name: 'MANAGED_IDENTITY_ID'
        value: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/IDENTITY-ID/)'
      }
      {
        name: 'UI_APP_ID'
        value: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/UI-ID/)'
      }
      {
        name: 'ENGINE_APP_ID'
        value: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/ENGINE-ID/)'
      }
      {
        name: 'ENGINE_APP_SECRET'
        value: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/ENGINE-SECRET/)'
      }
      {
        name: 'TENANT_ID'
        value: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/TENANT-ID/)'
      }
      {
        name: 'KEYVAULT_URL'
        value: keyVaultUri
      }
      {
        name: 'AzureWebJobsStorage'
        value: 'DefaultEndpointsProtocol=https;AccountName=${storageAccountName};EndpointSuffix=${environment().suffixes.storage};AccountKey=${storageAccount.listKeys().keys[0].value}'
      }
      {
        name: 'WEBSITE_CONTENTAZUREFILECONNECTIONSTRING'
        value: 'DefaultEndpointsProtocol=https;AccountName=${storageAccountName};EndpointSuffix=${environment().suffixes.storage};AccountKey=${storageAccount.listKeys().keys[0].value}'
      }
      {
        name: 'WEBSITE_CONTENTSHARE'
        value: toLower(functionAppName)
      }
      {
        name: 'FUNCTIONS_EXTENSION_VERSION'
        value: '~4'
      }
      {
        name: 'APPINSIGHTS_INSTRUMENTATIONKEY'
        value: applicationInsights.properties.InstrumentationKey
      }
      {
        name: 'WEBSITE_HEALTHCHECK_MAXPINGFAILURES'
        value: '2'
      }
    ],
    deployAsContainer ? [
      {
        name: 'WEBSITES_ENABLE_APP_SERVICE_STORAGE'
        value: 'false'
      }
    ] : runFromPackage ? [
      {
        name: 'FUNCTIONS_WORKER_RUNTIME'
        value: 'python'
      }
      {
        name: 'WEBSITE_RUN_FROM_PACKAGE'
        value: '1'
      }
    ] : [
      {
        name: 'FUNCTIONS_WORKER_RUNTIME'
        value: 'python'
      }
      {
        name: 'SCM_DO_BUILD_DURING_DEPLOYMENT'
        value: 'true'
      }
    ],
    // Sovereign cloud roots are absent from the default trust store
    includeCloudCerts ? [
      {
        name: 'WEBSITES_INCLUDE_CLOUD_CERTS'
        value: 'true'
      }
    ] : []
  )
}

// A slot sharing production's content share would serve, and deploy over, production's code. Leaving it unset
// on the slot lets the platform generate a unique one, as Microsoft prescribes for slot definitions.
var functionAppSlotSiteConfig = union(functionAppSiteConfig, {
  appSettings: filter(functionAppSiteConfig.appSettings, setting => setting.name != 'WEBSITE_CONTENTSHARE')
})

resource storageAccount 'Microsoft.Storage/storageAccounts@2021-06-01' existing = {
  name: storageAccountName
}

resource functionPlan 'Microsoft.Web/serverfarms@2021-02-01' = {
  name: functionPlanName
  location: location
  sku: {
    name: 'EP1'
    tier: 'ElasticPremium'
  }
  kind: 'elastic'
  properties: {
    reserved: true
  }
}

resource functionApp 'Microsoft.Web/sites@2021-03-01' = {
  name: functionAppName
  location: location
  kind: 'functionapp,linux'
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${managedIdentityId}': {}
    }
  }
  properties: {
    httpsOnly: true
    serverFarmId: functionPlan.id
    keyVaultReferenceIdentity: managedIdentityId
    siteConfig: functionAppSiteConfig
  }
}

// Staging slot (created dormant; started on demand for slot-based upgrades/swaps)
resource functionAppStagingSlot 'Microsoft.Web/sites/slots@2021-03-01' = {
  name: 'staging'
  parent: functionApp
  location: location
  // A slot's kind must match production's, which the platform sets to include 'container' for container images
  kind: deployAsContainer ? 'functionapp,linux,container' : 'functionapp,linux'
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${managedIdentityId}': {}
    }
  }
  properties: {
    enabled: false
    httpsOnly: true
    serverFarmId: functionPlan.id
    keyVaultReferenceIdentity: managedIdentityId
    siteConfig: functionAppSlotSiteConfig
  }
}

resource functionAppLogs 'Microsoft.Web/sites/config@2021-02-01' = {
  name: 'logs'
  parent: functionApp
  properties: {
    detailedErrorMessages: {
      enabled: true
    }
    failedRequestsTracing: {
      enabled: true
    }
    httpLogs: {
      fileSystem: {
        enabled: true
        retentionInDays: 7
        retentionInMb: 50
      }
    }
  }
}

resource functionAppStagingSlotLogs 'Microsoft.Web/sites/slots/config@2021-02-01' = {
  name: 'logs'
  parent: functionAppStagingSlot
  properties: {
    detailedErrorMessages: {
      enabled: true
    }
    failedRequestsTracing: {
      enabled: true
    }
    httpLogs: {
      fileSystem: {
        enabled: true
        retentionInDays: 7
        retentionInMb: 50
      }
    }
  }
}

resource applicationInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: functionAppName
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    Request_Source: 'rest'
    WorkspaceResourceId: workspaceId
  }
}

resource diagnosticSettingsPlan 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'diagSettings'
  scope: functionPlan
  properties: {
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

resource diagnosticSettingsApp 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'diagSettings'
  scope: functionApp
  properties: {
    logs: [
      {
        category: 'FunctionAppLogs'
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

output functionAppHostName string = functionApp.properties.defaultHostName
output functionAppStagingSlotHostName string = functionAppStagingSlot.properties.defaultHostName
