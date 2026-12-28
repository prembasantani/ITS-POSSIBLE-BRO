/**
 * Drafts a lesson with the configured AI provider, for human review.
 *
 *   npm run draft-lesson -- --track dsa --id dsa-segment-trees --order 22 \
 *     --module "Advanced" --title "Segment Trees" --notes "range sum + point update"
 *
 * Writes content/drafts/<id>.md. Review and edit it, move it into content/lessons/<track>/,
 * then run `node content/build.mjs`. Lessons are never generated live in the app.
 */
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import 'dotenv/config';
import {AnthropicProvider} from '../src/ai/anthropic';

const {values} = parseArgs({
  options: {
    track: {type: 'string'},
    id: {type: 'string'},
    order: {type: 'string'},
    module: {type: 'string'},
    title: {type: 'string'},
    notes: {type: 'string', default: ''},
  },
});
for (const k of ['track', 'id', 'order', 'module', 'title'] as const) {
  if (!values[k]) throw new Error(`--${k} is required`);
}

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set (server/.env)');
const provider = new AnthropicProvider(apiKey, process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-5-6');

const repo = path.resolve(__dirname, '../..');
const spec = readFileSync(path.join(repo, 'docs/SPEC.md'), 'utf8');
const formatSection = spec.slice(spec.indexOf('## 6. Lesson format'), spec.indexOf('## 7.'));

async function main() {
  const res = await provider.chat({
    maxTokens: 8000,
    system:
      'You write lessons for an interview-prep app for a Senior Software Engineer (Node.js/TypeScript, 6-7 years) ' +
      'targeting SDE-2 / Senior Backend roles. Be precise and practical, use TypeScript for code, and make sure all code is correct. ' +
      'Output only the markdown file, starting with the front matter.',
    messages: [
      {
        role: 'user',
        content:
          `Write the lesson file following this format:\n\n${formatSection}\n\n` +
          `Front matter: id: ${values.id}, track: ${values.track}, module: ${values.module}, order: ${values.order}, title: ${values.title}. ` +
          `Write a one-sentence summary yourself. Aim for 1000-1600 words.\nNotes from the author: ${values.notes}`,
      },
    ],
  });
  const dir = path.join(repo, 'content/drafts');
  mkdirSync(dir, {recursive: true});
  const out = path.join(dir, `${values.id}.md`);
  writeFileSync(out, res.text.replace(/^```(?:markdown)?\n|\n```$/g, '') + '\n');
  console.log(`draft written to ${out} (${res.outputTokens ?? '?'} output tokens). Review it before moving it into content/lessons/.`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
