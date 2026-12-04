/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Generated from index.json (OOTB policy template catalog, fetched 2026-10-16): each
// policy's config fields tagged security:sensitive. The source never returns
// their values. Used when the target template's schema carries no tags.

export const SENSITIVE_FIELDS: Record<string, string[]> = {
  'a2a-quality-evaluation-policy': ['qualityLlmApiKey'],
  'a2a-v1-azure-guardrails': ['azureApiKey'],
  'a2a-v1-bedrock-guardrails': ['awsCredentials.accessKeyId', 'awsCredentials.secretAccessKey', 'awsCredentials.sessionToken'],
  'azure-content-safety-policy': ['azureApiKey'],
  'bedrock-guardrails-policy': ['awsCredentials.accessKeyId', 'awsCredentials.secretAccessKey', 'awsCredentials.sessionToken'],
  'crowdstrike-aidr-guardrails-policy': ['advancedConfiguration.requestCollectorToken', 'advancedConfiguration.responseCollectorToken', 'collectorToken'],
  'f5-guardrails-policy': ['f5ApiToken'],
  'google-model-armor-guardrails-policy': ['serviceAccountKey'],
  'http-basic-authentication': ['password'],
  'http-caching': ['invalidationHeader'],
  'jwt-validation': ['textKey'],
  'ldap-authentication': ['ldapServerUserPassword'],
  'mcp-tool-response-sanitization': ['clientId', 'clientSecret'],
  'oauth-protected-resource-metadata': ['staticDcr.clients[].clientSecret'],
  'oauth2-token-introspection': ['authorizationValue'],
  'semantic-caching-policy-openai-azure-ai-search': ['azureSearchApiKey', 'objectStoreClientSecret', 'openaiApiKey'],
  'semantic-prompt-guard-policy-hf-azure-ai-search': ['azureSearchApiKey', 'huggingfaceApiKey'],
  'semantic-prompt-guard-policy-hf-pinecone': ['huggingfaceApiKey', 'pineconeApiKey'],
  'semantic-prompt-guard-policy-huggingface': ['huggingfaceApiKey'],
  'semantic-prompt-guard-policy-huggingface-qdrant': ['huggingfaceApiKey', 'qdrantApiKey'],
  'semantic-prompt-guard-policy-openai': ['openaiApiKey'],
  'semantic-prompt-guard-policy-openai-azure-ai-search': ['azureSearchApiKey', 'openaiApiKey'],
  'semantic-prompt-guard-policy-openai-pinecone': ['openaiApiKey', 'pineconeApiKey'],
  'semantic-prompt-guard-policy-openai-qdrant': ['openaiApiKey', 'qdrantApiKey'],
  'semantic-routing-policy-hf-pinecone': ['huggingfaceApiKey', 'pineconeApiKey'],
  'semantic-routing-policy-huggingface': ['huggingfaceApiKey'],
  'semantic-routing-policy-huggingface-azure-ai-search': ['azureSearchApiKey', 'huggingfaceApiKey'],
  'semantic-routing-policy-huggingface-qdrant': ['huggingfaceApiKey', 'qdrantApiKey'],
  'semantic-routing-policy-openai': ['openaiApiKey'],
  'semantic-routing-policy-openai-azure-ai-search': ['azureSearchApiKey', 'openaiApiKey'],
  'semantic-routing-policy-openai-pinecone': ['openaiApiKey', 'pineconeApiKey'],
  'semantic-routing-policy-openai-qdrant': ['openaiApiKey', 'qdrantApiKey']
}
