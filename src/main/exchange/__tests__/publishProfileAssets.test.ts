/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import { describe, expect, it } from 'vitest'
import { publishProfile } from '../publishProfiles'

type Detail = Record<string, unknown>
const none = new Map<string, string>()

// A downloadable file entry as returned in a version's files[].
const f = (classifier: string | null, packaging: string, extra: Detail = {}): Detail => ({
  classifier,
  packaging,
  externalLink: `https://exchange.example/${classifier ?? 'x'}.${packaging}`,
  ...extra
})

const fieldsOf = (p: ReturnType<typeof publishProfile>): string[] => p.files.map((x) => x.field)

describe('publishProfile: file filtering', () => {
  it('never sends generated files, or files with no download link', () => {
    const detail = {
      files: [
        f('raml', 'zip', { isGenerated: true }),
        f('fat-raml', 'zip', { externalLink: undefined, downloadURL: undefined }),
        f('original-raml', 'zip')
      ]
    }
    const p = publishProfile('rest-api', detail, none)
    expect(p.files).toHaveLength(1)
    expect(p.files[0].classifier).toBe('original-raml')
  })

  it('accepts downloadURL as an alternative to externalLink', () => {
    const detail = { files: [{ classifier: 'raml', packaging: 'zip', downloadURL: 'https://x/y.zip' }] }
    expect(publishProfile('rest-api', detail, none).files).toHaveLength(1)
  })

  it('treats a missing files list as no files', () => {
    expect(() => publishProfile('rest-api', {}, none)).toThrow('no downloadable raml file (files: none)')
  })
})

describe('publishProfile: spec assets', () => {
  it('rest-api (RAML): prefers fat-raml, then raml, then original-raml, sent as files.raml.zip', () => {
    const detail = { files: [f('original-raml', 'zip'), f('raml', 'zip'), f('fat-raml', 'zip')] }
    const p = publishProfile('rest-api', detail, none)
    expect(p.files[0].classifier).toBe('fat-raml')
    expect(fieldsOf(p)).toEqual(['files.raml.zip'])

    const noFat = { files: [f('original-raml', 'zip'), f('raml', 'zip')] }
    expect(publishProfile('rest-api', noFat, none).files[0].classifier).toBe('raml')
    expect(publishProfile('rest-api', { files: [f('original-raml', 'zip')] }, none).files[0].classifier).toBe('original-raml')
  })

  it('rest-api (OAS): uses the oas classifiers when originalFormat is oas', () => {
    const detail = { originalFormat: 'oas', files: [f('raml', 'zip'), f('fat-oas', 'zip'), f('oas', 'zip')] }
    const p = publishProfile('rest-api', detail, none)
    expect(p.files[0].classifier).toBe('fat-oas')
    expect(fieldsOf(p)).toEqual(['files.oas.zip'])
  })

  it('rest-api: any other originalFormat is treated as RAML', () => {
    expect(publishProfile('rest-api', { originalFormat: 'wsdl', files: [f('raml', 'zip')] }, none).files[0].classifier).toBe('raml')
  })

  it('rest-api: errors, naming what the version does have, when the main file is missing', () => {
    expect(() => publishProfile('rest-api', { files: [f('docs', 'zip'), f(null, 'pom')] }, none)).toThrow(
      'no downloadable raml file (files: docs.zip, null.pom)'
    )
  })

  it('soap-api: wsdl, falling back to original-wsdl', () => {
    expect(fieldsOf(publishProfile('soap-api', { files: [f('wsdl', 'zip')] }, none))).toEqual(['files.wsdl.zip'])
    const p = publishProfile('soap-api', { files: [f('original-wsdl', 'zip')] }, none)
    expect(p.files[0].classifier).toBe('original-wsdl')
    expect(p.files[0].field).toBe('files.wsdl.zip')
    expect(() => publishProfile('soap-api', { files: [] }, none)).toThrow('no downloadable wsdl file')
  })

  it('raml-fragment: fat-raml-fragment, raml-fragment, original-raml-fragment in that order', () => {
    const detail = { files: [f('original-raml-fragment', 'zip'), f('raml-fragment', 'zip')] }
    const p = publishProfile('raml-fragment', detail, none)
    expect(p.files[0].classifier).toBe('raml-fragment')
    expect(fieldsOf(p)).toEqual(['files.raml-fragment.zip'])
    expect(() => publishProfile('raml-fragment', { files: [f('raml', 'zip')] }, none)).toThrow('no downloadable raml-fragment file')
  })

  it('keeps the file entry (and its download link) untouched', () => {
    const entry = f('raml', 'zip', { sha1: 'abc' })
    const p = publishProfile('rest-api', { files: [entry] }, none)
    expect(p.files[0].entry).toBe(entry)
    expect(p.files[0]).toMatchObject({ classifier: 'raml', packaging: 'zip' })
  })

  it('uses the entry packaging in the field name', () => {
    const p = publishProfile('rest-api', { files: [f('raml', 'jar')] }, none)
    expect(p.files[0].field).toBe('files.raml.jar')
    const noPackaging = publishProfile('rest-api', { files: [{ classifier: 'raml', externalLink: 'x' }] }, none)
    expect(noPackaging.files[0]).toMatchObject({ packaging: 'zip', field: 'files.raml.zip' })
  })
})

describe('publishProfile: form fields', () => {
  const detail = {
    name: 'Orders API',
    description: 'Order management',
    attributes: [
      { key: 'other', value: 'x' },
      { key: 'api-version', value: 'v3' }
    ],
    files: [f('fat-raml', 'zip', { mainFile: 'orders.raml' })]
  }

  it('sends name, description, main file and API version for a REST API', () => {
    expect(publishProfile('rest-api', detail, none).fields).toEqual({
      name: 'Orders API',
      description: 'Order management',
      'properties.mainFile': 'orders.raml',
      'properties.apiVersion': 'v3'
    })
  })

  it('does not send an API version for a RAML fragment', () => {
    const p = publishProfile('raml-fragment', { ...detail, files: [f('raml-fragment', 'zip', { mainFile: 'frag.raml' })] }, none)
    expect(p.fields).not.toHaveProperty('properties.apiVersion')
    expect(p.fields['properties.mainFile']).toBe('frag.raml')
  })

  it('leaves out empty values', () => {
    const p = publishProfile('rest-api', { name: '', description: null, files: [f('raml', 'zip', { mainFile: '' })] }, none)
    expect(p.fields).toEqual({})
  })

  it('sends dependencies as group:asset:version, comma separated, with mapped group ids', () => {
    const d = {
      files: [f('raml', 'zip')],
      dependencies: [
        { groupId: 'src-g', assetId: 'a', version: '1.0.0' },
        { groupId: 'global-g', assetId: 'b', version: '2.0.0' }
      ]
    }
    const p = publishProfile('rest-api', d, new Map([['src-g', 'tgt-g']]))
    expect(p.fields.dependencies).toBe('tgt-g:a:1.0.0,global-g:b:2.0.0')
  })

  it('skips incomplete dependencies, and sends none when there are none', () => {
    const d = {
      files: [f('raml', 'zip')],
      dependencies: [{ groupId: 'g', assetId: 'a' }, { groupId: '', assetId: 'b', version: '1' }, { assetId: 'c', version: '1' }]
    }
    expect(publishProfile('rest-api', d, none).fields).not.toHaveProperty('dependencies')
    expect(publishProfile('rest-api', { files: [f('raml', 'zip')], dependencies: 'nope' }, none).fields).not.toHaveProperty('dependencies')
  })
})

describe('publishProfile: http-api and custom', () => {
  const detail = { name: 'N', files: [f('docs', 'zip'), f(null, 'pom'), f('extra', 'zip')] }

  it('http-api: sends every non-pom file and marks the type', () => {
    const p = publishProfile('http-api', detail, none)
    expect(fieldsOf(p)).toEqual(['files.docs.zip', 'files.extra.zip'])
    expect(p.fields).toMatchObject({ type: 'http-api', name: 'N' })
  })

  it('custom: sends every non-pom file and marks the type, without an API version', () => {
    const p = publishProfile('custom', { ...detail, attributes: [{ key: 'api-version', value: 'v1' }] }, none)
    expect(fieldsOf(p)).toEqual(['files.docs.zip', 'files.extra.zip'])
    expect(p.fields.type).toBe('custom')
    expect(p.fields).not.toHaveProperty('properties.apiVersion')
  })

  it('names fields without a classifier files.{packaging}', () => {
    expect(fieldsOf(publishProfile('custom', { files: [f(null, 'zip')] }, none))).toEqual(['files.zip'])
  })

  it('may send no files at all', () => {
    expect(publishProfile('custom', { files: [] }, none).files).toEqual([])
  })
})

describe('publishProfile: policy', () => {
  it('implemented policy: jar + definition + pom, files only (Maven style)', () => {
    const detail = {
      name: 'ignored for maven publish',
      files: [f('policy-definition', 'json'), f('mule-policy', 'jar'), f(null, 'pom'), f('schema', 'json', { isGenerated: true })]
    }
    const p = publishProfile('policy', detail, none)
    expect(fieldsOf(p)).toEqual(['files.mule-policy.jar', 'files.policy-definition.json', 'files.pom'])
    expect(p.fields).toEqual({})
  })

  it('implemented policy: needs its definition and its pom', () => {
    expect(() => publishProfile('policy', { files: [f('mule-policy', 'jar'), f(null, 'pom')] }, none)).toThrow('no downloadable policy-definition file')
    expect(() => publishProfile('policy', { files: [f('mule-policy', 'jar'), f('policy-definition', 'json')] }, none)).toThrow('no downloadable pom file')
  })

  it('definition-only policy: schema + metadata with form fields and the policy type', () => {
    const detail = { name: 'My policy', files: [f('schema', 'json'), f('metadata', 'yaml')] }
    const p = publishProfile('policy', detail, none)
    expect(fieldsOf(p)).toEqual(['files.schema.json', 'files.metadata.yaml'])
    expect(p.fields).toEqual({ name: 'My policy', type: 'policy' })
  })

  it('definition-only policy: needs both schema and metadata', () => {
    expect(() => publishProfile('policy', { files: [f('schema', 'json')] }, none)).toThrow('no downloadable metadata file')
    expect(() => publishProfile('policy', { files: [f('metadata', 'yaml')] }, none)).toThrow('no downloadable schema file')
  })
})

describe('publishProfile: Maven assets', () => {
  it.each(['extension', 'connector'])('%s: mule-plugin jar + pom and no form fields', (type) => {
    const detail = { name: 'must not be sent', files: [f(null, 'pom'), f('mule-plugin', 'jar'), f('javadoc', 'jar')] }
    const p = publishProfile(type, detail, none)
    expect(fieldsOf(p)).toEqual(['files.mule-plugin.jar', 'files.pom'])
    expect(p.fields).toEqual({})
  })

  it('extension: errors name the missing piece', () => {
    expect(() => publishProfile('extension', { files: [f(null, 'pom')] }, none)).toThrow('no downloadable mule-plugin jar file')
    expect(() => publishProfile('extension', { files: [f('mule-plugin', 'jar')] }, none)).toThrow('no downloadable pom file')
  })

  it.each(['template', 'example'])('%s: every jar plus the pom', (type) => {
    const detail = { files: [f('mule-application', 'jar'), f('mule-application-template', 'jar'), f(null, 'pom'), f('docs', 'zip')] }
    const p = publishProfile(type, detail, none)
    expect(fieldsOf(p)).toEqual(['files.mule-application.jar', 'files.mule-application-template.jar', 'files.pom'])
    expect(p.fields).toEqual({})
  })

  it('template: needs a jar and a pom', () => {
    expect(() => publishProfile('template', { files: [f(null, 'pom')] }, none)).toThrow('no downloadable jar file (files: null.pom)')
    expect(() => publishProfile('template', { files: [f('mule-application', 'jar')] }, none)).toThrow('no downloadable pom file')
  })
})

describe('publishProfile: unsupported types', () => {
  it.each(['rest-api-group', 'agent', 'mcp', '', 'REST-API'])('refuses %j as not a file publish', (type) => {
    expect(() => publishProfile(type, { files: [f('raml', 'zip')] }, none)).toThrow(`${type} can't be published (not a file publish) — create it in the target by hand`)
  })
})
