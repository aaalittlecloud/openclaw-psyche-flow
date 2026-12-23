import * as protocol from './protocol.mjs';
import { models, scenarios } from './cases.mjs';
import { recordedThread } from './recorded.mjs';
import { runPaired } from '../run-paired.mjs';

await runPaired('reports/dialogue-2026-12-23',{...protocol,models,scenarios,recordedThread});
