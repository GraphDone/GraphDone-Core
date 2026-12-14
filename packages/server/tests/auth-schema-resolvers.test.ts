import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import type { DocumentNode } from 'graphql';
import { sqliteAuthResolvers } from '../src/resolvers/sqlite-auth.js';
import { graphProtectionResolvers } from '../src/resolvers/graph-protection.js';
import { workItemRecoveryResolvers } from '../src/resolvers/work-item-recovery.js';
import { authOnlyTypeDefs } from '../src/schema/auth-only-schema.js';
import { authTypeDefs } from '../src/schema/auth-schema.js';

const require = createRequire(import.meta.url);
const { Kind } = require('graphql') as typeof import('graphql');


/** Query and Mutation fields a document declares, as "Type.field". */
function rootFields(document: DocumentNode): string[] {
  return document.definitions.flatMap(definition =>
    (definition.kind === Kind.OBJECT_TYPE_DEFINITION || definition.kind === Kind.OBJECT_TYPE_EXTENSION) &&
    (definition.name.value === 'Query' || definition.name.value === 'Mutation')
      ? (definition.fields ?? []).map(field => `${definition.name.value}.${field.name.value}`)
      : []);
}

type ResolverMap = Record<'Query' | 'Mutation', Record<string, unknown>>;

// The resolver maps packages/server/src/index.ts gives each schema.
const schemas: Array<[string, DocumentNode, ResolverMap]> = [
  ['the Neo4j-backed schema', authTypeDefs, {
    Query: { ...sqliteAuthResolvers.Query },
    Mutation: { ...sqliteAuthResolvers.Mutation, ...graphProtectionResolvers.Mutation, ...workItemRecoveryResolvers.Mutation },
  }],
  ['the auth-only schema', authOnlyTypeDefs, sqliteAuthResolvers as ResolverMap],
];

describe('every auth Query and Mutation field has a resolver', () => {
  it.each(schemas)('%s', (_name, document, resolvers) => {
    const fields = rootFields(document);
    const unresolved = fields.filter(field => {
      const [type, name] = field.split('.') as ['Query' | 'Mutation', string];
      return typeof resolvers[type]?.[name] !== 'function';
    });
    // A declared field with no resolver fails at call time with
    // "Cannot return null for non-nullable field": resolve it or do not declare it.
    expect(unresolved, 'declared without a resolver').toEqual([]);
  });
});
