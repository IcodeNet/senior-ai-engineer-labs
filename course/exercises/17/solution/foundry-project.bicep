// A Foundry account, project and knowledge-base connection for step 10.3's agent, for reading and compiling only: the course never deploys it.
// Deploying it creates billable Azure resources, so it needs the cost notice and the owner's approval.
// Every name and value here is what foundryPlanProblems() in index.ts checks.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
@description('Existing course search service that hosts the Northbank knowledge base.')
param searchServiceName string
@description('Knowledge base that step 10.3 creates on the search service.')
param knowledgeBaseName string = 'northbank-kb'
@description('Object ID of the person who builds and tests the agent.')
param builderPrincipalId string

var suffix = uniqueString(resourceGroup().id)
var accountName = 'aif-saiel-${suffix}'

// The Foundry resource: kind AIServices, project management on (it can't be changed after creation), and the managed identity that
// project management requires. Keys are off, so callers use Microsoft Entra ID tokens.
resource account 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: accountName
  location: location
  kind: 'AIServices'
  sku: { name: 'S0' }
  identity: { type: 'SystemAssigned' }
  properties: {
    allowProjectManagement: true
    customSubDomainName: accountName // token-based authentication needs the custom subdomain
    disableLocalAuth: true
  }
}

// The project, with its own system-assigned identity: the knowledge-base connection authenticates as this identity.
resource project 'Microsoft.CognitiveServices/accounts/projects@2025-06-01' = {
  parent: account
  name: 'northbank'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    displayName: 'Northbank FAQ agent'
    description: 'The project step 10.3 uses for the Northbank FAQ agent.'
  }
}

resource search 'Microsoft.Search/searchServices@2023-11-01' existing = {
  name: searchServiceName
}

// The RemoteTool connection (preview) to the knowledge base's MCP endpoint, with the values Learn's REST example sends. The ARM type
// definitions for this API version don't list the ProjectManagedIdentity auth type, so Bicep's type check is switched off for that one line.
// There are no credentials: the connection uses a token for the project's managed identity.
resource kbConnection 'Microsoft.CognitiveServices/accounts/projects/connections@2025-10-01-preview' = {
  parent: project
  name: 'northbank-kb-mcp'
  properties: {
    category: 'RemoteTool'
    #disable-next-line BCP036
    authType: 'ProjectManagedIdentity'
    target: 'https://${search.name}.search.windows.net/knowledgebases/${knowledgeBaseName}/mcp?api-version=2026-11-01-preview'
    audience: 'https://search.azure.com/'
    isSharedToAll: true
    metadata: { ApiType: 'Azure' }
  }
}

var roles = {
  searchIndexDataReader: '1407120a-92aa-4202-b7e9-c0e197c71c8f'
  foundryUser: '53ca6127-db72-4b80-b1b0-d745d6d5456d'
}

// The project identity only reads the knowledge base.
resource projectReadsSearch 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: search
  name: guid(search.id, project.id, roles.searchIndexDataReader)
  properties: { principalId: project.identity.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.searchIndexDataReader) }
}

// The builder gets Foundry User on the Foundry resource: build and test agents, no management writes.
resource builderUsesFoundry 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: account
  name: guid(account.id, builderPrincipalId, roles.foundryUser)
  properties: { principalId: builderPrincipalId, principalType: 'User', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.foundryUser) }
}

output projectEndpoint string = 'https://${accountName}.services.ai.azure.com/api/projects/${project.name}'
output connectionName string = kbConnection.name
