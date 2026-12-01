// A private-endpoint plan for Azure AI Search, for reading and compiling only: the course never deploys it.
// Private Link is billed per endpoint per hour plus data processed; deploying this needs the owner's approval and a cost notice.
// Every name and value here is what privatePlanProblems() in index.ts checks.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
@description('Object ID of the FAQ API managed identity, which only queries.')
param appPrincipalId string
@description('Existing storage account that the indexers read.')
param storageAccountName string
@description('Existing Azure OpenAI account that skills and vectorizers call.')
param openaiAccountName string

var suffix = uniqueString(resourceGroup().id)

resource vnet 'Microsoft.Network/virtualNetworks@2023-11-01' = {
  name: 'vnet-saiel-${suffix}'
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.20.0.0/16'] }
    subnets: [{ name: 'private-endpoints', properties: { addressPrefix: '10.20.1.0/24' } }]
  }
}

resource search 'Microsoft.Search/searchServices@2023-11-01' = {
  name: 'srch-saiel-pe-${suffix}'
  location: location
  identity: { type: 'SystemAssigned' } // outbound calls (indexers, skills, vectorizers) authenticate as this identity
  sku: { name: 'basic' } // private endpoints need Basic or higher; shared private links have their own tier limits
  properties: {
    replicaCount: 1
    partitionCount: 1
    disableLocalAuth: true // API keys are refused; callers present Microsoft Entra ID tokens
    publicNetworkAccess: 'disabled' // only approved private endpoint connections are admitted
  }
}

// Inbound: the private endpoint, its private DNS zone, and the zone's link to the virtual network.
resource searchEndpoint 'Microsoft.Network/privateEndpoints@2023-11-01' = {
  name: 'pe-${search.name}'
  location: location
  properties: {
    subnet: { id: vnet.properties.subnets[0].id }
    privateLinkServiceConnections: [
      { name: 'search', properties: { privateLinkServiceId: search.id, groupIds: ['searchService'] } }
    ]
  }
}

resource searchZone 'Microsoft.Network/privateDnsZones@2020-06-01' = {
  name: 'privatelink.search.windows.net'
  location: 'global'
}

resource searchZoneLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2020-06-01' = {
  parent: searchZone
  name: 'link-${vnet.name}'
  location: 'global'
  properties: { registrationEnabled: false, virtualNetwork: { id: vnet.id } }
}

resource searchZoneGroup 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2023-11-01' = {
  parent: searchEndpoint
  name: 'default'
  properties: { privateDnsZoneConfigs: [{ name: 'search', properties: { privateDnsZoneId: searchZone.id } }] }
}

// Outbound: shared private links from the search service. Each one stays Pending until the target resource's owner approves it.
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' existing = {
  name: storageAccountName
}
resource openai 'Microsoft.CognitiveServices/accounts@2024-10-01' existing = {
  name: openaiAccountName
}

resource blobLink 'Microsoft.Search/searchServices/sharedPrivateLinkResources@2023-11-01' = {
  parent: search
  name: 'spl-blob'
  properties: { groupId: 'blob', privateLinkResourceId: storage.id, requestMessage: 'Indexers read the Northbank FAQ blobs.' }
}

resource openaiLink 'Microsoft.Search/searchServices/sharedPrivateLinkResources@2023-11-01' = {
  parent: search
  name: 'spl-openai'
  properties: { groupId: 'openai_account', privateLinkResourceId: openai.id, requestMessage: 'Skills and vectorizers call the embedding deployment.' }
}

// Keyless roles still apply on the private network.
var roles = {
  searchIndexDataReader: '1407120a-92aa-4202-b7e9-c0e197c71c8f'
  storageBlobDataReader: '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1'
  cognitiveServicesOpenAIUser: '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
}

resource appReads 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: search
  name: guid(search.id, appPrincipalId, roles.searchIndexDataReader)
  properties: { principalId: appPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.searchIndexDataReader) }
}

resource searchReadsBlobs 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: storage
  name: guid(storage.id, search.id, roles.storageBlobDataReader)
  properties: { principalId: search.identity.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageBlobDataReader) }
}

resource searchCallsOpenAI 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: openai
  name: guid(openai.id, search.id, roles.cognitiveServicesOpenAIUser)
  properties: { principalId: search.identity.principalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.cognitiveServicesOpenAIUser) }
}
