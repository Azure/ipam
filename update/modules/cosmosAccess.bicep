@description('CosmosDB Account Name')
param cosmosAccountName string

@description('Managed Identity PrincipalId')
param principalId string

var dbContributor = '00000000-0000-0000-0000-000000000002'
var dbContributorId = '${resourceGroup().id}/providers/Microsoft.DocumentDB/databaseAccounts/${cosmosAccount.name}/sqlRoleDefinitions/${dbContributor}'
var dbContributorRoleAssignmentId = guid(dbContributor, principalId, cosmosAccount.id)

resource cosmosAccount 'Microsoft.DocumentDB/databaseAccounts@2025-04-15' existing = {
  name: cosmosAccountName
}

resource sqlRoleAssignment 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2025-04-15' = {
  name: dbContributorRoleAssignmentId
  parent: cosmosAccount
  properties: {
    roleDefinitionId: dbContributorId
    principalId: principalId
    scope: cosmosAccount.id
  }
}
