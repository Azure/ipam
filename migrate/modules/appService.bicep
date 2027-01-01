@description('App Service Name')
param appServiceName string

@description('App Service Plan Name')
param appServicePlanName string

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

@description('Log Analytics Worskpace ID')
param workspaceId string

@description('Flag to Deploy Private Container Registry')
param privateAcr bool

@description('Uri for Private Container Registry')
param privateAcrUri string

@description('The App Service\'s tags, kept as they are')
param existingTags object

@description('The App Service\'s identity, kept as it is, with the Azure IPAM managed identity added')
param existingIdentity object

@description('The App Service\'s app settings, kept except for those the Docker Compose deployment needed')
param existingAppSettings object

@description('Whether to send the App Service\'s and its plan\'s logs and metrics to the workspace. Off for either that already sends them through another diagnostic setting, which Azure Monitor won\'t allow twice.')
param diagnostics object = {
  site: true
  plan: true
}

// ACR Uri Variable
var acrUri = privateAcr ? privateAcrUri : 'registry.azureipam.com'

// Inject the sovereign cloud root certificates, which are not in the default trust store
var includeCloudCerts = azureCloud == 'AZURE_US_GOV_SECRET' ? true : false

// Settings the single-container deployment needs. They take the place of any existing setting with the same name.
var requiredAppSettings = union(
  {
    AZURE_ENV: azureCloud
    COSMOS_URL: cosmosDbUri
    DATABASE_NAME: databaseName
    CONTAINER_NAME: containerName
    MANAGED_IDENTITY_ID: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/IDENTITY-ID/)'
    UI_APP_ID: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/UI-ID/)'
    ENGINE_APP_ID: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/ENGINE-ID/)'
    ENGINE_APP_SECRET: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/ENGINE-SECRET/)'
    TENANT_ID: '@Microsoft.KeyVault(SecretUri=${keyVaultUri}secrets/TENANT-ID/)'
    KEYVAULT_URL: keyVaultUri
    WEBSITE_HEALTHCHECK_MAXPINGFAILURES: '2'
    WEBSITE_ENABLE_SYNC_UPDATE_SITE: 'true'
  },
  includeCloudCerts ? { WEBSITES_INCLUDE_CLOUD_CERTS: 'true' } : {}
)

// Settings only the Docker Compose deployment used. COSMOS_KEY goes too, as the engine prefers it to the
// managed identity, which now has access to Cosmos DB.
var composeAppSettings = [
  'COSMOS_KEY'
  'DOCKER_ENABLE_CI'
  'DOCKER_REGISTRY_SERVER_URL'
]

// Every other setting, such as one the customer added, is kept.
var appSettings = map(
  filter(items(union(existingAppSettings, requiredAppSettings)), setting => !contains(composeAppSettings, setting.key)),
  setting => {
    name: setting.key
    value: setting.value
  }
)

// The Azure IPAM managed identity, alongside any other identity the App Service has. Resource IDs differ in case
// between what Azure returns and what Bicep builds, so the existing entry for the same identity is dropped.
var existingUserIdentities = existingIdentity.?userAssignedIdentities ?? {}

var userAssignedIdentities = union(
  toObject(
    filter(items(existingUserIdentities), identity => toLower(identity.key) != toLower(managedIdentityId)),
    identity => identity.key,
    identity => {}
  ),
  {
    '${managedIdentityId}': {}
  }
)

var keepSystemAssigned = contains(toLower(existingIdentity.?type ?? ''), 'systemassigned')

var appServiceSiteConfig = {
  acrUseManagedIdentityCreds: privateAcr ? true : false
  acrUserManagedIdentityID: privateAcr ? managedIdentityClientId : null
  alwaysOn: true
  linuxFxVersion: 'DOCKER|${acrUri}/ipam:latest'
  appCommandLine: ''
  healthCheckPath: '/api/status'
  appSettings: appSettings
}

// The plan is left as it is, including its size and scale.
resource appServicePlan 'Microsoft.Web/serverfarms@2025-03-01' existing = {
  name: appServicePlanName
}

// File change audit and antivirus scan logs are available only on Premium and Isolated plans, and Azure rejects a
// diagnostic setting that asks for them on any other.
var premiumPlan = contains(toLower(appServicePlan.sku.tier), 'premium') || contains(toLower(appServicePlan.sku.tier), 'isolated')

var premiumLogCategories = [
  'AppServiceAntivirusScanAuditLogs'
  'AppServiceFileAuditLogs'
]

resource appService 'Microsoft.Web/sites@2025-03-01' = {
  name: appServiceName
  location: location
  kind: 'app,linux,container'
  tags: existingTags
  identity: {
    type: keepSystemAssigned ? 'SystemAssigned, UserAssigned' : 'UserAssigned'
    userAssignedIdentities: userAssignedIdentities
  }
  properties: {
    httpsOnly: true
    serverFarmId: appServicePlan.id
    keyVaultReferenceIdentity: managedIdentityId
    siteConfig: appServiceSiteConfig
  }
}

resource appServiceLogs 'Microsoft.Web/sites/config@2025-03-01' = {
  name: 'logs'
  parent: appService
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

resource diagnosticSettingsPlan 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (diagnostics.plan) {
  name: 'diagSettings'
  scope: appServicePlan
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

resource diagnosticSettingsApp 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (diagnostics.site) {
  name: 'diagSettings'
  scope: appService
  properties: {
    logs: filter([
      {
        category: 'AppServiceAntivirusScanAuditLogs'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
      {
        category: 'AppServiceHTTPLogs'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
      {
        category: 'AppServiceConsoleLogs'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
      {
        category: 'AppServiceAppLogs'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
      {
        category: 'AppServiceFileAuditLogs'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
      {
        category: 'AppServiceAuditLogs'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
      {
        category: 'AppServiceIPSecAuditLogs'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
      {
        category: 'AppServicePlatformLogs'
        enabled: true
        retentionPolicy: {
          days: 0
          enabled: false
        }
      }
    ], log => premiumPlan || !contains(premiumLogCategories, log.category))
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

output appServiceHostName string = appService.properties.defaultHostName
