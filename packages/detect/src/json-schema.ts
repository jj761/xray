import { z } from 'zod';
import { RuleSchema } from './schema.js';

/** docs/rules-schema.json, generated from the zod schema so the two cannot drift apart. */
export function rulesJsonSchemaText(): string {
  const schema = z.toJSONSchema(RuleSchema, { io: 'input' });
  return `${JSON.stringify({ title: 'Openhood technology rule', ...schema }, null, 2)}\n`;
}
